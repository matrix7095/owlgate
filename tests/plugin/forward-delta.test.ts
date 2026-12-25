import { buildPairedEnvSnapshot } from "../helpers/paired-host.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import { describe, expect, it } from "vitest";
import { encodeStatus, pipelineBase, restoreStatus } from "../../src/adapters/host-status/delta.js";
import { clearOrcaEnvCaches, invalidatePairedEnvRepos } from "../../src/apps/plugin/hosts/connections.js";
import { listPairedEnvReposWithMetaAsync } from "../../src/apps/plugin/hosts/project-lists.js";

describe("incremental panel transport", () => {
  const first = { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: {
    pipelines: [{ id: "one", state: "running", totals: { tokens: 30, durationMs: 23 }, steps: [{ durationMs: null }] }, { id: "two", state: "pass" }],
    paused: false,
  } } as const;
  const base = pipelineBase("/repo", first)!;

  it("negotiates exact reuse and updates inserts, removals, reordering and policy changes", () => {
    expect(encodeStatus(first)!.body).toBe(JSON.stringify(first));
    expect(encodeStatus(first, base.have, base.etag)!.body).toBeNull();
    const updated = { ...first, data: { paused: true, pipelines: [first.data.pipelines[1], { id: "three", state: "human" }] } };
    const delta = encodeStatus(updated, base.have, base.etag)!;
    expect(JSON.parse(delta.body!).data.pipelines[0]).toEqual([1]);
    const tick = { ...first, data: { paused: false, pipelines: [
      { ...first.data.pipelines[0], totals: { tokens: 47, durationMs: 99 }, steps: [{ durationMs: 31 }] },
    ] } };
    const counters = encodeStatus(tick, base.have)!;
    expect(JSON.parse(counters.body!).data.pipelines).toEqual([[0, 47, 99, 31]]);
    expect(restoreStatus(JSON.parse(counters.body!), counters.digest!, base)).toEqual(tick);
    expect(restoreStatus(JSON.parse(delta.body!), delta.digest!, base)).toEqual(updated);
    expect(encodeStatus(updated, "unknown")!.digest).toBeNull();
    expect(() => restoreStatus(JSON.parse(delta.body!), "wrong", base)).toThrow();
    for (const refs of [[[1], [1]], [[-1]], [[2]], [[0.5]], [null]]) {
      expect(() => restoreStatus({ data: { pipelines: refs } }, delta.digest!, base)).toThrow(/reference/);
    }
  });

  it("starts project and worktree reads together and shares only matching in-flight work", async () => {
    clearOrcaEnvCaches();
    const calls: string[] = [];
    const pending: Array<() => void> = [];
    const run = async (_bin: string, args: readonly string[]) => {
      calls.push(args[0]!);
      await new Promise<void>(resolve => pending.push(resolve));
      return { ok: true, result: { setups: [{ id: "proj", path: "/repo", displayName: "repo" }],
        worktrees: [{ id: "w", path: "/repo", repoId: "proj" }] } };
    };
    const read = () => listPairedEnvReposWithMetaAsync("test", "orca", run);
    try {
      const initial = [read(), read()];
      expect(calls.sort()).toEqual(["project", "worktree"]);
      invalidatePairedEnvRepos("test");
      const fresh = read();
      expect(calls).toHaveLength(4);
      pending.splice(0).forEach(resolve => resolve());
      const results = await Promise.all([...initial, fresh]);
      expect(results.every(r => r.repos[0]?.path === "/repo")).toBe(true);
    } finally { clearOrcaEnvCaches(); }
  });
});

it("previews only the exact selected worktree before the complete project list is ready", async () => {
  const { promise, resolve } = Promise.withResolvers<[]>();
  const ready = Promise.withResolvers<V1PanelSnapshot>();
  const snap = buildPairedEnvSnapshot("example", {
    hostId: "env:example", hosts: [], repoRoot: "/repo", onPreview: ready.resolve,
    ops: {
      listRepos: () => promise,
      runRemote: async () => ({ ok: true, forwarded: true, output: {
        ok: true, schema_version: 1, protocol_version: 1, command: "status",
        data: { cliVersion: PLUGIN_VERSION, repoRoot: "/repo", delegation: { presence: "online", route: "default_online" },
          pipelines: [{ worktreePath: "/sibling" }, { worktreePath: "/repo" }] },
      } }),
    },
  });
  const preview = await ready.promise;
  expect(preview).toMatchObject({ dataStale: true, policyPlaceholder: true, overlay: true });
  expect(preview.pipelines.map(r => r.worktreePath)).toEqual(["/repo"]);
  resolve([]);
  expect((await snap).pipelines).toHaveLength(2);
});
