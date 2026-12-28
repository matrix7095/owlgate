import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaWorkerApi } from "orca/worker";
import { afterEach, beforeEach, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { buildV1PanelSnapshot } from "../helpers/local-host.js";
import { grantBoundedDelegationLease } from "../../src/usecases/delegation/lease.js";
import { delegationScope } from "../../src/usecases/delegation/scope.js";

let dir: string, v1DbPath: string, gone: string;
const orca = { host: { call: async () => null } } as unknown as OrcaWorkerApi;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "owlgate-lease-")));
  [v1DbPath, gone] = [join(dir, "v1.sqlite"), join(dir, "worktrees", "foo")];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function grant(...repos: string[]): void {
  const store = new SqliteV1Store(v1DbPath);
  try { for (const repo of repos) expect(grantBoundedDelegationLease({ store, policy: null, scopeType: "repo", repo, forDuration: "1h", nowMs: Date.now() }).ok).toBe(true); } finally { store.close(); }
}
function addReview(worktreePath: string, repo: string): void {
  const store = new SqliteV1Store(v1DbPath), now = new Date().toISOString();
  try { store.upsertCase({ caseId: "rev-1", worktreePath, repo, branch: "x", role: "reviewer", kind: "review", round: 1, status: "pass", baseSha: null, lastReviewedSha: null, planPath: null, planHash: null, createdAt: now, updatedAt: now }); } finally { store.close(); }
}

it.each([
  ["chosen in the panel", () => ({ repoRoot: gone })],
  ["the active workspace", () => ({ activeWorkspaceRepo: gone })],
  ["the last one with a review", () => ({})],
])("finds the lease of a removed worktree by its history: %s", async (_name, request) => {
  addReview(gone, "owner/repo");
  grant("owner/repo", "local/foo");
  const snap = await buildV1PanelSnapshot(orca, { v1DbPath, repos: [], ...request() });
  expect([snap.presence, snap.delegation?.activeLease?.repo]).toEqual(["resting", "owner/repo"]);
});

it("does not take the lease of a repository that only has the same folder name", async () => {
  mkdirSync(gone, { recursive: true });
  grant("local/foo");
  expect((await buildV1PanelSnapshot(orca, { v1DbPath, repos: [], repoRoot: gone })).presence).toBe("online");
});

it("finds the lease of a repository without a remote", async () => {
  mkdirSync(gone, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: gone });
  grant("local/foo");
  expect((await buildV1PanelSnapshot(orca, { v1DbPath, repos: [], repoRoot: gone })).presence).toBe("online");
  grant(delegationScope(gone, "local/foo").repo!);
  expect((await buildV1PanelSnapshot(orca, { v1DbPath, repos: [], repoRoot: gone })).presence).toBe("resting");
});
