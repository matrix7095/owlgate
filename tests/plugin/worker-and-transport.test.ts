import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaToolBeforeEvent, OrcaWorkerApi } from "orca/worker";
import { describe, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
import { createPluginWorker } from "../../src/apps/plugin/worker.js";

function createFakeOrca(opts: {
  readonly workspaces?: readonly { readonly id: string; readonly path: string }[];
  readonly activeWorkspaceId?: string;
}) {
  const handlers = new Map<string, (req?: unknown) => unknown>();
  const hooks = new Map<string, (event: OrcaToolBeforeEvent) => unknown>();
  const events = new Map<string, (payload?: unknown) => Promise<void> | void>();
  const posted: Array<{ readonly event: string; readonly payload: unknown }> = [];
  const hostCalls: Array<{ readonly method: string; readonly params?: Record<string, unknown> }> = [];

  const api: OrcaWorkerApi = {
    log: () => {},
    host: {
      call: async (method, params) => {
        hostCalls.push({ method, ...(params ? { params } : {}) });
        if (method === "workspace.list") {
          return { workspaces: opts.workspaces ?? [] };
        }
        if (method === "workspace.readContext") {
          return opts.activeWorkspaceId ? { workspaceId: opts.activeWorkspaceId } : null;
        }
        if (method === "agent.listSessions") {
          return { sessions: [] };
        }
        return { ok: true };
      },
    },
    panels: {
      handle: (method, fn) => {
        handlers.set(method, fn as (req?: unknown) => unknown);
      },
      post: (event, payload) => {
        posted.push({ event, payload });
      },
    },
    hooks: {
      on: (event, fn) => {
        hooks.set(event, fn as (event: OrcaToolBeforeEvent) => unknown);
      },
    },
    events: {
      on: (event, fn) => {
        events.set(event, fn);
      },
    },
    storage: {
      get: async () => null,
      set: async () => {},
    },
  };

  return { api, handlers, hooks, events, posted, hostCalls };
}

describe("OwlGate v1 Plugin Worker & agent.tool.before Hook", () => {
  it("keeps only the L2 default-branch force-push fallback rule when workspace is absent", () => {
    const forceDeny = evaluateToolBeforeHook({
      tool: "Bash",
      input: { command: "git push --force origin main" },
    })?.deny;
    expect(forceDeny).toContain("L2");
    expect(forceDeny).toContain("终端");

    expect(
      evaluateToolBeforeHook({
        tool: "Bash",
        input: { command: "git push --no-verify origin main" },
      }),
    ).toBeUndefined();
    expect(
      evaluateToolBeforeHook({
        tool: "Bash",
        input: { command: "git config core.hooksPath /dev/null" },
      }),
    ).toBeUndefined();
    expect(
      evaluateToolBeforeHook({
        tool: "Bash",
        input: { command: "git status" },
      }),
    ).toBeUndefined();
  });

  it("wires v1.snapshot, v1.jump, v1.policyTest, workspace.changed push, and agent.tool.before gate", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-v1-worker-"));
    try {
      runGit(dir, ["init", "-b", "main"]);
      runGit(dir, ["config", "user.name", "OwlGate Test"]);
      runGit(dir, ["config", "user.email", "test@owlgate.local"]);
      writeFileSync(join(dir, "app.ts"), "export const x = 1;\n", "utf8");
      runGit(dir, ["add", "."]);
      runGit(dir, ["commit", "-m", "init"]);
      const headSha = runGit(dir, ["rev-parse", "HEAD"]);
      const dbPath = join(dir, "owlgate.v1.sqlite");

      const fake = createFakeOrca({
        workspaces: [{ id: `ws::${dir}`, path: dir }],
        activeWorkspaceId: `ws::${dir}`,
      });
      createPluginWorker({ v1DbPath: dbPath })(fake.api);
      await Promise.resolve();

      // 1. Hook denies unreviewed git push and includes --skip hint
      const hookFn = fake.hooks.get("agent.tool.before")!;
      const denied = hookFn({
        tool: "Bash",
        workspaceId: `ws::${dir}`,
        input: { command: "git push origin feat/x" },
      }) as { deny?: string } | undefined;
      expect(denied?.deny).toContain("owlgate review");
      expect(denied?.deny).toContain("--skip");

      // 2. Once HEAD is recorded as pass in v1 store, hook allows git push
      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "rev-ok",
          role: "reviewer",
          kind: "review",
          repo: "local/repo",
          branch: "main",
          worktreePath: dir,
          status: "pass",
          round: 1,
          baseSha: headSha,
          lastReviewedSha: headSha,
          planPath: null,
          planHash: null,
          createdAt: "2026-12-07T09:00:00Z",
          updatedAt: "2026-12-07T09:01:00Z",
        });
      } finally {
        store.close();
      }
      const allowed = hookFn({
        tool: "Bash",
        workspaceId: `ws::${dir}`,
        input: { command: "git push origin feat/x" },
      });
      expect(allowed).toBeUndefined();

      // 3. v1.snapshot returns reviewer row and policy summary
      const snap = (await fake.handlers.get("v1.snapshot")!({})) as {
        repoRoot: string | null;
        reviewers: readonly { caseId: string }[];
      };
      expect(snap.repoRoot).toBe(dir);
      expect(snap.reviewers[0]?.caseId).toBe("rev-ok");

      // 4. workspace.changed pushes v1.snapshot.updated
      await fake.events.get("workspace.changed")?.({});
      expect(fake.posted.some((p) => p.event === "v1.snapshot.updated")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
