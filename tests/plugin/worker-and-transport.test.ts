import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OrcaToolBeforeEvent, OrcaWorkerApi } from "orca/worker";
import { describe, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
import { hostKeyLabel, parseHostKey, toHostKey } from "../../src/apps/plugin/host-key.js";
import {
  buildCliInstallCommand,
  buildPairedEnvCommand,
  extractMarkedCliJson,
  listModelsViaOrca,
  parseOrcaHostListJson,
  parseOrcaModelList,
} from "../../src/apps/plugin/orca-env.js";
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

  it("supports multi-host switching, cached live model catalog, local & remote config save, presence/pause, and CLI install", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-v1-multi-host-"));
    try {
      runGit(dir, ["init", "-b", "main"]);
      runGit(dir, ["config", "user.name", "OwlGate Test"]);
      runGit(dir, ["config", "user.email", "test@owlgate.local"]);
      writeFileSync(join(dir, "app.ts"), "export const x = 1;\n", "utf8");
      runGit(dir, ["add", "."]);
      runGit(dir, ["commit", "-m", "init"]);
      const dbPath = join(dir, "owlgate.v1.sqlite");

      const fake = createFakeOrca({
        workspaces: [{ id: `ws::${dir}`, path: dir }],
        activeWorkspaceId: `ws::${dir}`,
      });

      const remoteCommands: Array<{ envName: string; args: readonly string[] }> = [];
      let modelFetchCount = 0;

      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地 (Workstation)", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        listModels: async (env) => {
          modelFetchCount += 1;
          return {
            models: [
              {
                id: env ? "codex/gpt-6.2-astra" : "claude/claude-opus-5-5",
                agent: env ? "codex" : "claude",
                model: env ? "gpt-6.2-astra" : "claude-opus-5-5",
                family: env ? "openai" : "claude",
                efforts: ["low", "medium", "high", "xhigh"],
              },
            ],
          };
        },
        remoteOps: {
          listRepos: async () => [{ path: "/remote/owlgate", name: "owlgate" }],
          runRemote: async (envName, args) => {
            remoteCommands.push({ envName, args });
            if (args[0] === "status") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.0.0",
                    presence: "resting",
                    paused: false,
                    reviewers: [
                      {
                        caseId: "rem-rev-1",
                        repo: "matrix7095/owlgate",
                        branch: "feat/remote",
                        worktreePath: "/remote/owlgate",
                        status: "pass",
                        round: 1,
                        model: "codex/gpt-6.2-astra",
                        sameFamily: false,
                        updatedAt: "2026-12-08T01:00:00Z",
                      },
                    ],
                    oracles: [],
                    policy: {
                      ok: true,
                      source: "repo",
                      path: "/remote/owlgate/.owlgate/policy.yaml",
                      policy: {
                        version: 1,
                        enforce: true,
                        roles: {
                          oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
                          reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
                        },
                        review: { reviewer_family: "prefer_cross", arbitrate_after: 3, max_rounds: 6 },
                        rules: [{ default: true, then: { action: "review" } }],
                      },
                    },
                  },
                },
              };
            }
            if (args[0] === "policy" && args[1] === "test") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "policy test",
                  protocol_version: 1,
                  data: { action: "review", ruleIndex: 0, reason: "default", agent: "codex", model: "gpt-6.2-astra" },
                },
              };
            }
            return {
              ok: true,
              output: { schema_version: 1, ok: true, command: args[0] ?? "ok", protocol_version: 1, data: {} },
            };
          },
          installCli: async (envName, tag) => ({ ok: true, message: `${envName} CLI 已更新至 ${tag}` }),
        },
      })(fake.api);
      await Promise.resolve();

      // 1. Local config save writes .owlgate/policy.yaml directly
      const saveLocal = (await fake.handlers.get("v1.config.save")!({
        hostId: "local",
        repoRoot: dir,
        patch: {
          enforce: false,
          review: { reviewer_family: "any", arbitrate_after: 2, max_rounds: 4 },
        },
      })) as { ok: boolean };
      expect(saveLocal.ok).toBe(true);
      const written = readFileSync(join(dir, ".owlgate", "policy.yaml"), "utf8");
      expect(written).toContain("enforce: false");
      expect(written).toContain("reviewer_family: any");

      // 2. Local presence & pause persist into SQLite settings
      await fake.handlers.get("v1.presence.set")!({ hostId: "local", mode: "resting" });
      await fake.handlers.get("v1.pause.set")!({ hostId: "local", paused: true });
      const localSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: dir })) as {
        presence: string;
        paused: boolean;
        hosts: readonly { hostId: string }[];
      };
      expect(localSnap.presence).toBe("resting");
      expect(localSnap.paused).toBe(true);
      expect(localSnap.hosts.map((h) => h.hostId)).toEqual(["local", "env:Gcp"]);

      // 3. Model catalog caches per host and bypasses cache on force=true
      await fake.handlers.get("v1.models.list")!({ hostId: "local" });
      await fake.handlers.get("v1.models.list")!({ hostId: "local" });
      expect(modelFetchCount).toBe(1);
      await fake.handlers.get("v1.models.list")!({ hostId: "local", force: true });
      expect(modelFetchCount).toBe(2);

      // 4. Remote host env:Gcp snapshot, config save, policy test, and 1-click CLI install
      const gcpSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp" })) as {
        hostId: string;
        cliVersion: string;
        cliUpdateAvailable: boolean;
        reviewers: readonly { caseId: string }[];
      };
      expect(gcpSnap.hostId).toBe("env:Gcp");
      expect(gcpSnap.cliVersion).toBe("1.0.0");
      expect(gcpSnap.cliUpdateAvailable).toBe(true);
      expect(gcpSnap.reviewers[0]?.caseId).toBe("rem-rev-1");

      const saveGcp = (await fake.handlers.get("v1.config.save")!({
        hostId: "env:Gcp",
        repoRoot: "/remote/owlgate",
        patch: { enforce: false },
      })) as { ok: boolean };
      expect(saveGcp.ok).toBe(true);
      expect(
        remoteCommands.some((c) => c.envName === "Gcp" && c.args[0] === "config" && c.args[1] === "set"),
      ).toBe(true);

      const gcpPolicyTest = (await fake.handlers.get("v1.policyTest")!({
        hostId: "env:Gcp",
        repoRoot: "/remote/owlgate",
      })) as { ok: boolean; action?: string };
      expect(gcpPolicyTest.ok).toBe(true);
      expect(gcpPolicyTest.action).toBe("review");

      const gcpInstall = (await fake.handlers.get("v1.installCli")!({
        hostId: "env:Gcp",
        versionTag: "v1.1.0",
      })) as { ok: boolean; message?: string };
      expect(gcpInstall.ok).toBe(true);
      expect(gcpInstall.message).toContain("v1.1.0");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("parses host keys, Orca host list, model catalog, marked remote CLI output, and v1 install commands", () => {
    expect(toHostKey("")).toBe("local");
    expect(parseHostKey("env:WinNas")).toEqual({ kind: "paired", raw: "env:WinNas", envName: "WinNas" });
    expect(hostKeyLabel("local")).toBe("本地");
    expect(hostKeyLabel("env:Gcp")).toBe("Gcp");

    const hosts = parseOrcaHostListJson(
      JSON.stringify({
        ok: true,
        result: {
          hosts: [
            { kind: "local", machineName: "Mini" },
            { kind: "environment", name: "Gcp", id: "env-1" },
          ],
        },
      }),
    );
    expect(hosts.map((h) => h.hostId)).toEqual(["local", "env:Gcp"]);

    const models = parseOrcaModelList("codex", {
      ok: true,
      result: {
        models: [
          { id: "default" },
          { id: "gpt-6.2-astra", label: "GPT-6.2", efforts: [{ value: "high" }, { value: "xhigh" }] },
        ],
      },
    });
    expect(models).toEqual([
      {
        id: "codex/gpt-6.2-astra",
        agent: "codex",
        model: "gpt-6.2-astra",
        family: "openai",
        label: "GPT-6.2",
        efforts: ["high", "xhigh"],
      },
    ]);

    const posixCmd = buildPairedEnvCommand(["status", "--all"], false);
    expect(posixCmd).not.toContain("@@OG-BEGIN-B64");
    expect(posixCmd).toContain("base64");
    expect(posixCmd).toContain("fold -w 100");
    const winCmd = buildPairedEnvCommand(["status", "--all"], true);
    expect(winCmd).not.toContain("@@OG-BEGIN-B64");
    expect(winCmd).toContain("ToBase64String");

    // Large (>45 KB) Base64-chunked output survives terminal line splitting intact
    const largePayload = JSON.stringify({
      schema_version: 1,
      ok: true,
      command: "status",
      protocol_version: 1,
      data: { paused: false, filler: "x".repeat(45_000) },
    });
    const b64 = Buffer.from(largePayload, "utf8").toString("base64");
    const chunkedLines: string[] = [];
    for (let i = 0; i < b64.length; i += 100) chunkedLines.push(b64.slice(i, i + 100));
    const extractedB64 = extractMarkedCliJson([
      "prompt$ echoed command",
      "\x1B[32m@@OG-BEGIN-B64\x1B[0m",
      ...chunkedLines,
      "@@OG-END 0",
    ]);
    expect(extractedB64.ok).toBe(true);
    if (extractedB64.ok) {
      const parsed = JSON.parse(extractedB64.jsonText) as { ok: boolean; data: { filler: string } };
      expect(parsed.ok).toBe(true);
      expect(parsed.data.filler.length).toBe(45_000);
    }

    // Legacy plain @@OG-BEGIN still works for backwards compatibility
    const extracted = extractMarkedCliJson([
      "prompt$ some echoed command",
      "\x1B[32m@@OG-BEGIN\x1B[0m",
      '{"schema_version":1,"ok":true,',
      '"command":"status","protocol_version":1,"data":{"paused":false}}',
      "@@OG-END 0",
    ]);
    expect(extracted.ok).toBe(true);
    if (extracted.ok) {
      expect(JSON.parse(extracted.jsonText)).toEqual(expect.objectContaining({ ok: true, command: "status" }));
    }
    const missing = extractMarkedCliJson(["@@OG-BEGIN-B64", "@@OG-ERR 127"]);
    expect(missing).toEqual(expect.objectContaining({ ok: false, cliMissing: true }));

    expect(buildCliInstallCommand(false, "v1.1.0")).toContain("policy/default.yaml");
    expect(buildCliInstallCommand(true, "v1.1.0")).toContain("policy/default.yaml");
  });

  it("disambiguates multi-worktree repo labels on local hosts and surfaces upgrade prompt for legacy v0 remote CLIs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-v1-labels-"));
    try {
      const dbPath = join(dir, "owlgate.v1.sqlite");
      const fake = createFakeOrca({
        workspaces: [
          { id: "ws-1", path: "/repos/owlgate/trevally" },
          { id: "ws-2", path: "/repos/owlgate/angelfish" },
        ],
        activeWorkspaceId: "ws-1",
      });
      // Override workspace.list to include identical `project` across multiple worktrees
      const origCall = fake.api.host.call;
      fake.api.host.call = async (method, params) => {
        if (method === "workspace.list") {
          return {
            workspaces: [
              { id: "ws-1", path: "/repos/owlgate/trevally", name: "trevally", project: "owlgate", branch: "feat/a" },
              { id: "ws-2", path: "/repos/owlgate/angelfish", name: "angelfish", project: "owlgate", branch: "feat/b" },
              { id: "ws-3", path: "/repos/matrix-script/main", name: "matrix-script", project: "matrix-script", branch: "main" },
            ],
          };
        }
        return origCall(method, params);
      };

      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:gcp-dev-box", label: "gcp-dev-box", kind: "environment", envName: "gcp-dev-box" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/home/dev/workspaces/owlgate/arapaima", name: "owlgate / arapaima" }],
          runRemote: async (_env, args) => {
            if (args[0] === "status") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: { activeRuns: [], recentRuns: [] },
                },
              };
            }
            if (args[0] === "version") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "version",
                  protocol_version: 1,
                  data: { version: "0.4.0" },
                },
              };
            }
            return { ok: false, output: null, error: "unexpected" };
          },
        },
      })(fake.api);
      await Promise.resolve();

      const localSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "local" })) as {
        repos: readonly { path: string; name: string }[];
      };
      expect(localSnap.repos.map((r) => r.name)).toEqual([
        "owlgate / trevally",
        "owlgate / angelfish",
        "matrix-script",
      ]);

      const legacySnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:gcp-dev-box" })) as {
        cliVersion: string | null;
        cliUpdateAvailable: boolean;
        hostError?: string | null;
      };
      expect(legacySnap.cliVersion).toBe("0.4.0");
      expect(legacySnap.cliUpdateAvailable).toBe(true);
      expect(legacySnap.hostError).toContain("v0.4.0");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports v1.workspaceHost, v1.checkUpdate, diagnostics list/copy/export/clear with secret redaction, and deduplicated model catalog warnings", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-v1-diag-"));
    try {
      const dbPath = join(dir, "owlgate.v1.sqlite");
      const logsDir = join(dir, "exported-logs");
      const fake = createFakeOrca({
        workspaces: [{ id: "ws-gcp-1", path: "/remote/owlgate" }],
        activeWorkspaceId: "ws-gcp-1",
      });
      const origCall = fake.api.host.call;
      fake.api.host.call = async (method, params) => {
        if (method === "workspace.list") {
          return {
            workspaces: [{ id: "ws-gcp-1", path: "/remote/owlgate", hostId: "runtime:env-gcp-id" }],
          };
        }
        return origCall(method, params);
      };

      let copiedText = "";
      createPluginWorker({
        v1DbPath: dbPath,
        exportLogsDir: logsDir,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", envId: "env-gcp-id" },
          ],
        }),
        listModels: async () => ({
          models: [
            { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai" },
          ],
          warnings: ["claude: The provider did not return a model listing. (model_catalog_unavailable)"],
          error: "claude: The provider did not return a model listing. (model_catalog_unavailable)",
        }),
        fetchLatestReleaseTag: async () => ({ ok: true, tag: "v9.9.9" }),
        copyToClipboard: async (text) => {
          copiedText = text;
          return true;
        },
      })(fake.api);
      await Promise.resolve();

      // 1. v1.workspaceHost maps active remote workspace to env:Gcp
      const wsHost = (await fake.handlers.get("v1.workspaceHost")!({})) as {
        hostId: string;
        workspaceId: string | null;
        repoRoot: string | null;
      };
      expect(wsHost).toEqual({
        hostId: "env:Gcp",
        workspaceId: "ws-gcp-1",
        repoRoot: "/remote/owlgate",
      });

      // 2. v1.checkUpdate detects newer tag and logs into diagnostics
      const checkRes = (await fake.handlers.get("v1.checkUpdate")!({ hostId: "local" })) as {
        ok: boolean;
        latestVersion?: string;
        updateAvailable?: boolean;
      };
      expect(checkRes.ok).toBe(true);
      expect(checkRes.latestVersion).toBe("9.9.9");
      expect(checkRes.updateAvailable).toBe(true);

      // 3. v1.models.list records partial catalog warnings into diagnostics
      await fake.handlers.get("v1.models.list")!({ hostId: "local" });
      await fake.handlers.get("diagnostics.record")!({
        level: "error",
        event: "panel.test",
        hostId: "local",
        detail: "token=ghp_123456789012345678901234567890 failed",
      });

      const diagList = (await fake.handlers.get("diagnostics.list")!({ hostId: "local" })) as {
        entries: readonly { event: string; detail: string }[];
        reportText: string;
      };
      expect(diagList.entries.length).toBeGreaterThanOrEqual(2);
      expect(diagList.reportText).toContain("v1.models.list");
      expect(diagList.reportText).toContain("model_catalog_unavailable");
      expect(diagList.reportText).not.toContain("ghp_123456789012345678901234567890");
      expect(diagList.reportText).toContain("REDACTED");

      // 4. diagnostics.copy redacts secrets before copying to clipboard
      const copyRes = (await fake.handlers.get("diagnostics.copy")!({
        text: "Bearer sk-123456789012345678901234567890 ok",
      })) as { ok: boolean };
      expect(copyRes.ok).toBe(true);
      expect(copiedText).not.toContain("sk-123456789012345678901234567890");
      expect(copiedText).toContain("[REDACTED");

      // 5. diagnostics.export writes sanitized log file to disk
      const expRes = (await fake.handlers.get("diagnostics.export")!({ hostId: "local" })) as {
        ok: boolean;
        path?: string;
      };
      expect(expRes.ok).toBe(true);
      expect(expRes.path).toBeTruthy();
      const exported = readFileSync(expRes.path!, "utf8");
      expect(exported).toContain("=== OwlGate Diagnostics ===");
      expect(exported).not.toContain("ghp_123456789012345678901234567890");

      // 6. diagnostics.clear clears entries for that host
      await fake.handlers.get("diagnostics.clear")!({ hostId: "local" });
      const afterClear = (await fake.handlers.get("diagnostics.list")!({ hostId: "local" })) as {
        entries: readonly unknown[];
      };
      expect(afterClear.entries).toHaveLength(0);

      // 7. listModelsViaOrca strips duplicated `${agent}: ${agent}:` prefix
      const catalog = await listModelsViaOrca(null, "orca", async (_bin, args) => {
        if (args[0] === "agent" && args[1] === "installed") {
          return { ok: true, result: { agents: [{ id: "claude" }, { id: "codex" }] } };
        }
        if (args.includes("claude")) {
          return {
            ok: false,
            error: {
              message: "claude: The provider did not return a model listing for this host and workspace.",
              code: "model_catalog_unavailable",
            },
          };
        }
        return {
          ok: true,
          result: { models: [{ id: "gpt-6.2-astra", label: "GPT-6.2 Astra" }] },
        };
      });
      expect(catalog.models).toHaveLength(1);
      expect(catalog.warnings).toEqual([
        "claude: The provider did not return a model listing for this host and workspace.",
      ]);
      expect(catalog.error).not.toContain("claude: claude:");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
