import { describe, expect, it, vi } from "vitest";
import { LOCAL_HOST } from "../../src/apps/plugin/host-key.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import { KnownPolicies } from "../../src/apps/plugin/policy/known.js";
import { emptyPolicySummary } from "../../src/apps/plugin/policy/summary.js";
import type { PolicyTests } from "../../src/apps/plugin/policy/tests.js";
import { type PolicyEdit, SaveLane, type Written } from "../../src/apps/plugin/policy/save-lane.js";
import type { SnapshotBoard } from "../../src/apps/plugin/snapshots/board.js";
import { CliUpdater } from "../../src/apps/plugin/updates/cli-updater.js";
import { UpdateState } from "../../src/apps/plugin/updates/state.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { LatestWins } from "../../src/apps/plugin/worker/latest-wins.js";
import { ModelCatalogs } from "../../src/apps/plugin/worker/model-catalogs.js";
import type { PersistQueue } from "../../src/apps/plugin/worker/persist-queue.js";
import { PolicyCache } from "../../src/apps/plugin/worker/policy-cache.js";
import { SnapshotCache } from "../../src/apps/plugin/worker/snapshot-cache.js";

/** A policy file that refuses a write when the caller saw another version. */
function startFile(hash: string) {
  const file = { hash, written: [] as Array<{ readonly expectHash: string | undefined; readonly keys: string }> };
  const lane = new SaveLane<string, string>(async ({ patch, expectHash }: PolicyEdit<string>): Promise<Written<string>> => {
    await Promise.resolve();
    file.written.push({ expectHash, keys: Object.keys(patch.review ?? {}).join() });
    if (expectHash !== undefined && expectHash !== file.hash) return { result: "conflict", isOk: false, isConflict: true, hash: null };
    file.hash = `h${file.written.length}`;
    return { result: "saved", isOk: true, isConflict: false, hash: file.hash };
  }, (a, b) => a === b);
  return { file, lane };
}
const edit = (key: string, expectHash: string, context = "a") => ({ patch: { review: { [key]: 1 } }, expectHash, context });

describe("SaveLane", () => {
  it("merges the changes that wait, and writes them on top of its own last write", async () => {
    const { file, lane } = startFile("h0");
    expect(await Promise.all([lane.save(edit("max_rounds", "h0")), lane.save(edit("timeout_minutes", "h0")), lane.save(edit("arbitrate_after", "h0"))])).toEqual(["saved", "saved", "saved"]);
    expect(file.written).toEqual([{ expectHash: "h0", keys: "max_rounds" }, { expectHash: "h1", keys: "timeout_minutes,arbitrate_after" }]);
    expect(lane.isBusy).toBe(false);
  });

  it("refuses every change made on top of a version that somebody else replaced", async () => {
    const { file, lane } = startFile("theirs");
    expect(await Promise.all([lane.save(edit("max_rounds", "h0")), lane.save(edit("timeout_minutes", "h0", "b"))])).toEqual(["conflict", "conflict"]);
    expect(file.written).toHaveLength(1);
    expect(await lane.save(edit("max_rounds", "theirs"))).toBe("saved");
  });
});

describe("LatestWins", () => {
  it("skips the values between, and lets each caller word its own answer", async () => {
    const written: number[] = [], lane = new LatestWins<number, { readonly ok: boolean; readonly by: string }>((a, b) => a === b);
    const set = (value: number, by: string) => lane.set(value, async (next) => {
      await Promise.resolve();
      written.push(next);
      return { ok: true, by };
    });
    const answers = await Promise.all([set(1, "first"), set(2, "second"), set(3, "third")]);
    expect(written).toEqual([1, 3]);
    expect(answers.map(({ by }) => by)).toEqual(["first", "third", "third"]);
  });

  it.each([["fails", () => ({ ok: false })], ["throws", () => { throw new Error("reply lost"); }]])("writes a value again when the write between %s, because it may have taken effect", async (_name, lose) => {
    const lane = new LatestWins<boolean, { readonly ok: boolean }>((a, b) => a === b), calls: boolean[] = [];
    let isOn = false, last: Promise<{ readonly ok: boolean }> | undefined;
    const write = async (value: boolean) => {
      calls.push(value);
      isOn = value;
      if (value) return { ok: true };
      last = lane.set(true, write);
      return lose();
    };
    await Promise.allSettled([lane.set(true, write), lane.set(false, write)]);
    expect(await last).toEqual({ ok: true });
    expect({ calls, isOn }).toEqual({ calls: [true, false, true], isOn: true });
  });

  it("goes on after a write that failed", async () => {
    const lane = new LatestWins<number, { readonly ok: boolean }>((a, b) => a === b);
    const failed = lane.set(1, () => Promise.reject(new Error("offline"))), next = lane.set(1, async () => ({ ok: true }));
    await expect(failed).rejects.toThrow("offline");
    expect(await next).toEqual({ ok: true });
  });
});

