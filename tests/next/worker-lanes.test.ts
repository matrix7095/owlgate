import { describe, expect, it } from "vitest";
import { KnownPolicies } from "../../next/apps/plugin/policy/known.js";
import { emptyPolicySummary } from "../../next/apps/plugin/policy/summary.js";
import type { PolicyTests } from "../../next/apps/plugin/policy/tests.js";
import { type PolicyEdit, SaveLane, type Written } from "../../next/apps/plugin/policy/save-lane.js";
import type { SnapshotBoard } from "../../next/apps/plugin/snapshots/board.js";
import type { V1PanelSnapshot } from "../../next/apps/plugin/views/snapshot.js";
import { LatestWins } from "../../next/apps/plugin/worker/latest-wins.js";
import type { PersistQueue } from "../../next/apps/plugin/worker/persist-queue.js";
import { PolicyCache } from "../../next/apps/plugin/worker/policy-cache.js";
import { SnapshotCache } from "../../next/apps/plugin/worker/snapshot-cache.js";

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

  it("goes on after a write that failed", async () => {
    const lane = new LatestWins<number, { readonly ok: boolean }>((a, b) => a === b);
    const failed = lane.set(1, () => Promise.reject(new Error("offline"))), next = lane.set(1, async () => ({ ok: true }));
    await expect(failed).rejects.toThrow("offline");
    expect(await next).toEqual({ ok: true });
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
