import { describe, expect, it, vi } from "vitest";
import { HostCache } from "../../next/apps/plugin/worker/host-cache.js";
import { KEEP_STORED, PersistQueue, REMOVE_STORED } from "../../next/apps/plugin/worker/persist-queue.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe("HostCache", () => {
  const found = (value: string) => ({ reply: value, store: { value } });

  it("shares one read, and keeps the answer until its time is over", async () => {
    let now = 0;
    const cache = new HostCache<string>(100, () => now), read = vi.fn(async () => found("a"));
    expect(await Promise.all([cache.read("h", false, read), cache.read("h", false, read)])).toEqual(["a", "a"]);
    expect(read).toHaveBeenCalledTimes(1);
    now = 99;
    expect(cache.fresh("h")?.value).toBe("a");
    now = 100;
    expect(cache.fresh("h")).toBeUndefined();
    expect(cache.peek("h")?.value).toBe("a");
    now = -1;
    expect(cache.fresh("h")).toBeUndefined();
  });

  it("does not let a replaced read overwrite the newer answer", async () => {
    const cache = new HostCache<string>(100, () => 0), old = deferred<ReturnType<typeof found>>(), forced = deferred<ReturnType<typeof found>>();
    const first = cache.read("h", false, () => old.promise), second = cache.read("h", true, () => forced.promise);
    forced.resolve(found("new"));
    expect(await second).toBe("new");
    old.resolve(found("old"));
    expect(await first).toBe("old");
    expect(cache.peek("h")?.value).toBe("new");
  });

  it("does not store an answer whose key was dropped during the read, and never stores a failed read", async () => {
    const cache = new HostCache<string>(100, () => 0), late = deferred<ReturnType<typeof found>>(), reading = cache.read("h\0/r", false, () => late.promise);
    cache.drop((key) => key.startsWith("h\0"));
    late.resolve(found("stale"));
    expect(await reading).toBe("stale");
    expect(cache.peek("h\0/r")).toBeUndefined();
    cache.put("h", "good");
    expect(await cache.read("h", true, async () => ({ reply: "failed" }))).toBe("failed");
    expect(cache.peek("h")?.value).toBe("good");
    await expect(cache.read("h", true, () => { throw new Error("no"); })).rejects.toThrow("no");
    expect(await cache.read("h", false, async () => found("again"))).toBe("again");
  });

  it("prefers what was read since the start over what was stored", () => {
    const cache = new HostCache<string>(100, () => 5);
    cache.put("h", "read");
    cache.seed("h", { value: "stored", atMs: 0, ttlMs: 100 });
    cache.seed("i", { value: "stored", atMs: 0, ttlMs: 100 });
    expect([cache.peek("h")?.value, cache.peek("i")?.value]).toEqual(["read", "stored"]);
  });
});

describe("PersistQueue", () => {
  const setUp = (whenRead = Promise.resolve()) => {
    const writes: [string, unknown][] = [], failures: unknown[] = [], gates: Array<() => void> = [];
    const storage = {
      set: (key: string, value: unknown) => new Promise<void>((resolve, reject) => { writes.push([key, value]); gates.push(value === "bad" ? () => reject(new Error("full")) : resolve); }),
      delete: async (key: string) => { writes.push([key, "removed"]); },
    };
    return { writes, failures, open: () => gates.splice(0).forEach((gate) => gate()), queue: new PersistQueue(storage, () => whenRead, (...failure) => failures.push(failure)) };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("writes the newest state once, after the stored state was read", async () => {
    const read = deferred<void>(), { queue, writes, open } = setUp(read.promise);
    let state = 1;
    queue.add("k", () => state);
    state = 2;
    queue.add("k", () => state);
    await settle();
    expect(writes).toEqual([]);
    state = 3;
    read.resolve();
    await settle();
    queue.add("k", () => 4);
    await settle();
    expect(writes).toEqual([["k", 3]]);
    open();
    await settle();
    expect(writes).toEqual([["k", 3], ["k", 4]]);
    open();
  });

  it("removes or keeps a key, reports a failure, and goes on", async () => {
    const { queue, writes, failures, open } = setUp();
    queue.add("a", () => REMOVE_STORED);
    queue.add("b", () => KEEP_STORED);
    queue.add("c", () => "bad");
    queue.add("d", () => { throw new Error("broken"); });
    await settle();
    open();
    await settle();
    expect(writes).toEqual([["a", "removed"], ["c", "bad"]]);
    expect(failures).toEqual([["d", null, "broken"], ["c", 5, "full"]]);
  });

  it("writes everything on flush, also what a builder adds, and nothing after it is closed", async () => {
    const { queue, writes, open } = setUp();
    queue.add("index", () => { queue.add("extra", () => 2); return 1; });
    const flushed = queue.flush(), pump = setInterval(open, 1);
    await flushed;
    clearInterval(pump);
    queue.close();
    queue.add("late", () => 3);
    await settle();
    expect(writes).toEqual([["index", 1], ["extra", 2]]);
  });
});