describe("ModelCatalogs", () => {
  it("keeps the answer of a forced read when an older question of the policy preview ends later", async () => {
    const waiting: Array<(names: readonly string[]) => void> = [], model = (name: string) => ({ id: name, agent: "codex", model: name, family: "openai", label: name, efforts: [] });
    const parts = { queue: { add: () => {} }, log: { add: () => {} }, now: () => 0, ask: () => new Promise((answer) => { waiting.push((names) => answer({ models: names.map(model) })); }) };
    const models = new ModelCatalogs(parts as unknown as ConstructorParameters<typeof ModelCatalogs>[0]), request = { hostId: LOCAL_HOST, force: true, cachedOnly: false };
    const preview = models.ask(LOCAL_HOST), forced = models.list(request);
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]!(["new"]);
    await forced;
    waiting[0]!(["old"]);
    expect((await preview).map(({ id }) => id)).toEqual(["old"]);
    expect((await models.list({ ...request, force: false })).models.map(({ id }) => id)).toEqual(["new"]);
  });
});

describe("CliUpdater", () => {
  it("forgets an earlier failure when an automatic update succeeds", async () => {
    const snap = { hostId: "env:G", repoRoot: null, cliVersion: "0.0.1", cliMissing: false, dataStale: false, pipelines: [] } as unknown as V1PanelSnapshot, results = [{ ok: false, error: "timeout" }, { ok: true, message: "done" }, { ok: false, error: "timeout" }];
    let now = 0;
    const updates = new UpdateState({ get: async () => null, set: async () => {} } as unknown as ConstructorParameters<typeof UpdateState>[0], () => now, false), idle = { repost: () => undefined, post: () => {}, commit: (value: unknown) => value, describe: (value: unknown) => value };
    const read = async () => {
      const current = { ...snap, cliVersion: PLUGIN_VERSION };
      updates.observePairedStatus(current);
      return current;
    };
    const installCli = vi.fn(async () => results[installCli.mock.calls.length - 1]!), parts = { session: { isDisposed: false, locale: "en", activeHost: "local" }, updates, clients: { for: async () => ({ installCli }) }, reader: { read }, board: idle, log: { add: () => {} }, now: () => now };
    const updater = new CliUpdater(parts as unknown as ConstructorParameters<typeof CliUpdater>[0]);
    await updates.setEnabled(true);
    for (const count of [1, 2, 3]) {
      updater.consider(snap, true);
      await vi.waitFor(() => expect([installCli.mock.calls.length, updates.isInstalling("env:G")]).toEqual([count, false]));
      now += 86_400_000;
    }
    expect(updates.decide("env:G", snap, true)).toEqual({ action: "sync" });
  });
});

describe("KnownPolicies", () => {
  it("remembers the new policy of a repository while the panel shows a worktree that shares its file", () => {
    const now = () => 1_000, queue = { add: () => {} } as unknown as PersistQueue, policies = new PolicyCache(queue, now), snapshots = new SnapshotCache(queue, now, () => {});
    const board = { commit: (snap: V1PanelSnapshot) => (snapshots.put(snap), snap) } as unknown as SnapshotBoard, tests = { forget: () => {} } as unknown as PolicyTests;
    const known = new KnownPolicies({ policies, snapshots, board, tests, now }), file = "/r/a/.owlgate/policy.yaml", withFile = (hash: string) => ({ ...emptyPolicySummary("default", file), source: "repo" as const, layers: { global: null, repo: file }, hashes: { global: null, repo: hash } });
    const base = { hostId: "env:G", hosts: [], repoRoot: "/w/a1", repos: [{ path: "/r/a", name: "a", aliasPaths: ["/w/a1"] }], pipelines: [], policy: withFile("old") } as unknown as V1PanelSnapshot;
    snapshots.putRepo("env:G", "/r/a", { ...base, repoRoot: "/r/a" });
    const snap = known.changeRepo(base, { repoRoot: "/r/a", policy: withFile("new"), isPromoted: false, file, hadFile: true });
    expect(snap).toMatchObject({ repoRoot: "/w/a1", policy: { hashes: { repo: "new" } } });
    expect(known.policyOf(snap, "/r/a")?.hashes?.repo).toBe("new");
  });
});
