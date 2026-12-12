import { execFileSync, spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { servePanelStatus } from "../../src/apps/cli/panel-status.js";
import { PANEL_STATUS_ARGS, STATUS_SESSION_FLAG } from "../../src/apps/shared/panel-status.js";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { OrcaToolBeforeEvent, OrcaWorkerApi } from "orca/worker";
import { describe, expect, it, vi } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
import { computeMedianMs, HostTimingTracker } from "../../src/apps/plugin/diagnostics.js";
import { hostKeyLabel, parseHostKey, toHostKey } from "../../src/apps/plugin/host-key.js";
import {
  activateSyncTerminals,
  buildChunkCleanupCommand,
  buildChunkSliceCommand,
  buildCliInstallCommand,
  buildPairedEnvCommand,
  buildPairedEnvSendCommands,
  classifyRemoteCommandPriority,
  clearOrcaEnvCaches,
  clearSyncTerminals,
  collapseWorktreesToProjects,
  decodeEncodedCliJson,
  DNS_RESULT_ORDER_FLAG,
  enqueueEnvCommand,
  ensureLocalCliAutoInstalled,
  environmentsConfigFingerprint,
  extractChunkedManifest,
  extractChunkSlice,
  extractMarkedCliJson,
  HAPPY_EYEBALLS_TIMEOUT_FLAG,
  installCliOnPairedEnv,
  invalidatePairedEnvRepos,
  canOverlapPairedStatus,
  listModelsViaOrca,
  listPairedEnvReposWithMetaAsync,
  listPairedEnvWorktreesAsync,
  mergeOrcaEnvironmentsIntoHosts,
  packBundledCliPayload,
  parseOrcaHostListJson,
  parseOrcaModelList,
  PLUGIN_VERSION,
  readOrcaEnvironmentsFile,
  reconcileActiveRepoIntoProjects,
  repairStaleManagedLocalCliShim,
  resolveInstallChunkSize,
  resolveOrcaExecSpec,
  resolvePairedEnvViaHostApi,
  runCliOnPairedEnv,
  sweepOrphanSyncTerminals,
  withHappyEyeballsEnv,
  wrapWindowsHostApiCommand,
  type HostApiBridge,
  type RemoteExecDiag,
  type RunOrcaJsonFn,
} from "../../src/apps/plugin/orca-env.js";
import { buildPairedEnvSnapshot, clearRemoteRootProbeCache, installRemoteCli, type RemoteHostOps } from "../../src/apps/plugin/remote-host-service.js";
import {
  loadLocalScopedPolicy,
  mergeScopedPolicyOverlays,
  promoteLocalPolicyKeys,
  saveLocalScopedPolicyPatch,
  unsetLocalPolicyKeys,
} from "../../src/apps/plugin/policy-scope-store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { handleV1Status } from "../../src/apps/cli/commands/status-report-cmd.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import {
  buildV1PanelSnapshot,
  runV1PolicyTest,
  type V1ActionResult,
  type V1ConfigShowResponse,
  type V1GuidanceStatusResponse,
  type V1PanelSnapshot,
} from "../../src/apps/plugin/v1-panel-service.js";
import { patchedPolicyKeys, subtractPolicySavePatch } from "../../src/apps/plugin/policy-utils.js";
import { createPluginWorker, deactivate, mergeGlobalIntoRepoPolicy, mergeModelCatalogWithCache } from "../../src/apps/plugin/worker.js";

function createFakeOrca(opts: {
  readonly workspaces?: readonly { readonly id: string; readonly path: string; readonly hostId?: string }[];
  readonly projects?: readonly { readonly id: string; readonly name: string; readonly kind: string; readonly hostId: string; readonly path: string }[];
  readonly activeWorkspaceId?: string;
  readonly storage?: Map<string, unknown>;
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
        if (method === "project.list" && opts.projects) {
          return { projects: opts.projects };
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
        events.set(event, fn as (payload?: unknown) => Promise<void> | void);
      },
    },
    storage: {
      get: async (k) => opts.storage?.get(k) ?? null,
      set: async (k, v) => {
        opts.storage?.set(k, v);
      },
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
    expect(forceDeny).toContain("terminal");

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

      const hookFn = fake.hooks.get("agent.tool.before")!;
      const denied = hookFn({
        tool: "Bash",
        workspaceId: `ws::${dir}`,
        input: { command: "git push origin feat/x" },
      }) as { deny?: string } | undefined;
      expect(denied?.deny).toContain("owlgate review");
      expect(denied?.deny).toContain("--skip");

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

      const snap = (await fake.handlers.get("v1.snapshot")!({})) as {
        repoRoot: string | null;
        pipelines: readonly { steps: readonly { caseId: string }[] }[];
      };
      expect(snap.repoRoot).toBe(dir);
      expect(snap.pipelines[0]?.steps[0]?.caseId).toBe("rev-ok");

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
      const remoteInstallCalls: Array<{ envName: string; extraArgs: number }> = [];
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
                    cliVersion: "1.11.0",
                    presence: "resting",
                    paused: false,
                    pipelines: [
                      {
                        worktreePath: "/remote/owlgate",
                        repo: "matrix7095/owlgate",
                        branch: "feat/remote",
                        updatedAt: "2026-12-08T01:00:00Z",
                        state: "pass",
                        totals: { durationMs: 60000, tokens: 1000, findings: 0, resolved: 0, open: 0 },
                        steps: [
                          {
                            key: "rem-rev-1#1",
                            caseId: "rem-rev-1",
                            role: "reviewer",
                            kind: "review",
                            label: "审查 R1",
                            round: 1,
                            agent: "codex",
                            model: "gpt-6.2-astra",
                            effort: "high",
                            family: "openai",
                            startedAt: "2026-12-08T00:59:00Z",
                            endedAt: "2026-12-08T01:00:00Z",
                            durationMs: 60000,
                            tokens: 1000,
                            verdict: "pass",
                            conclusion: "PASS",
                            summary: null,
                            trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: null },
                            raised: [],
                            resolved: [],
                            sessionId: null,
                            terminalHandle: null,
                            sessionAlive: false,
                          },
                        ],
                        findings: [],
                      },
                    ],
                    policy: {
                      ok: true,
                      source: "repo",
                      path: "/remote/owlgate/.owlgate/policy.yaml",
                      policy: {
                        version: 1,
                        cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
                        roles: {
                          oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
                          reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
                        },
                        review: { arbitrate_after: 3, max_rounds: 6 },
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
          installCli: async (...args) => {
            const [envName] = args;
            remoteInstallCalls.push({ envName, extraArgs: args.length - 1 });
            return { ok: true, message: `${envName} CLI 已同步为插件内置版本 v${PLUGIN_VERSION}` };
          },
        },
      })(fake.api);
      await Promise.resolve();

      const saveLocal = (await fake.handlers.get("v1.config.save")!({
        hostId: "local",
        repoRoot: dir,
        patch: {
          cross_family: { reviewer: "any" },
          review: { arbitrate_after: 2, max_rounds: 4 },
        },
      })) as { ok: boolean };
      expect(saveLocal.ok).toBe(true);
      const written = readFileSync(join(dir, ".owlgate", "policy.yaml"), "utf8");
      expect(written).toContain("max_rounds: 4");
      expect(written).toContain("cross_family:");
      expect(written).toContain("reviewer: any");
      expect(written).not.toContain("reviewer_family:");

      await fake.handlers.get("v1.delegation.grantLease")!({ hostId: "local", scopeType: "global", forDuration: "2h" });
      await fake.handlers.get("v1.pause.set")!({ hostId: "local", paused: true });
      const localSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: dir })) as {
        presence: string;
        paused: boolean;
        hosts: readonly { hostId: string }[];
      };
      expect(localSnap.presence).toBe("resting");
      expect(localSnap.paused).toBe(true);
      expect(localSnap.hosts.map((h) => h.hostId)).toEqual(["local", "env:Gcp"]);

      await fake.handlers.get("v1.models.list")!({ hostId: "local" });
      await fake.handlers.get("v1.models.list")!({ hostId: "local" });
      expect(modelFetchCount).toBe(1);
      await fake.handlers.get("v1.models.list")!({ hostId: "local", force: true });
      expect(modelFetchCount).toBe(2);

      const gcpSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp" })) as {
        hostId: string;
        cliVersion: string;
        pipelines: readonly { steps: readonly { caseId: string }[] }[];
      };
      expect(gcpSnap.hostId).toBe("env:Gcp");
      expect(gcpSnap.cliVersion).toBe("1.11.0");
      expect(gcpSnap.pipelines[0]?.steps[0]?.caseId).toBe("rem-rev-1");

      const saveGcp = (await fake.handlers.get("v1.config.save")!({
        hostId: "env:Gcp",
        repoRoot: "/remote/owlgate",
        patch: { review: { max_rounds: 8 } },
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
        versionTag: "v9.9.9-untrusted",
      })) as { ok: boolean; message?: string };
      expect(gcpInstall.ok).toBe(true);
      expect(gcpInstall.message).toContain(`v${PLUGIN_VERSION}`);
      expect(gcpInstall.message).not.toContain("v9.9.9-untrusted");
      expect(
        remoteCommands.some((c) => c.envName === "Gcp" && c.args[0] === "upgrade"),
      ).toBe(false);
      expect(remoteInstallCalls).toEqual([{ envName: "Gcp", extraArgs: 0 }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("parses host keys, Orca host list, model catalog, marked remote CLI output, and v1 install commands", () => {
    expect(toHostKey("")).toBe("local");
    expect(parseHostKey("env:WinNas")).toEqual({ kind: "paired", raw: "env:WinNas", envName: "WinNas" });
    expect(hostKeyLabel("local")).toBe("Local");
    expect(hostKeyLabel("local", "zh-CN")).toBe("本地");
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
    expect(posixCmd).toContain("bin/owlgate.bundle.mjs");
    const winCmd = buildPairedEnvCommand(["status", "--all"], true);
    expect(winCmd).not.toContain("@@OG-BEGIN-B64");
    expect(winCmd).toContain("ToBase64String");
    expect(winCmd).toContain("owlgate.bundle.mjs");
    expect(winCmd).toContain("-ge 24");

    const manyCandidates = Array.from({ length: 14 }, (_, i) => ({
      agent: "codex",
      model: `gpt-6.2-astra-${i}`,
      effort: "high",
    }));
    const patchArg = JSON.stringify({ roles: { reviewer: manyCandidates, oracle: manyCandidates } });
    const largePosixCmd = buildPairedEnvCommand(
      ["config", "set", "--repo-root", "/repos/example", "--patch", patchArg],
      false,
    );
    expect(largePosixCmd.split(patchArg).length - 1).toBe(1);
    for (const line of largePosixCmd.split("\n")) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThan(3_000);
    }
    const largeWinCmd = buildPairedEnvCommand(
      ["config", "set", "--repo-root", "/repos/example", "--patch", patchArg],
      true,
    );
    expect(largeWinCmd.split("gpt-6.2-astra-0").length - 1).toBe(2);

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

    const dummySha = "a".repeat(64);
    expect(() => buildCliInstallCommand(false, "v1.1.0")).toThrow(/Invalid payload SHA-256/);
    expect(() => buildCliInstallCommand(true, "not-a-sha")).toThrow(/Invalid payload SHA-256/);

    const unixInstallCmd = buildCliInstallCommand(false, dummySha);
    const winInstallCmd = buildCliInstallCommand(true, dummySha);
    for (const cmd of [unixInstallCmd, winInstallCmd]) {
      expect(cmd).not.toContain("raw.githubusercontent.com");
      expect(cmd).not.toContain("curl ");
      expect(cmd).not.toContain("Invoke-WebRequest");
      expect(cmd).not.toContain('rm -f "$HOME/.local/bin/owlgate"');
      expect(cmd).toContain("sha256");
      expect(cmd).toContain(dummySha);
    }
    for (const line of unixInstallCmd.split("\n")) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThan(512);
    }
  });

  it("syncs reviewed bundled CLI files with SHA-256 verification, atomic rollback, PTY compatibility, and exact shim ownership guards", async () => {
    const packed = packBundledCliPayload(process.cwd());
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    expect(packed.payload.version).toBe(PLUGIN_VERSION);
    expect(packed.payload.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(packed.payload.fileNames).toEqual(
      expect.arrayContaining([
        "bin/owlgate.mjs",
        "bin/owlgate.bundle.mjs",
        "policy/default.yaml",
        "policy/l2-rules.yaml",
        "prompts/reviewer.md",
      ]),
    );
    const decodedBundle = JSON.parse(
      gunzipSync(Buffer.from(packed.payload.base64, "base64")).toString("utf8"),
    ) as { installer: string; files: Record<string, string> };
    expect(decodedBundle.installer).toContain("# owlgate-plugin-shim");
    expect(decodedBundle.installer).toContain("rem owlgate-plugin-shim");
    expect(decodedBundle.installer).not.toContain("raw.githubusercontent.com");

    const fakeHome = mkdtempSync(join(tmpdir(), "owlgate-remote-sync-"));
    try {
      const isolatedEnv = (homeDir: string) => ({
        ...process.env,
        HOME: homeDir,
        USERPROFILE: homeDir,
        LOCALAPPDATA: join(homeDir, "AppData", "Local"),
      });

      const customContent = "#!/bin/sh\necho preserved-user-cli\n";

      if (process.platform !== "win32") {
        if (existsSync("/bin/dash")) {
          const pyCheck = spawnSync("python3", ["--version"], { stdio: "ignore" });
          if (pyCheck.status === 0) {
            const ptyScript = [
              "import os, pty, sys, time, select, signal",
              "cmd = sys.stdin.buffer.read()",
              "pid, term = pty.fork()",
              'if not pid: os.execve("/bin/dash", ["dash", "-i"], dict(os.environ, ENV="/dev/null", PS1="r> ", PS2="c> "))',
              "def drain(wait_s):",
              '  buf = b""; end = time.monotonic() + wait_s',
              "  while time.monotonic() < end:",
              "    if not select.select([term], [], [], max(0, end - time.monotonic()))[0]: break",
              "    try: chunk = os.read(term, 65536)",
              "    except OSError: break",
              "    if not chunk: break",
              "    buf += chunk",
              '    if b"@@OG-INSTALL-READY" in buf: break',
              "  return buf",
              "try:",
              "  drain(0.15)",
              '  out = b""',
              '  for line in cmd.split(b"\\n"):',
              '    os.write(term, line + b"\\n")',
              "    out += drain(0.05)",
              '    if b"@@OG-INSTALL-READY" in out: break',
              '  if b"@@OG-INSTALL-READY" not in out: out += drain(4.0)',
              '  sys.exit(0 if any(l.strip() == b"@@OG-INSTALL-READY" for l in out.splitlines()) else 1)',
              "finally:",
              "  try: os.killpg(pid, signal.SIGKILL)",
              "  except OSError:",
              "    try: os.kill(pid, signal.SIGKILL)",
              "    except OSError: pass",
              "  os.close(term)",
              "  try: os.waitpid(pid, 0)",
              "  except OSError: pass",
            ].join("\n");
            const ptyRes = spawnSync("python3", ["-B", "-c", ptyScript], {
              input: buildCliInstallCommand(false, packed.payload.sha256),
              env: isolatedEnv(fakeHome),
              encoding: "utf8",
              timeout: 15_000,
            });
            expect(ptyRes.status, ptyRes.stderr).toBe(0);
          }
        }

        const runUnixInstaller = (homeDir: string, expectedSha: string, b64Body: string) => {
          const cmd = buildCliInstallCommand(false, expectedSha);
          const input = `@@OG-PAYLOAD-BEGIN\n${b64Body}\n@@OG-PAYLOAD-END\n`;
          return spawnSync("sh", ["-c", cmd], {
            env: isolatedEnv(homeDir),
            input,
            encoding: "utf8",
            timeout: 30_000,
          });
        };

        const fresh = runUnixInstaller(fakeHome, packed.payload.sha256, packed.payload.base64);
        expect(fresh.status, fresh.stderr).toBe(0);
        expect(fresh.stdout).toContain("@@OG-INSTALL-READY");
        expect(fresh.stdout).toContain("@@OG-INSTALL-OK");
        expect(fresh.stdout).not.toContain("SHIM-PRESERVED");

        const shimPath = join(fakeHome, ".local", "bin", "owlgate");
        const shareRoot = join(fakeHome, ".local", "share", "owlgate");
        expect(existsSync(join(shareRoot, "bin", "owlgate.mjs"))).toBe(true);
        expect(existsSync(join(shareRoot, "bin", "owlgate.bundle.mjs"))).toBe(true);
        expect(existsSync(join(shareRoot, "policy", "default.yaml"))).toBe(true);
        expect(existsSync(join(shareRoot, "policy", "l2-rules.yaml"))).toBe(true);
        expect(existsSync(join(shareRoot, "prompts", "reviewer.md"))).toBe(true);
        expect(readFileSync(shimPath, "utf8")).toContain("# owlgate-plugin-shim");
        expect(readdirSync(shareRoot).filter((f) => f.startsWith(".staging-") || f.startsWith(".backup-"))).toEqual([]);

        const verOut = execFileSync(shimPath, ["version", "--json"], { encoding: "utf8" });
        const verParsed = JSON.parse(verOut) as { ok?: boolean; data?: { version?: string } };
        expect(verParsed.ok).toBe(true);
        expect(verParsed.data?.version).toBe(PLUGIN_VERSION);

        const managedReinstall = runUnixInstaller(fakeHome, packed.payload.sha256, packed.payload.base64);
        expect(managedReinstall.status).toBe(0);
        expect(managedReinstall.stdout).toContain("@@OG-INSTALL-OK");
        expect(managedReinstall.stdout).not.toContain("SHIM-PRESERVED");

        writeFileSync(shimPath, customContent, { encoding: "utf8", mode: 0o755 });
        const userPolicyPath = join(shareRoot, "policy", "team.yaml");
        writeFileSync(userPolicyPath, "custom: true\n", "utf8");
        const staleDistDir = join(shareRoot, "dist");
        mkdirSync(staleDistDir, { recursive: true });
        writeFileSync(
          join(staleDistDir, "owlgate.mjs"),
          'export function runCliMain() { console.log(JSON.stringify({ ok: true, data: { version: "0.0.1-stale" } })); }\n',
          "utf8",
        );
        const preservedFile = runUnixInstaller(fakeHome, packed.payload.sha256, packed.payload.base64);
        expect(preservedFile.status).toBe(0);
        expect(preservedFile.stdout).toContain("@@OG-INSTALL-OK SHIM-PRESERVED");
        expect(readFileSync(shimPath, "utf8")).toBe(customContent);
        expect(readFileSync(userPolicyPath, "utf8")).toBe("custom: true\n");

        const pairedRun = spawnSync("sh", ["-c", buildPairedEnvCommand(["version"], false)], {
          env: isolatedEnv(fakeHome),
          encoding: "utf8",
          timeout: 15_000,
        });
        expect(pairedRun.status, pairedRun.stderr).toBe(0);
        const extracted = extractMarkedCliJson(pairedRun.stdout.split(/\r?\n/));
        expect(extracted.ok).toBe(true);
        if (extracted.ok) {
          const parsedVer = JSON.parse(extracted.jsonText) as { ok?: boolean; data?: { version?: string } };
          expect(parsedVer.ok).toBe(true);
          expect(parsedVer.data?.version).toBe(PLUGIN_VERSION);
        }

        const externalTarget = join(fakeHome, "external-marked.sh");
        writeFileSync(externalTarget, "#!/bin/sh\n# owlgate-plugin-shim\necho external\n", "utf8");
        rmSync(shimPath, { force: true });
        symlinkSync(externalTarget, shimPath);
        const preservedLink = runUnixInstaller(fakeHome, packed.payload.sha256, packed.payload.base64);
        expect(preservedLink.status).toBe(0);
        expect(preservedLink.stdout).toContain("@@OG-INSTALL-OK SHIM-PRESERVED");
        expect(lstatSync(shimPath).isSymbolicLink()).toBe(true);
        expect(readlinkSync(shimPath)).toBe(externalTarget);

        const tamperedB64 = `AAAA${packed.payload.base64.slice(4)}`;
        const tampered = runUnixInstaller(fakeHome, packed.payload.sha256, tamperedB64);
        expect(tampered.status).not.toBe(0);
        expect(tampered.stdout).toContain("@@OG-INSTALL-ERR");
        expect(tampered.stdout).toContain("SHA-256 mismatch");
        expect(readdirSync(shareRoot).filter((f) => f.startsWith(".staging-") || f.startsWith(".backup-"))).toEqual([]);
        expect(lstatSync(shimPath).isSymbolicLink()).toBe(true);

        const atomicHome = join(fakeHome, "atomic-home");
        const atomicShare = join(atomicHome, ".local", "share", "owlgate");
        mkdirSync(join(atomicShare, "bin"), { recursive: true });
        const oldBundlePath = join(atomicShare, "bin", "owlgate.bundle.mjs");
        writeFileSync(oldBundlePath, "old-bundle-content", "utf8");
        writeFileSync(join(atomicShare, "prompts"), "occupied-file", "utf8");
        const failedSwap = runUnixInstaller(atomicHome, packed.payload.sha256, packed.payload.base64);
        expect(failedSwap.status).not.toBe(0);
        expect(failedSwap.stdout).toContain("@@OG-INSTALL-ERR");
        expect(readFileSync(oldBundlePath, "utf8")).toBe("old-bundle-content");
        expect(readFileSync(join(atomicShare, "prompts"), "utf8")).toBe("occupied-file");
        expect(readdirSync(atomicShare).filter((f) => f.startsWith(".staging-") || f.startsWith(".backup-"))).toEqual([]);

        const backupErrHome = join(fakeHome, "backup-err-home");
        const backupErrShare = join(backupErrHome, ".local", "share", "owlgate");
        mkdirSync(join(backupErrShare, "bin"), { recursive: true });
        writeFileSync(join(backupErrShare, "bin", "owlgate.bundle.mjs"), "old", "utf8");
        const payloadJsonPath = join(fakeHome, "direct-payload.json");
        writeFileSync(
          payloadJsonPath,
          gunzipSync(Buffer.from(packed.payload.base64, "base64")).toString("utf8"),
          "utf8",
        );
        const backupRmHook =
          'const _fs=require("node:fs"),_p=require("node:path"),_rm=_fs.rmSync;' +
          '_fs.rmSync=(dst,opts)=>{if(_p.basename(dst).startsWith(".backup-")){_rm(_p.join(dst,"bin"),opts);throw new Error("EACCES during backup cleanup");}return _rm(dst,opts);};';
        const backupErrRun = spawnSync(
          process.execPath,
          ["-e", `${backupRmHook}\n${decodedBundle.installer}`, "installer", payloadJsonPath],
          { env: isolatedEnv(backupErrHome), encoding: "utf8", timeout: 15_000 },
        );
        expect(backupErrRun.status, backupErrRun.stderr).toBe(0);
        expect(backupErrRun.stdout).toContain("@@OG-INSTALL-OK");
        expect(existsSync(join(backupErrShare, "bin", "owlgate.bundle.mjs"))).toBe(true);
        expect(readFileSync(join(backupErrShare, "bin", "owlgate.bundle.mjs"), "utf8")).not.toBe("old");
      } else {
        const winEnv = isolatedEnv(fakeHome);
        const cmd = buildCliInstallCommand(true, packed.payload.sha256);
        const winRun = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd], {
          env: winEnv,
          input: `@@OG-PAYLOAD-BEGIN\r\n${packed.payload.base64}\r\n@@OG-PAYLOAD-END\r\n`,
          encoding: "utf8",
          timeout: 30_000,
        });
        expect(winRun.status, winRun.stderr).toBe(0);
        expect(winRun.stdout).toContain("@@OG-INSTALL-OK");
        const winRoot = join(winEnv.LOCALAPPDATA, "owlgate");
        expect(existsSync(join(winRoot, "bin", "owlgate.mjs"))).toBe(true);
        expect(readFileSync(join(winRoot, "owlgate.cmd"), "utf8")).toContain("rem owlgate-plugin-shim");
      }

      const localHome = join(fakeHome, "local-home");
      mkdirSync(localHome, { recursive: true });
      const posixFresh = ensureLocalCliAutoInstalled(process.cwd(), localHome, "linux", process.execPath);
      expect(posixFresh.created).toBe(true);
      expect(posixFresh.preserved).toBeUndefined();
      expect(readFileSync(posixFresh.installedPath!, "utf8")).toContain("# owlgate-plugin-shim");

      writeFileSync(posixFresh.installedPath!, customContent, "utf8");
      const posixGuarded = ensureLocalCliAutoInstalled(process.cwd(), localHome, "linux", process.execPath);
      expect(posixGuarded.created).toBe(false);
      expect(posixGuarded.preserved).toBe(true);
      expect(readFileSync(posixFresh.installedPath!, "utf8")).toBe(customContent);

      const prevLocalAppData = process.env["LOCALAPPDATA"];
      process.env["LOCALAPPDATA"] = join(localHome, "LocalAppData");
      try {
        const winFresh = ensureLocalCliAutoInstalled(process.cwd(), localHome, "win32", "C:\\node\\node.exe");
        expect(winFresh.created).toBe(true);
        expect(readFileSync(winFresh.installedPath!, "utf8")).toContain("rem owlgate-plugin-shim");

        const trickyWrapper = '@echo off\r\ncall "%USERPROFILE%\\tools\\owlgate-plugin-shim.cmd" %*\r\n';
        writeFileSync(winFresh.installedPath!, trickyWrapper, "utf8");
        const winGuarded = ensureLocalCliAutoInstalled(process.cwd(), localHome, "win32", "C:\\node\\node.exe");
        expect(winGuarded.created).toBe(false);
        expect(winGuarded.preserved).toBe(true);
        expect(readFileSync(winFresh.installedPath!, "utf8")).toBe(trickyWrapper);

        const userCheckoutWrapper = '@echo off\r\nnode "%USERPROFILE%\\work\\owlgate\\bin\\owlgate.mjs" %*\r\n';
        writeFileSync(winFresh.installedPath!, userCheckoutWrapper, "utf8");
        const winCheckoutGuarded = ensureLocalCliAutoInstalled(process.cwd(), localHome, "win32", "C:\\node\\node.exe");
        expect(winCheckoutGuarded.created).toBe(false);
        expect(winCheckoutGuarded.preserved).toBe(true);
        expect(readFileSync(winFresh.installedPath!, "utf8")).toBe(userCheckoutWrapper);

        const personalCheckoutLauncher =
          '@echo off\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"C:/Tools/Electron/electron.exe" "D:/src/owlgate/bin/owlgate.mjs" %*\r\n';
        writeFileSync(winFresh.installedPath!, personalCheckoutLauncher, "utf8");
        const winPersonalGuarded = ensureLocalCliAutoInstalled(process.cwd(), localHome, "win32", "C:\\New\\Orca.exe");
        expect(winPersonalGuarded.created).toBe(false);
        expect(winPersonalGuarded.preserved).toBe(true);
        expect(readFileSync(winFresh.installedPath!, "utf8")).toBe(personalCheckoutLauncher);
      } finally {
        if (prevLocalAppData === undefined) delete process.env["LOCALAPPDATA"];
        else process.env["LOCALAPPDATA"] = prevLocalAppData;
      }

      expect(resolveInstallChunkSize("/usr/local/bin/orca", undefined, "darwin")).toBe(32_000);
      expect(resolveInstallChunkSize("/home/user/.config/orca/cli/bin/orca", undefined, "linux")).toBe(32_000);
      expect(resolveInstallChunkSize("C:\\Users\\a\\orca.exe", undefined, "win32")).toBe(24_000);
      expect(resolveInstallChunkSize("C:\\Users\\a\\orca.cmd", undefined, "win32")).toBe(6_000);
      expect(resolveInstallChunkSize("C:\\Users\\a\\orca.bat", undefined, "win32")).toBe(6_000);
      expect(resolveInstallChunkSize("/usr/local/bin/orca", 100, "darwin")).toBe(256);
      expect(resolveInstallChunkSize("/usr/local/bin/orca", 16_000, "darwin")).toBe(16_000);

      if (process.platform !== "win32") {
        const fakeOrcaDir = join(fakeHome, "fake-orca");
        const stateFile = join(fakeOrcaDir, "state.json");
        const fakeOrcaBin = join(fakeOrcaDir, "fake-orca.mjs");
        mkdirSync(fakeOrcaDir, { recursive: true });
        writeFileSync(
          fakeOrcaBin,
          `#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const statePath = ${JSON.stringify(stateFile)};
const mode = process.env.FAKE_ORCA_MODE || "ok";
const load = () => existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { sent: [], sentHadEnter: false, closed: false };
const save = (s) => writeFileSync(statePath, JSON.stringify(s), "utf8");
if (args[0] === "worktree" && args[1] === "list") {
  console.log(JSON.stringify({ ok: true, result: { worktrees: [{ id: "wt-1", path: "/remote/repo" }] } }));
} else if (args[0] === "terminal" && args[1] === "create") {
  const s = load();
  s.command = args[args.indexOf("--command") + 1];
  save(s);
  console.log(JSON.stringify({ ok: true, result: { terminal: { handle: "term-install-1" } } }));
} else if (args[0] === "terminal" && args[1] === "send") {
  const s = load();
  if (args.includes("--enter")) s.sentHadEnter = true;
  s.sent.push(args[args.indexOf("--text") + 1]);
  save(s);
  if (mode === "json-error" && s.sent.length === 2) {
    console.log(JSON.stringify({ ok: false, error: { code: "relay_disconnected", message: "remote peer offline" } }));
    process.exit(1);
  }
  if (mode === "silent-final-error" && args[args.indexOf("--text") + 1].includes("@@OG-PAYLOAD-END")) {
    process.exit(1);
  }
  if (mode === "hang" && s.sent.length === 2) {
    setTimeout(() => {}, 60_000);
  } else {
    console.log(JSON.stringify({ ok: true }));
  }
} else if (args[0] === "terminal" && args[1] === "read") {
  const s = load();
  const lines = ["@@OG-INSTALL-READY"];
  if (s.sent.join("").includes("@@OG-PAYLOAD-END")) lines.push("@@OG-INSTALL-OK");
  console.log(JSON.stringify({ ok: true, result: { terminal: { tail: lines, nextCursor: lines.length } } }));
} else if (args[0] === "terminal" && args[1] === "close") {
  const s = load();
  s.closed = true;
  save(s);
  console.log(JSON.stringify({ ok: true }));
} else {
  console.log(JSON.stringify({ ok: true }));
}
`,
          { encoding: "utf8", mode: 0o755 },
        );
        chmodSync(fakeOrcaBin, 0o755);

        const syncRes = await installCliOnPairedEnv("MockEnv", {
          orcaBin: fakeOrcaBin,
          pluginRoot: process.cwd(),
          chunkSize: 16_000,
        });
        expect(syncRes.ok).toBe(true);
        expect(syncRes.message).toContain(`v${PLUGIN_VERSION}`);
        const recorded = JSON.parse(readFileSync(stateFile, "utf8")) as {
          command: string;
          sent: string[];
          sentHadEnter: boolean;
          closed: boolean;
        };
        expect(recorded.command).not.toContain("raw.githubusercontent.com");
        expect(recorded.command).toContain(packed.payload.sha256);
        expect(recorded.sentHadEnter).toBe(false);
        expect(recorded.sent.join("")).toBe(`@@OG-PAYLOAD-BEGIN${packed.payload.base64}@@OG-PAYLOAD-END`);
        expect(recorded.closed).toBe(true);

        rmSync(stateFile, { force: true });
        process.env["FAKE_ORCA_MODE"] = "json-error";
        try {
          const errRes = await installCliOnPairedEnv("MockEnvErr", {
            orcaBin: fakeOrcaBin,
            pluginRoot: process.cwd(),
            chunkSize: 16_000,
          });
          const errState = JSON.parse(readFileSync(stateFile, "utf8")) as { sent: string[] };
          expect(errRes.ok).toBe(false);
          expect(errRes.message).toContain("chunk 2/");
          expect(errRes.message).toContain("remote peer offline (relay_disconnected)");
          expect(errRes.message).not.toContain("Command failed:");
          expect(errRes.message).not.toContain(errState.sent[1]!.slice(0, 40));
        } finally {
          delete process.env["FAKE_ORCA_MODE"];
        }

        rmSync(stateFile, { force: true });
        process.env["FAKE_ORCA_MODE"] = "hang";
        try {
          const timeoutRes = await installCliOnPairedEnv("MockEnvHang", {
            orcaBin: fakeOrcaBin,
            pluginRoot: process.cwd(),
            chunkSize: 16_000,
            timeoutMs: 1_500,
          });
          const hangState = JSON.parse(readFileSync(stateFile, "utf8")) as { sent: string[] };
          expect(timeoutRes.ok).toBe(false);
          expect(timeoutRes.message).toContain("Package transfer timed out");
          expect(timeoutRes.message).toContain("chunk 2/");
          expect(timeoutRes.message).not.toContain("Command failed:");
          expect(timeoutRes.message).not.toContain(hangState.sent[1]!.slice(0, 40));
        } finally {
          delete process.env["FAKE_ORCA_MODE"];
        }

        rmSync(stateFile, { force: true });
        process.env["FAKE_ORCA_MODE"] = "silent-final-error";
        try {
          const framedLen = "@@OG-PAYLOAD-BEGIN".length + packed.payload.base64.length + "@@OG-PAYLOAD-END".length;
          const shortTailChunkSize = Math.floor((framedLen - 25) / 8);
          const tailErrRes = await installCliOnPairedEnv("MockEnvTailErr", {
            orcaBin: fakeOrcaBin,
            pluginRoot: process.cwd(),
            chunkSize: shortTailChunkSize,
          });
          const tailState = JSON.parse(readFileSync(stateFile, "utf8")) as { sent: string[] };
          const finalChunk = tailState.sent[tailState.sent.length - 1]!;
          expect(finalChunk.length).toBeLessThan(80);
          expect(tailErrRes.ok).toBe(false);
          expect(tailErrRes.message).toContain("--text <omitted>");
          expect(tailErrRes.message).not.toContain(finalChunk);
        } finally {
          delete process.env["FAKE_ORCA_MODE"];
        }
      }
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  }, 30_000);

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
        "owlgate",
        "matrix-script",
      ]);

      const prevCall = fake.api.host.call;
      fake.api.host.call = async (method, params) => {
        if (method === "project.list") {
          return {
            projects: [
              { id: "github:matrix7095/owlgate", name: "owlgate", kind: "git", hostId: "local", path: "/home/dev/owlgate" },
              { id: "github:matrix7095/matrix-script", name: "matrix-script", kind: "git", hostId: "local", path: "/home/dev/matrix-script" },
              { id: "github:matrix7095/archived", name: "archived", kind: "git", hostId: "local", path: "/home/dev/archived", hidden: true },
              { id: "github:matrix7095/remote-only", name: "remote-only", kind: "git", hostId: "runtime:rt-gcp", path: "/remote/only" },
            ],
            truncated: false,
          };
        }
        return prevCall(method, params);
      };
      const projSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "local", force: true })) as {
        repos: readonly { path: string; name: string }[];
      };
      expect(projSnap.repos.map((r) => ({ name: r.name, path: r.path }))).toEqual([
        { name: "owlgate", path: "/home/dev/owlgate" },
        { name: "matrix-script", path: "/home/dev/matrix-script" },
      ]);

      const legacySnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:gcp-dev-box" })) as {
        cliVersion: string | null;
        cliUpdateAvailable: boolean;
        hostError?: string | null;
      };
      expect(legacySnap.hostError).toBeTruthy();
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

      const wsHost = (await fake.handlers.get("v1.workspaceHost")!({})) as {
        hostId: string;
        workspaceId: string | null;
        repoRoot: string | null;
      };
      expect(wsHost).toEqual({
        hostId: "env:Gcp",
        workspaceId: "ws-gcp-1",
        repoRoot: "/remote/owlgate",
        worktreePath: "/remote/owlgate",
      });

      const checkRes = (await fake.handlers.get("v1.checkUpdate")!({ hostId: "local" })) as {
        ok: boolean;
        latestVersion?: string;
        updateAvailable?: boolean;
      };
      expect(checkRes.ok).toBe(true);
      expect(checkRes.latestVersion).toBe("9.9.9");
      expect(checkRes.updateAvailable).toBe(true);

      await fake.handlers.get("v1.models.list")!({ hostId: "local" });

      const diagList = (await fake.handlers.get("diagnostics.list")!({ hostId: "local" })) as {
        entries: readonly { event: string; detail: string }[];
        reportText: string;
      };
      expect(diagList.entries.length).toBeGreaterThanOrEqual(1);
      expect(diagList.reportText).toContain("v1.models.list");
      expect(diagList.reportText).toContain("model_catalog_unavailable");

      const copyRes = (await fake.handlers.get("diagnostics.copy")!({
        text: "Bearer sk-123456789012345678901234567890 ok",
      })) as { ok: boolean };
      expect(copyRes.ok).toBe(true);
      expect(copiedText).not.toContain("sk-123456789012345678901234567890");
      expect(copiedText).toContain("[REDACTED");

      const expRes = (await fake.handlers.get("diagnostics.export")!({ hostId: "local" })) as {
        ok: boolean;
        path?: string;
      };
      expect(expRes.ok).toBe(true);
      expect(expRes.path).toBeTruthy();
      const exported = readFileSync(expRes.path!, "utf8");
      expect(exported).toContain("=== OwlGate Diagnostics ===");
      expect(exported).not.toContain("ghp_123456789012345678901234567890");

      await fake.handlers.get("diagnostics.clear")!({ hostId: "local" });
      const afterClear = (await fake.handlers.get("diagnostics.list")!({ hostId: "local" })) as {
        entries: readonly unknown[];
      };
      expect(afterClear.entries).toHaveLength(0);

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

  it("accepts only bounded refresh tokens in a fixed-scope status process and rereads the store", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-session-"));
    const oldPath = process.env["OWLGATE_V1_DB_PATH"];
    const dbPath = join(dir, "session.sqlite");
    process.env["OWLGATE_V1_DB_PATH"] = dbPath;
    const frames: string[] = [];
    try {
      const input = Readable.from([": og-status-11111111", "11111111\r\n", "resume\n"]);
      const code = await servePanelStatus(["0000000000000000"], input, async (frame) => {
        frames.push(frame);
        if (frames.length === 1) {
          const store = new SqliteV1Store(dbPath);
          try { store.setSetting("paused", "1"); } finally { store.close(); }
        }
      });
      expect(code).toBe(2);
      expect(frames).toHaveLength(2);
      frames.forEach((frame, i) => {
        const decoded = extractMarkedCliJson(frame.split("\n"), { nonce: String(i).repeat(16) });
        expect(decoded.ok && JSON.parse(decoded.jsonText).data.paused).toBe(i === 1);
      });
    } finally {
      if (oldPath === undefined) delete process.env["OWLGATE_V1_DB_PATH"];
      else process.env["OWLGATE_V1_DB_PATH"] = oldPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(["host", "cli"])("isolates paired status from writes, recovers expired sessions and unloads (%s)", async (transport) => {
    activateSyncTerminals();
    await clearSyncTerminals({ close: false });
    vi.useFakeTimers();
    const env = "Status-" + transport;
    const terminals = new Map<string, string>();
    const sent: Array<[string, string]> = [];
    const closed: string[] = [];
    const diags: RemoteExecDiag[] = [];
    let expired = false;
    let cursor = 0;
    const create = (text = "") => {
      const id = "term-" + terminals.size;
      terminals.set(id, text);
      return id;
    };
    const send = (id: string, text: string) => {
      sent.push([id, text.trim()]);
      terminals.set(id, text);
    };
    const read = (id: string) => {
      const text = terminals.get(id)!;
      const token = text.trim().startsWith(": og-status-");
      if (expired && token) return [];
      const nonce = token ? text.trim().slice(12) : text.includes(STATUS_SESSION_FLAG)
        ? text.split(STATUS_SESSION_FLAG + " ")[1]!.split(" ")[0] : /-END:([0-9a-f]+)/.exec(text)?.[1];
      const payload = { schema_version: 1, protocol_version: 1, ok: true, command: "status", data: { cliVersion: PLUGIN_VERSION, panelStatusSession: 1 } };
      return [`@@OG-BEGIN:${nonce}`, JSON.stringify(payload), `@@OG-END:${nonce} 0`];
    };
    const hostApi: HostApiBridge = {
      call: async (method, params) => {
        const id = String(params?.["terminalId"]);
        if (method === "workspace.list") return { workspaces: [{ id: "wt", path: "/repo", hostId: "runtime:session" }] };
        if (method === "terminal.create") return { terminalId: create() };
        if (method === "terminal.sendText") { send(id, String(params?.["text"])); return { accepted: true }; }
        if (method === "terminal.read") return { lines: read(id) };
        if (method === "terminal.close") closed.push(id);
        return {};
      },
    };
    const runJson: RunOrcaJsonFn = async (_bin, args) => {
      const value = (flag: string) => args[args.indexOf(flag) + 1]!;
      const id = value("--terminal");
      if (args[0] === "worktree") return { result: { worktrees: [{ id: "wt", path: "/repo" }] } };
      if (args[1] === "create") return { result: { terminal: { handle: create(value("--command")) } } };
      if (args[1] === "send") send(id, value("--text"));
      if (args[1] === "read") return { result: { terminal: { tail: read(id), nextCursor: cursor += 3 } } };
      if (args[1] === "close") closed.push(id);
      return { ok: true };
    };
    const run = (args: readonly string[]) => runCliOnPairedEnv(env, args, {
      ...(transport === "host" ? { hostApi } : {}), runJson, runtimeId: "session", pollIntervalMs: 0,
      sweepOrphans: false, onExecDiag: (diag) => diags.push(diag),
    });
    try {
      const status = [...PANEL_STATUS_ARGS, "--repo-root", "/repo"];
      expect(classifyRemoteCommandPriority(status)).toBe("low");
      expect((await run(status)).ok).toBe(true);
      expect((await run(status)).ok).toBe(true);
      expect((await run(["pause"])).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await run(status)).ok).toBe(true);
      expect(sent.some(([id, text]) => id === "term-0" && text.includes("'pause'"))).toBe(true);
      expect(sent.at(-1)).toEqual(["term-1", expect.stringMatching(/^: og-status-[a-f0-9]{16}$/)]);
      expect(diags.at(-1)).toMatchObject({ command: "status session", mode: "send", spawns: transport === "host" ? 0 : 2 });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(closed).toEqual([]);
      const other = [...PANEL_STATUS_ARGS, "--repo-root", "/other"];
      expect((await run(other)).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(89_999);
      expect(closed).toEqual(["term-1"]);
      await vi.advanceTimersByTimeAsync(1);
      expect(closed).toEqual(["term-1", "term-2"]);
      expect((await run(other)).ok).toBe(true);
      expired = true;
      expect((await run(other)).ok).toBe(true);
      expect(closed).toContain("term-3");
      expect(diags.at(-1)?.command).toBe("status --all");
      await clearSyncTerminals();
      expired = false;
      await run(status);
      await run(status);
      await clearSyncTerminals({ deactivate: true });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(closed).toHaveLength(terminals.size);
      expect(new Set(closed)).toEqual(new Set(terminals.keys()));
    } finally {
      vi.useRealTimers();
      activateSyncTerminals();
      await clearSyncTerminals();
    }
  });

  it("reuses sync terminal, recreates only on confirmed send non-delivery, preserves handle across cache clear, times discovery failures, and runs policyTest async", async () => {
    clearOrcaEnvCaches();
    clearSyncTerminals({ close: false });
    const calls: string[][] = [];
    const diags: RemoteExecDiag[] = [];
    let termSeq = 0, cursor = 0, cmdNum = 0, activeCalls = 0, maxConcurrent = 0;
    let failNextSend: string | null = null;
    let failNextRead = false;

    let lastNonce = "";
    const extractNonceFromArgs = (args: readonly string[]) => {
      const cIdx = args.indexOf("--command");
      const tIdx = args.indexOf("--text");
      const raw = cIdx >= 0 ? (args[cIdx + 1] ?? "") : tIdx >= 0 ? (args[tIdx + 1] ?? "") : "";
      const m = /-END:([0-9a-f]+)/.exec(raw);
      if (m?.[1]) lastNonce = m[1];
    };
    const makeOkPayload = (n: number, nonce = "") => {
      const sfx = nonce ? `:${nonce}` : "";
      const json = JSON.stringify({ schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { n, reviewers: [], oracles: [] } });
      return [`@@OG-BEGIN-B64${sfx}`, Buffer.from(json, "utf8").toString("base64"), `@@OG-END${sfx} 0`];
    };
    const fakeRunJson = async (_bin: string, args: readonly string[]) => {
      calls.push([...args]);
      if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/remote/owlgate" }] } };
      if (args[0] === "terminal" && args[1] === "create") {
        extractNonceFromArgs(args);
        activeCalls += 1; maxConcurrent = Math.max(maxConcurrent, activeCalls);
        await new Promise((r) => setTimeout(r, 15));
        activeCalls -= 1; termSeq += 1; cursor = 0; cmdNum += 1;
        return { ok: true, result: { terminal: { handle: `term-${termSeq}` } } };
      }
      if (args[0] === "terminal" && args[1] === "send") {
        if (failNextSend) { const out = failNextSend; failNextSend = null; throw Object.assign(new Error("Command failed"), { code: 1, stdout: out }); }
        extractNonceFromArgs(args);
        cmdNum += 1;
        return { ok: true };
      }
      if (args[0] === "terminal" && args[1] === "read") {
        if (failNextRead) { failNextRead = false; throw new Error("read timed out"); }
        cursor += 3;
        return { ok: true, result: { terminal: { tail: makeOkPayload(cmdNum, lastNonce), nextCursor: String(cursor), latestCursor: String(cursor) } } };
      }
      return { ok: true };
    };

    const dir = mkdtempSync(join(tmpdir(), "owlgate-a1-policy-"));
    try {
      const [r1, r2] = await Promise.all([
        runCliOnPairedEnv("GcpReuse", ["status"], { runJson: fakeRunJson, onExecDiag: (d) => diags.push(d) }),
        runCliOnPairedEnv("GcpReuse", ["status"], { runJson: fakeRunJson, onExecDiag: (d) => diags.push(d) }),
      ]);
      expect(r1.ok && r2.ok).toBe(true);
      expect([r1.output?.data?.["n"], r2.output?.data?.["n"]]).toEqual([1, 2]);
      expect(maxConcurrent).toBe(1);
      expect(calls.filter((a) => a[1] === "create")).toHaveLength(1);
      expect(calls.filter((a) => a[1] === "send")).toHaveLength(1);
      expect(calls.filter((a) => a[1] === "close")).toHaveLength(0);
      expect(calls.find((a) => a[1] === "read")).toEqual(expect.arrayContaining(["--cursor", "0"]));
      expect([diags[0]?.mode, diags[1]?.mode, diags[1]?.spawns]).toEqual(["create", "send", 2]);

      clearOrcaEnvCaches();
      const rKeep = await runCliOnPairedEnv("GcpReuse", ["status"], { runJson: fakeRunJson });
      expect(rKeep.ok).toBe(true);
      expect(calls.filter((a) => a[1] === "create")).toHaveLength(1);

      failNextSend = JSON.stringify({ ok: false, error: { code: "terminal_handle_stale", message: "terminal_handle_stale", data: { effectsApplied: false } } });
      const r3 = await runCliOnPairedEnv("GcpReuse", ["status"], { runJson: fakeRunJson, onExecDiag: (d) => diags.push(d) });
      expect(r3.ok).toBe(true);
      expect(calls.filter((a) => a[1] === "create")).toHaveLength(2);
      expect(diags[2]?.mode).toBe("recreate");

      failNextSend = JSON.stringify({ ok: false, error: { code: "terminal_handle_stale", message: "terminal_handle_stale", data: { deliveryOutcome: "unknown", retrySafe: false } } });
      const rAmbiguous = await runCliOnPairedEnv("GcpReuse", ["config", "set"], { runJson: fakeRunJson });
      expect(rAmbiguous.ok).toBe(false);
      expect(calls.filter((a) => a[1] === "create")).toHaveLength(2);
      expect(calls.some((a) => a[1] === "close" && a.includes("--tab"))).toBe(false);

      await runCliOnPairedEnv("GcpReuse", ["status"], { runJson: fakeRunJson });
      failNextSend = JSON.stringify({ ok: false, error: { code: "terminal_handle_stale", message: "Re-issue with --retry-request id", data: { orchestrationRequestId: "00000000-0000-4000-8000-000000000001" } } });
      const rRetryId = await runCliOnPairedEnv("GcpReuse", ["config", "set"], { runJson: fakeRunJson });
      expect(rRetryId.ok).toBe(false);
      expect(calls.filter((a) => a[1] === "create")).toHaveLength(3);

      await runCliOnPairedEnv("GcpReuse", ["status"], { runJson: fakeRunJson });
      failNextRead = true;
      const rWrite = await runCliOnPairedEnv("GcpReuse", ["config", "set"], { runJson: fakeRunJson });
      expect(rWrite.ok).toBe(false);
      expect(calls.filter((a) => a[1] === "create")).toHaveLength(4);
      expect(calls.some((a) => a[1] === "close" && a.includes("--tab"))).toBe(false);

      const queueDiags: RemoteExecDiag[] = [];
      let qCursor = 0;
      let qNonce = "";
      const slowQueueRun: typeof fakeRunJson = async (_bin, args) => {
        if (args[1] === "list") return { ok: true, result: { worktrees: [{ id: "repo::/w", path: "/w" }] } };
        if (args[1] === "create" || args[1] === "send") {
          const cIdx = args.indexOf("--command");
          const tIdx = args.indexOf("--text");
          const raw = cIdx >= 0 ? (args[cIdx + 1] ?? "") : tIdx >= 0 ? (args[tIdx + 1] ?? "") : "";
          const m = /-END:([0-9a-f]+)/.exec(raw);
          if (m?.[1]) qNonce = m[1];
          if (args[1] === "create") {
            await new Promise((r) => setTimeout(r, 40));
            return { ok: true, result: { terminal: { handle: "t-q" } } };
          }
          return { ok: true };
        }
        if (args[1] === "read") { qCursor += 3; return { ok: true, result: { terminal: { tail: makeOkPayload(qCursor, qNonce), nextCursor: String(qCursor), latestCursor: String(qCursor) } } }; }
        return { ok: true };
      };
      await Promise.all([
        runCliOnPairedEnv("QueueWaitEnv", ["status"], { runJson: slowQueueRun, onExecDiag: (d) => queueDiags.push(d) }),
        runCliOnPairedEnv("QueueWaitEnv", ["version"], { runJson: slowQueueRun, onExecDiag: (d) => queueDiags.push(d) }),
      ]);
      expect(queueDiags[1]?.totalMs).toBeGreaterThanOrEqual(30);
      await clearSyncTerminals({ close: true });

      let failDiag: RemoteExecDiag | undefined;
      await runCliOnPairedEnv("MissingEnv", ["status"], {
        runJson: async () => { await new Promise((r) => setTimeout(r, 25)); throw new Error("timeout"); },
        onExecDiag: (d) => { failDiag = d; },
      });
      expect(failDiag?.totalMs).toBeGreaterThanOrEqual(15);
      expect(buildPairedEnvCommand(["status"], false)).toContain('case "$PATH" in "$HOME/.local/bin:"*');

      runGit(dir, ["init", "-b", "main"]);
      runGit(dir, ["config", "user.name", "OwlGate Test"]);
      runGit(dir, ["config", "user.email", "test@owlgate.local"]);
      writeFileSync(join(dir, "app.ts"), "export const x = 1;\n", "utf8");
      runGit(dir, ["add", "."]);
      runGit(dir, ["commit", "-m", "init"]);
      const testRes = await runV1PolicyTest(dir, {
        availableModels: [{ id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        listWorktreeAgents: async () => [{ agent: "claude", state: "working" }],
      });
      expect(testRes.ok).toBe(true);
      expect(testRes.agent).toBe("codex");
    } finally {
      clearOrcaEnvCaches();
      clearSyncTerminals({ close: false });
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("dedupes concurrent v1.snapshot, serves cachedOnly, retains old data with exponential backoff, bypasses cooldown on force, and caches policyTest models", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-a2-worker-"));
    try {
      runGit(dir, ["init", "-b", "main"]);
      runGit(dir, ["config", "user.name", "OwlGate Test"]);
      runGit(dir, ["config", "user.email", "test@owlgate.local"]);
      writeFileSync(join(dir, "app.ts"), "export const x = 1;\n", "utf8");
      runGit(dir, ["add", "."]);
      runGit(dir, ["commit", "-m", "init"]);
      const dbPath = join(dir, "owlgate.v1.sqlite");

      let nowMs = Date.parse("2026-12-08T10:00:00.000Z");
      let statusCalls = 0;
      let shouldFail = false;
      let releaseStatus: (() => void) | null = null;
      const discoverForceFlags: boolean[] = [];

      const fake = createFakeOrca({ workspaces: [{ id: `ws::${dir}`, path: dir }], activeWorkspaceId: `ws::${dir}` });
      const origCall = fake.api.host.call;
      fake.api.host.call = async (method, params) =>
        method === "agents.list" ? { agents: [{ agent: "claude", state: "working" }] } : origCall(method, params);

      createPluginWorker({
        v1DbPath: dbPath,
        now: () => nowMs,
        discoverHosts: async (opts) => {
          discoverForceFlags.push(Boolean(opts?.force));
          return { hosts: [{ hostId: "local", label: "本地", kind: "local" }, { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" }] };
        },
        listModels: async () => ({ models: [{ id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", efforts: ["high"] }] }),
        remoteOps: {
          listRepos: async () => [{ path: "/remote/owlgate", name: "owlgate" }],
          runRemote: async (_env, args) => {
            if (args[0] === "version") {
              if (shouldFail) return { ok: false, output: null, error: "remote timeout" };
              return { ok: true, output: { schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.1.3" } } };
            }
            if (args[0] !== "status") return { ok: false, output: null, error: "remote timeout" };
            statusCalls += 1;
            if (releaseStatus === null && statusCalls === 1) await new Promise<void>((r) => { releaseStatus = r; });
            if (shouldFail) return { ok: false, output: null, error: "remote timeout" };
            return {
              ok: true,
              output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { cliVersion: "1.11.0", pipelines: [{ worktreePath: "/remote/owlgate", repo: "owlgate", branch: "feat/keep", updatedAt: "2026-12-08T09:59:00Z", state: "pass", totals: { durationMs: null, tokens: null, findings: 0, resolved: 0, open: 0 }, steps: [{ key: "rem-1#1", caseId: "rem-1", role: "reviewer", kind: "review", label: "审查 R1", round: 1, agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai", startedAt: "2026-12-08T09:58:00Z", endedAt: "2026-12-08T09:59:00Z", durationMs: 60000, tokens: null, verdict: "pass", conclusion: "PASS", summary: null, trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: null }, raised: [], resolved: [], sessionId: null, terminalHandle: null, sessionAlive: false }], findings: [] }] } },
            };
          },
        },
      })(fake.api);
      await Promise.resolve();

      expect(await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", cachedOnly: true })).toBeNull();

      const p1 = fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate" });
      const p2 = fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate" });
      await new Promise((r) => setTimeout(r, 10));
      releaseStatus!();
      const [s1, s2] = (await Promise.all([p1, p2])) as Array<{ pipelines: readonly { steps: readonly { caseId: string }[] }[] }>;
      expect(statusCalls).toBe(1);
      expect(s1?.pipelines[0]?.steps[0]?.caseId).toBe("rem-1");
      expect(s2?.pipelines[0]?.steps[0]?.caseId).toBe("rem-1");

      const cached = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", cachedOnly: true })) as { pipelines: readonly { steps: readonly { caseId: string }[] }[] };
      expect(cached.pipelines[0]?.steps[0]?.caseId).toBe("rem-1");
      expect(statusCalls).toBe(1);

      shouldFail = true;
      const failed1 = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate" })) as { pipelines: readonly { steps: readonly { caseId: string }[] }[]; dataStale?: boolean; hostError?: string | null };
      expect(statusCalls).toBe(2);
      expect(failed1.dataStale).toBe(true);
      expect(failed1.hostError).toContain("remote timeout");
      expect(failed1.pipelines[0]?.steps[0]?.caseId).toBe("rem-1");

      nowMs += 5_000;
      await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate" });
      expect(statusCalls).toBe(2);

      nowMs += 6_000;
      shouldFail = false;
      const selfHealed = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate" })) as { dataStale?: boolean };
      expect(statusCalls).toBe(3);
      expect(selfHealed.dataStale).toBe(false);

      shouldFail = true;
      await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate" });
      expect(statusCalls).toBe(4);

      nowMs += 5_000;
      await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate" });
      expect(statusCalls).toBe(4);

      await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate", force: true });
      expect(statusCalls).toBe(5);
      expect(discoverForceFlags.every((f) => f === false)).toBe(true);

      nowMs += 15_000;
      await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate" });
      expect(statusCalls).toBe(5);

      nowMs += 6_000;
      shouldFail = false;
      const recovered = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate" })) as { dataStale?: boolean };
      expect(statusCalls).toBe(6);
      expect(recovered.dataStale).toBe(false);

      await fake.handlers.get("v1.models.list")!({ hostId: "local" });
      const testRes = (await fake.handlers.get("v1.policyTest")!({ hostId: "local", repoRoot: dir })) as { ok: boolean; agent?: string };
      expect(testRes.ok).toBe(true);
      expect(testRes.agent).toBe("codex");

      shouldFail = true;
      const neverOk1 = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:WinNas" })) as { lastSuccessAt?: string | null };
      expect(neverOk1.lastSuccessAt).toBeNull();
      nowMs += 5_000;
      const neverOkCooldown = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:WinNas" })) as { lastSuccessAt?: string | null };
      expect(neverOkCooldown.lastSuccessAt).toBeNull();

      expect([computeMedianMs([]), computeMedianMs([300, 100, 200]), computeMedianMs([100, 200, 300, 400])]).toEqual([null, 200, 250]);
      const tracker = new HostTimingTracker(20);
      for (let i = 1; i <= 25; i += 1) tracker.record("env:Gcp", { durationMs: i * 100, spawns: 2, ok: true, atMs: 1_000 + i });
      const snap20 = tracker.snapshot("env:Gcp", { platform: "linux", transport: "orca_subprocess" });
      expect([snap20.lastRoundTripMs, snap20.medianRoundTripMs, snap20.lastOkAt, snap20.spawnsPerCall, snap20.lastError]).toEqual([2_500, 1_550, 1_025, 2, null]);
      tracker.record("env:Gcp", { durationMs: 9_999, spawns: 1, ok: false, atMs: 2_000, error: "timeout" });
      const afterFail = tracker.snapshot("env:Gcp", { platform: "linux", transport: "orca_subprocess" });
      expect([afterFail.lastRoundTripMs, afterFail.medianRoundTripMs, afterFail.lastOkAt, afterFail.lastError]).toEqual([2_500, 1_550, 1_025, "timeout"]);

      shouldFail = true;
      await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate", force: true });
      shouldFail = false;
      const pingRes = (await fake.handlers.get("v1.ping")!({ hostId: "env:Gcp" })) as { ok: boolean; connectionStats?: { lastOkAt: number | null; transport?: string } };
      expect([pingRes.ok, pingRes.connectionStats?.lastOkAt !== null, pingRes.connectionStats?.transport]).toEqual([true, true, "orca_subprocess"]);
      const beforePingSnapCalls = statusCalls;
      await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/remote/owlgate" });
      expect(statusCalls).toBe(beforePingSnapCalls + 1);
      let releasePing: (() => void) | null = null;
      const raceFake = createFakeOrca({ workspaces: [] });
      let snapRev = 1;
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({ hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", platform: "linux" }] }),
        remoteOps: {
          listRepos: async () => [{ path: "/r", name: "r" }],
          runRemote: async (_e, a) => {
            if (a[0] === "version") { await new Promise<void>((r) => { releasePing = r; }); return { ok: true, output: { schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.1.3" } } }; }
            if (a[0] !== "status") return { ok: false, output: null, error: "skip" };
            const cid = `rev-${snapRev++}`;
            return { ok: true, output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { cliVersion: "1.11.0", pipelines: [{ worktreePath: "/r", repo: "r", branch: "b", updatedAt: "2026-12-08T00:00:00Z", state: "pass", totals: { durationMs: null, tokens: null, findings: 0, resolved: 0, open: 0 }, steps: [{ key: `${cid}#1`, caseId: cid, role: "reviewer", kind: "review", label: "审查 R1", round: 1, agent: "codex", model: "m", effort: null, family: null, startedAt: "2026-12-08T00:00:00Z", endedAt: "2026-12-08T00:00:00Z", durationMs: null, tokens: null, verdict: "pass", conclusion: "PASS", summary: null, trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: null }, raised: [], resolved: [], sessionId: null, terminalHandle: null, sessionAlive: false }], findings: [] }] } } };
          },
        },
      })(raceFake.api);
      await raceFake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/r" });
      const pingP = raceFake.handlers.get("v1.ping")!({ hostId: "env:Gcp" });
      await new Promise((r) => setImmediate(r));
      await raceFake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/r", force: true });
      releasePing!();
      await pingP;
      const afterRace = (await raceFake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", cachedOnly: true })) as { pipelines: readonly { steps: readonly { caseId: string }[] }[] };
      expect(afterRace.pipelines[0]?.steps[0]?.caseId).toBe("rev-2");

      const prevXdg = process.env["XDG_CONFIG_HOME"];
      const prevGlobalPolicyEnv = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      const xdgDir = mkdtempSync(join(tmpdir(), "owlgate-c1-xdg-"));
      try {
        process.env["XDG_CONFIG_HOME"] = xdgDir;
        process.env["OWLGATE_GLOBAL_POLICY_PATH"] = join(xdgDir, "owlgate", "policy.yaml");
        const c1Fake = createFakeOrca({ workspaces: [{ id: `ws::${dir}`, path: dir }], activeWorkspaceId: `ws::${dir}` });
        const remoteCmds: string[][] = [];
        let remoteConflict = false;
        createPluginWorker({
          v1DbPath: dbPath,
          discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "本地", kind: "local" }, { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" }] }),
          remoteOps: {
            listRepos: async () => [{ path: "/r", name: "r" }],
            runRemote: async (_e, args) => {
              remoteCmds.push([...args]);
              if (args[0] === "config" && args[1] === "set" && remoteConflict) {
                return { ok: false, output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: "hash mismatch" } }, error: "POLICY_CONFLICT" };
              }
              if (args[0] === "config" && args[1] === "show") {
                return { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { scope: "global", path: "/home/u/.config/owlgate/policy.yaml", exists: true, hash: "h-g2", hashes: { global: "h-g2", repo: null }, layer: { cross_family: { reviewer: "require_cross" } } } } };
              }
              return { ok: true, output: { schema_version: 1, ok: true, command: args[0] ?? "status", protocol_version: 1, data: { cliVersion: "1.11.0", pipelines: [] } } };
            },
          },
        })(c1Fake.api);

        const gSave = (await c1Fake.handlers.get("v1.config.save")!({ hostId: "local", scope: "global", expectHash: "absent", patch: { cross_family: { reviewer: "require_cross", oracle: "any" } } })) as { ok: boolean; policy?: { hashes?: { global: string | null }; crossFamily?: { reviewer: string; oracle: string } } };
        expect(gSave.ok).toBe(true);
        expect(gSave.policy?.crossFamily).toEqual({ reviewer: "require_cross", oracle: "any" });
        const gHash = gSave.policy?.hashes?.global ?? "";
        expect(gHash.length).toBeGreaterThan(10);

        const staleSave = (await c1Fake.handlers.get("v1.config.save")!({ hostId: "local", scope: "global", expectHash: "wrong-hash", patch: { cross_family: { reviewer: "any" } } })) as { ok: boolean; conflict?: boolean };
        expect([staleSave.ok, staleSave.conflict]).toEqual([false, true]);

        const rSave = (await c1Fake.handlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: dir, expectHash: "absent", patch: { review: { max_rounds: 5 } } })) as { ok: boolean; policy?: { fieldSources?: Record<string, string>; review: { max_rounds: number } } };
        expect(rSave.ok).toBe(true);
        expect(rSave.policy?.review.max_rounds).toBe(5);
        expect([rSave.policy?.fieldSources?.["review.max_rounds"], rSave.policy?.fieldSources?.["cross_family.reviewer"]]).toEqual(["repo", "global"]);

        const promoted = (await c1Fake.handlers.get("v1.config.promote")!({ hostId: "local", repoRoot: dir, keys: ["review.max_rounds"] })) as { ok: boolean; policy?: { fieldSources?: Record<string, string>; review: { max_rounds: number } } };
        expect(promoted.ok).toBe(true);
        expect([promoted.policy?.fieldSources?.["review.max_rounds"], promoted.policy?.review.max_rounds]).toEqual(["global", 5]);

        await c1Fake.handlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: dir, patch: { review: { max_rounds: 8 } } });
        const unsetRes = (await c1Fake.handlers.get("v1.config.unset")!({ hostId: "local", scope: "repo", repoRoot: dir, keys: ["review.max_rounds"] })) as { ok: boolean; policy?: { fieldSources?: Record<string, string>; review: { max_rounds: number } } };
        expect(unsetRes.ok).toBe(true);
        expect([unsetRes.policy?.fieldSources?.["review.max_rounds"], unsetRes.policy?.review.max_rounds]).toEqual(["global", 5]);

        remoteConflict = true;
        const remConf = (await c1Fake.handlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "old", patch: { cross_family: { reviewer: "any" } } })) as { ok: boolean; conflict?: boolean; policy?: { crossFamily?: { reviewer: string } } };
        expect([remConf.ok, remConf.conflict, remConf.policy?.crossFamily?.reviewer]).toEqual([false, true, "require_cross"]);
        expect(remoteCmds.some((c) => c[0] === "config" && c[1] === "set" && c.includes("--scope") && c.includes("--expect-hash"))).toBe(true);

        const prevGlobalEnv = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
        const customGlobalPath = join(xdgDir, "hermetic-global.yaml");
        const cleanRepo = mkdtempSync(join(tmpdir(), "owlgate-c1-git-"));
        try {
          process.env["OWLGATE_GLOBAL_POLICY_PATH"] = customGlobalPath;
          execFileSync("git", ["init"], { cwd: cleanRepo, stdio: "ignore" });
          const noopUnsetAbsent = (await c1Fake.handlers.get("v1.config.unset")!({ hostId: "local", scope: "repo", repoRoot: cleanRepo, keys: ["cross_family.reviewer"] })) as { ok: boolean };
          expect(noopUnsetAbsent.ok).toBe(true);
          expect(existsSync(join(cleanRepo, ".owlgate", "policy.yaml"))).toBe(false);
          const badPatch = (await c1Fake.handlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: cleanRepo, patch: { review: { max_rounds: 0 } } })) as { ok: boolean; error?: string };
          expect(badPatch.ok).toBe(false);
          expect(existsSync(join(cleanRepo, ".owlgate", "policy.yaml"))).toBe(false);
          await c1Fake.handlers.get("v1.config.save")!({ hostId: "local", scope: "global", patch: { cross_family: { reviewer: "require_cross" } } });
          expect(existsSync(customGlobalPath)).toBe(true);
          await c1Fake.handlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: cleanRepo, patch: { cross_family: { reviewer: "any" } } });
          await c1Fake.handlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: cleanRepo, patch: { review: { max_rounds: 7 } } });
          expect(existsSync(join(cleanRepo, ".owlgate", "policy.yaml.bak"))).toBe(true);
          const gitPorcelain = execFileSync("git", ["status", "--porcelain"], { cwd: cleanRepo, encoding: "utf8" });
          expect(gitPorcelain).not.toContain("policy.yaml.bak");
          rmSync(join(cleanRepo, ".owlgate", "policy.yaml.bak"), { force: true });
          const noopUnsetKey = (await c1Fake.handlers.get("v1.config.unset")!({ hostId: "local", scope: "repo", repoRoot: cleanRepo, keys: ["roles.oracle"] })) as { ok: boolean };
          expect(noopUnsetKey.ok).toBe(true);
          expect(existsSync(join(cleanRepo, ".owlgate", "policy.yaml.bak"))).toBe(false);
        } finally {
          if (prevGlobalEnv === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"]; else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobalEnv;
          rmSync(cleanRepo, { recursive: true, force: true });
        }
      } finally {
        if (prevXdg === undefined) delete process.env["XDG_CONFIG_HOME"]; else process.env["XDG_CONFIG_HOME"] = prevXdg;
        if (prevGlobalPolicyEnv === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"]; else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobalPolicyEnv;
        rmSync(xdgDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses Host API in-process transport as primary paired transport with zero spawns, nonce truncation guard, Windows support, deactivate cleanup, CLI fallback + 2000ms Happy Eyeballs, and smart caches", async () => {
    expect(withHappyEyeballsEnv({})["NODE_OPTIONS"]).toBe(HAPPY_EYEBALLS_TIMEOUT_FLAG);
    expect(withHappyEyeballsEnv({ NODE_OPTIONS: "--max-old-space-size=4096" })["NODE_OPTIONS"]).toBe(
      `--max-old-space-size=4096 ${HAPPY_EYEBALLS_TIMEOUT_FLAG}`,
    );
    const alreadySet = { NODE_OPTIONS: `--trace-warnings ${HAPPY_EYEBALLS_TIMEOUT_FLAG}` };
    expect(withHappyEyeballsEnv(alreadySet)).toBe(alreadySet);

    const mixedGlobal = mergeScopedPolicyOverlays(
      { cross_family: { reviewer: "require_cross", oracle: "any" } },
      {},
      { globalPath: "/g.yaml", repoPath: null, globalExists: true, repoExists: false, hashes: { global: "h", repo: null } },
    );
    expect(mixedGlobal.crossFamily).toEqual({ reviewer: "require_cross", oracle: "any" });

    if (process.platform !== "win32") {
      const f6Dir = mkdtempSync(join(tmpdir(), "owlgate-f6-orca-"));
      try {
        const fakeNode = join(f6Dir, "node");
        const fakeCli = join(f6Dir, "index.js");
        const fakeLauncher = join(f6Dir, "orca");
        writeFileSync(fakeNode, "", "utf8");
        writeFileSync(fakeCli, "", "utf8");
        writeFileSync(
          fakeLauncher,
          `#!/usr/bin/env sh\nset -eu\nexport ORCA_USER_DATA_PATH='/tmp/orca-data'\nunset BUN_OPTIONS NODE_OPTIONS\nexec '${fakeNode}' '${fakeCli}' "$@"\n`,
          "utf8",
        );
        const spec = resolveOrcaExecSpec(fakeLauncher, ["host", "list", "--json"], { NODE_OPTIONS: "--no-worker-snapshot", BUN_OPTIONS: "--smol" });
        expect(spec.file).toBe(fakeNode);
        expect(spec.args).toEqual([HAPPY_EYEBALLS_TIMEOUT_FLAG, fakeCli, "host", "list", "--json"]);
        expect(spec.env["ORCA_USER_DATA_PATH"]).toBe("/tmp/orca-data");
        expect(spec.env["NODE_OPTIONS"]).toBeUndefined();
        expect(spec.env["BUN_OPTIONS"]).toBeUndefined();
      } finally {
        rmSync(f6Dir, { recursive: true, force: true });
      }
    }

    const okPayloadB64 = Buffer.from(JSON.stringify({ schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.2.0" } }), "utf8").toString("base64");
    const staleOtherNonce = ["@@OG-BEGIN-B64:aaaa1111", okPayloadB64, "@@OG-END:aaaa1111 0"];
    const wrongNonceRes = extractMarkedCliJson(staleOtherNonce, { nonce: "bbbb2222" });
    expect(wrongNonceRes.ok).toBe(false);
    const truncMissingBegin = extractMarkedCliJson([okPayloadB64, "@@OG-END:deadbeef 0"], { nonce: "deadbeef", truncated: true });
    expect(truncMissingBegin.ok).toBe(false);
    if (!truncMissingBegin.ok) {
      expect(truncMissingBegin.truncated).toBe(true);
      expect(truncMissingBegin.error).toContain("2000");
    }

    clearOrcaEnvCaches();
    await clearSyncTerminals({ close: false });
    activateSyncTerminals();

    const closedHostTerminals: string[] = [];
    const createdHostTerminals: string[] = [];
    const sentHostCommands: string[] = [];
    let termSeq = 0;
    const termLines = new Map<string, string[]>();
    const makeB64Lines = (nonce: string, obj: unknown) => {
      const b64 = Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
      return [`@@OG-BEGIN-B64:${nonce}`, b64, `@@OG-END:${nonce} 0`];
    };
    const appendCommandOutput = (tid: string, cmd: string) => {
      const decoded = cmd.includes("-EncodedCommand ")
        ? Buffer.from(cmd.split("-EncodedCommand ")[1]!.trim(), "base64").toString("utf16le")
        : cmd;
      const m = /-BEGIN-(?:GZ)?B64:([0-9a-f]+)/.exec(decoded);
      const nonce = m?.[1] ?? "";
      const existing = termLines.get(tid) ?? [];
      const nextLines =
        cmd.includes("agent") && cmd.includes("models")
          ? makeB64Lines(nonce, {
              ok: true,
              agents: ["codex"],
              modelsByAgent: { codex: { ok: true, result: { models: [{ id: "gpt-6.2-astra", label: "GPT-6.2" }] } } },
            })
          : makeB64Lines(nonce, {
              schema_version: 1,
              ok: true,
              command: "status",
              protocol_version: 1,
              data: {
                cliVersion: "1.2.0",
                presence: "online",
                paused: false,
                reviewers: [],
                oracles: [],
                policy: {
                  ok: true,
                  source: "default",
                  path: "policy/default.yaml",
                  policy: {
                    version: 1,
                    review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400000, timeout_minutes: 30 },
                    roles: { oracle: [], reviewer: [] },
                    rules: [{ default: null, then: { action: "review" } }],
                  },
                },
              },
            });
      termLines.set(tid, [...existing, ...nextLines]);
    };

    const hostApi: HostApiBridge = {
      has: () => true,
      call: async (method, params) => {
        if (method === "workspace.list") {
          return {
            workspaces: [
              { id: "ws-gcp-1", name: "owlgate", project: "owlgate", path: "/home/dev/owlgate", branch: "main", hostId: "runtime:rt-gcp-uuid" },
            ],
            truncated: false,
          };
        }
        if (method === "terminal.create") {
          const tid = `hterm-${++termSeq}`;
          createdHostTerminals.push(tid);
          termLines.set(tid, []);
          const cmd = String(params?.["command"] ?? "");
          if (cmd) appendCommandOutput(tid, cmd);
          return { terminalId: tid };
        }
        if (method === "terminal.sendText") {
          const tid = String(params?.["terminalId"] ?? "");
          const cmd = String(params?.["text"] ?? "");
          sentHostCommands.push(cmd);
          appendCommandOutput(tid, cmd);
          return { accepted: true };
        }
        if (method === "terminal.read") {
          const tid = String(params?.["terminalId"] ?? "");
          return { lines: termLines.get(tid) ?? [], truncated: false };
        }
        if (method === "terminal.close") {
          closedHostTerminals.push(String(params?.["terminalId"] ?? ""));
          return { closed: true };
        }
        return null;
      },
    };

    const dir = mkdtempSync(join(tmpdir(), "owlgate-pkg-e-"));
    try {
      const dbPath = join(dir, "owlgate.v1.sqlite");
      const handlers = new Map<string, (req?: unknown) => unknown>();
      const api: OrcaWorkerApi = {
        log: () => {},
        host: hostApi,
        panels: { handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => unknown); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      };
      const execDiags: RemoteExecDiag[] = [];
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local", platform: "darwin" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", envId: "env-gcp-id", runtimeId: "rt-gcp-uuid", platform: "linux" },
          ],
        }),
        remoteOps: { onExecDiag: (d) => execDiags.push(d) },
      })(api);

      const snap = (await handlers.get("v1.snapshot")!({ hostId: "env:Gcp" })) as {
        cliVersion: string | null;
        repos: readonly { path: string }[];
        connectionStats?: { transport?: string; spawnsPerCall?: number | null };
      };
      expect(snap.cliVersion).toBe("1.2.0");
      expect(snap.repos[0]?.path).toBe("/home/dev/owlgate");
      expect(snap.connectionStats?.transport).toBe("host_api");
      expect(snap.connectionStats?.spawnsPerCall).toBe(0);
      expect(createdHostTerminals).toEqual(["hterm-1"]);
      expect(sentHostCommands).toHaveLength(1);
      expect(closedHostTerminals).toEqual([]);
      expect(execDiags[0]?.transport).toBe("host_api");
      expect(execDiags[0]?.mode).toBe("create");
      expect(execDiags[0]?.spawns).toBe(0);

      const modelsRes = (await handlers.get("v1.models.list")!({ hostId: "env:Gcp" })) as { ok: boolean; models: readonly { id: string }[] };
      expect(modelsRes.ok).toBe(true);
      expect(modelsRes.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra"]);
      expect(createdHostTerminals).toEqual(["hterm-1"]);
      expect(sentHostCommands).toHaveLength(2);
      expect(closedHostTerminals).toEqual([]);

      await clearSyncTerminals({ close: true });
      expect(closedHostTerminals).toEqual(["hterm-1"]);
      activateSyncTerminals();

      const fallbackDiags: RemoteExecDiag[] = [];
      const fallbackWarnings: string[] = [];
      const cliCalls: string[][] = [];
      const rejectedHostApi: HostApiBridge = {
        has: () => true,
        call: async (method) => {
          if (method === "workspace.list") {
            return { workspaces: [{ id: "ws-fb", name: "owlgate", path: "/home/dev/owlgate", hostId: "env:FallbackHost" }] };
          }
          throw new Error("not_permitted: terminal:send denied");
        },
      };
      let fbNonce = "";
      const fbRes = await runCliOnPairedEnv("FallbackHost", ["version"], {
        hostApi: rejectedHostApi,
        pollIntervalMs: 1,
        onExecDiag: (d) => fallbackDiags.push(d),
        onDiag: (_lvl, detail) => fallbackWarnings.push(detail),
        runJson: async (_bin, args) => {
          cliCalls.push([...args]);
          if (args[0] === "worktree") return { ok: true, result: { worktrees: [{ id: "wt-fb", path: "/home/dev/owlgate" }] } };
          if (args[0] === "terminal" && (args[1] === "create" || args[1] === "send")) {
            const cIdx = args.indexOf("--command");
            const tIdx = args.indexOf("--text");
            const raw = cIdx >= 0 ? (args[cIdx + 1] ?? "") : tIdx >= 0 ? (args[tIdx + 1] ?? "") : "";
            const m = /-END:([0-9a-f]+)/.exec(raw);
            if (m?.[1]) fbNonce = m[1];
            return args[1] === "create" ? { ok: true, result: { terminal: { handle: "t-fb-1" } } } : { ok: true };
          }
          if (args[0] === "terminal" && args[1] === "read") {
            const sfx = fbNonce ? `:${fbNonce}` : "";
            return { ok: true, result: { terminal: { tail: [`@@OG-BEGIN-B64${sfx}`, okPayloadB64, `@@OG-END${sfx} 0`], nextCursor: 3, latestCursor: 3, oldestCursor: 0 } } };
          }
          return { ok: true };
        },
      });
      expect(fbRes.ok).toBe(true);
      expect(fallbackDiags[0]?.transport).toBe("orca_subprocess");
      expect(fallbackDiags[0]!.spawns).toBeGreaterThan(0);
      expect(fallbackWarnings.some((w) => w.includes("not_permitted"))).toBe(true);
      expect(cliCalls.some((c) => c[0] === "terminal" && c[1] === "create")).toBe(true);

      let mutatingCliSpawns = 0;
      const readDeniedHostApi: HostApiBridge = {
        has: () => true,
        call: async (method) => {
          if (method === "workspace.list") return { workspaces: [{ id: "ws-mut", path: "/home/dev/repo", hostId: "env:MutHost" }] };
          if (method === "terminal.create") return { terminalId: "hterm-mut-1" };
          if (method === "terminal.read") throw new Error("not_permitted: terminal:read denied");
          if (method === "terminal.close") return { closed: true };
          return null;
        },
      };
      const mutReadErr = await runCliOnPairedEnv("MutHost", ["config", "set", "--scope", "global", "--patch", '{"review":{"max_rounds":8}}'], {
        hostApi: readDeniedHostApi,
        pollIntervalMs: 1,
        runJson: async () => { mutatingCliSpawns += 1; return { ok: true }; },
      });
      expect(mutReadErr.ok).toBe(false);
      expect(mutatingCliSpawns).toBe(0);

      const hungCreateHostApi: HostApiBridge = {
        has: () => true,
        call: async (method) => {
          if (method === "workspace.list") return { workspaces: [{ id: "ws-hung", path: "/home/dev/repo", hostId: "env:HungHost" }] };
          if (method === "terminal.create") return new Promise(() => {});
          return null;
        },
      };
      const mutCreateTimeout = await runCliOnPairedEnv("HungHost", ["config", "set", "--scope", "global", "--patch", '{"review":{"max_rounds":8}}'], {
        hostApi: hungCreateHostApi,
        createTimeoutMs: 60,
        pollIntervalMs: 1,
        runJson: async () => { mutatingCliSpawns += 1; return { ok: true }; },
      });
      expect(mutCreateTimeout.ok).toBe(false);
      expect(mutCreateTimeout.error).toContain("timed out");
      expect(mutatingCliSpawns).toBe(0);

      const winHostCommands: string[] = [];
      const winHostApi: HostApiBridge = {
        has: () => true,
        call: async (method, params) => {
          if (method === "workspace.list") {
            return { workspaces: [{ id: "ws-win", name: "owlgate", path: "C:\\Users\\dev\\owlgate", hostId: "env:WinHost" }] };
          }
          if (method === "terminal.create") {
            const cmd = String(params?.["command"] ?? "");
            if (cmd) {
              winHostCommands.push(cmd);
              const enc = /-EncodedCommand\s+([A-Za-z0-9+/=]+)/.exec(cmd)?.[1] ?? "";
              const decodedPs = Buffer.from(enc, "base64").toString("utf16le");
              const nonce = /-BEGIN-(?:GZ)?B64:([0-9a-f]+)/.exec(decodedPs)?.[1] ?? "";
              termLines.set("hterm-win", makeB64Lines(nonce, { schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.2.0" } }));
            }
            return { terminalId: "hterm-win" };
          }
          if (method === "terminal.sendText") {
            const cmd = String(params?.["text"] ?? "");
            winHostCommands.push(cmd);
            const enc = /-EncodedCommand\s+([A-Za-z0-9+/=]+)/.exec(cmd)?.[1] ?? "";
            const decodedPs = Buffer.from(enc, "base64").toString("utf16le");
            const nonce = /-BEGIN-(?:GZ)?B64:([0-9a-f]+)/.exec(decodedPs)?.[1] ?? "";
            termLines.set("hterm-win", makeB64Lines(nonce, { schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.2.0" } }));
            return { accepted: true };
          }
          if (method === "terminal.read") return { lines: termLines.get("hterm-win") ?? [], truncated: false };
          if (method === "terminal.close") return { closed: true };
          return null;
        },
      };
      const winRes = await runCliOnPairedEnv("WinHost", ["version"], { hostApi: winHostApi, pollIntervalMs: 1 });
      expect(winRes.ok).toBe(true);
      expect(winHostCommands[0]).toMatch(/^powershell\.exe -NoProfile -NonInteractive -EncodedCommand /);
      expect(wrapWindowsHostApiCommand("x".repeat(3_000))).toBeNull();

      let releaseRead!: () => void;
      const deactClosed: string[] = [];
      const slowHostApi: HostApiBridge = {
        has: () => true,
        call: async (method) => {
          if (method === "workspace.list") return { workspaces: [{ id: "ws-slow", path: "/home/dev/repo", hostId: "env:SlowHost" }] };
          if (method === "terminal.create") return { terminalId: "hterm-slow" };
          if (method === "terminal.read") {
            await new Promise<void>((r) => { releaseRead = r; });
            return { lines: [], truncated: false };
          }
          if (method === "terminal.close") { deactClosed.push("hterm-slow"); return { closed: true }; }
          return null;
        },
      };
      const slowP = runCliOnPairedEnv("SlowHost", ["version"], { hostApi: slowHostApi, pollIntervalMs: 10 });
      await new Promise((r) => setTimeout(r, 20));
      const clearP = clearSyncTerminals({ deactivate: true });
      releaseRead();
      await Promise.all([clearP, slowP]);
      expect(deactClosed).toContain("hterm-slow");
      activateSyncTerminals();

      const remoteArgsSeen: string[][] = [];
      let modelCalls = 0;
      let clockNow = 1_700_000_000_000;
      const auditFake = createFakeOrca({ workspaces: [] });
      createPluginWorker({
        v1DbPath: dbPath,
        now: () => clockNow,
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "本地", kind: "local" }, { hostId: "env:Flaky", label: "Flaky", kind: "environment", envName: "Flaky" }] }),
        listModels: async () => {
          modelCalls += 1;
          return modelCalls === 1
            ? { models: [], warnings: ["codex: timeout"], error: "codex: timeout" }
            : { models: [{ id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai" }] };
        },
        remoteOps: {
          listRepos: async () => [{ path: "/r", name: "r" }],
          runRemote: async (_e, args) => {
            remoteArgsSeen.push([...args]);
            return { ok: false, output: null, error: "connection timed out" };
          },
        },
      })(auditFake.api);
      await auditFake.handlers.get("v1.snapshot")!({ hostId: "env:Flaky" });
      expect(remoteArgsSeen).toEqual([["status", "--all", "--include-policy", "--compact", "--repo-root", "/r"]]);
      const m1 = (await auditFake.handlers.get("v1.models.list")!({ hostId: "env:Flaky" })) as { models: readonly unknown[] };
      expect(m1.models).toHaveLength(0);
      clockNow += 1_000;
      const m2 = (await auditFake.handlers.get("v1.models.list")!({ hostId: "env:Flaky" })) as { models: readonly unknown[] };
      expect(m2.models).toHaveLength(1);
      expect(modelCalls).toBe(2);
      clockNow += 5_000;
      await auditFake.handlers.get("v1.models.list")!({ hostId: "env:Flaky" });
      expect(modelCalls).toBe(2);
    } finally {
      await clearSyncTerminals({ close: false });
      activateSyncTerminals();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("covers RC-1..RC-5 remote perf fixes: runtimeId matching, workspace.list TTL cache, Host API terminal reuse/recreate/write-safety/truncation/rate-limit/shutdown-budget, macOS .app unwrap, globalPolicy merge, and storage cache hydration", async () => {
    clearOrcaEnvCaches();
    await clearSyncTerminals({ close: false });
    activateSyncTerminals();

    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-perf-remote-"));
    try {
      const envFile = join(tmpDir, "orca-environments.json");
      writeFileSync(
        envFile,
        JSON.stringify({
          version: 1,
          environments: [
            { id: "8926d0c1-8936-4c6c-a633-f0a1b1585b21", name: "Gcp", runtimeId: "f25099b0-c582-48f6-aacc-e1913eadfb33" },
            { id: "7db55700-4496-412e-8458-795a4c7076ab", name: "Mini", runtimeId: "6236f1ad-6e8f-46c5-9df4-1909f164f083" },
          ],
        }),
        "utf8",
      );
      const fileEnvs = readOrcaEnvironmentsFile(envFile);
      expect(fileEnvs).toHaveLength(2);
      const baseHosts = parseOrcaHostListJson(
        JSON.stringify({
          result: {
            hosts: [
              { kind: "local", name: "this machine", id: "local", platform: "darwin" },
              { kind: "environment", name: "Gcp", id: "8926d0c1-8936-4c6c-a633-f0a1b1585b21", platform: "linux" },
            ],
          },
        }),
      );
      const merged = mergeOrcaEnvironmentsIntoHosts(baseHosts, fileEnvs);
      expect(merged.find((h) => h.hostId === "env:Gcp")?.runtimeId).toBe("f25099b0-c582-48f6-aacc-e1913eadfb33");
      expect(merged.find((h) => h.hostId === "env:Gcp")?.platform).toBe("linux");
      expect(merged.find((h) => h.hostId === "env:Mini")?.runtimeId).toBe("6236f1ad-6e8f-46c5-9df4-1909f164f083");
      expect(readOrcaEnvironmentsFile(join(tmpDir, "missing.json"))).toEqual([]);

      let wsListCalls = 0;
      const wsHostApi: HostApiBridge = {
        has: () => true,
        call: async (method) => {
          if (method === "workspace.list") {
            wsListCalls += 1;
            return {
              workspaces: [
                { id: "ws-gcp", name: "selkie", path: "/home/Administrator/orca/workspaces/owlgate/selkie", hostId: "runtime:f25099b0-c582-48f6-aacc-e1913eadfb33" },
              ],
            };
          }
          return null;
        },
      };
      const r1 = await resolvePairedEnvViaHostApi(wsHostApi, "Gcp", "8926d0c1-8936-4c6c-a633-f0a1b1585b21", 5_000, {
        runtimeId: "f25099b0-c582-48f6-aacc-e1913eadfb33",
      });
      expect(r1.ok).toBe(true);
      if (r1.ok) expect(r1.wt.workspaceId).toBe("ws-gcp");
      const warm = { hostApi: wsHostApi, runtimeId: "f25099b0-c582-48f6-aacc-e1913eadfb33" };
      expect(canOverlapPairedStatus("Gcp", warm)).toBe(true);
      expect(canOverlapPairedStatus("Other", { hostApi: wsHostApi, runtimeId: "other" })).toBe(false);
      const r2 = await resolvePairedEnvViaHostApi(wsHostApi, "Gcp", "8926d0c1-8936-4c6c-a633-f0a1b1585b21", 5_000, {
        runtimeId: "f25099b0-c582-48f6-aacc-e1913eadfb33",
      });
      expect(r2.ok).toBe(true);
      expect(wsListCalls).toBe(1);
      invalidatePairedEnvRepos("Gcp");
      await resolvePairedEnvViaHostApi(wsHostApi, "Gcp", "8926d0c1-8936-4c6c-a633-f0a1b1585b21", 5_000, {
        runtimeId: "f25099b0-c582-48f6-aacc-e1913eadfb33",
      });
      expect(wsListCalls).toBe(2);

      const canonicalHandlers = new Map<string, (req?: unknown) => unknown>();
      createPluginWorker({
        v1DbPath: join(tmpDir, "canon.sqlite"),
        discoverHosts: async () => ({ hosts: merged }),
      })({
        log: () => {},
        host: {
          call: async (method) => {
            if (method === "workspace.readContext") return { workspaceId: "ws-gcp", branch: "main", displayName: "selkie", terminals: [] };
            if (method === "workspace.list") {
              return {
                workspaces: [
                  { id: "ws-gcp", path: "/home/Administrator/orca/workspaces/owlgate/selkie", hostId: "runtime:f25099b0-c582-48f6-aacc-e1913eadfb33" },
                ],
              };
            }
            return null;
          },
        },
        panels: { handle: (m, fn) => { canonicalHandlers.set(m, fn as (req?: unknown) => unknown); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });
      const wsHostRes = (await canonicalHandlers.get("v1.workspaceHost")!({})) as { hostId: string; repoRoot: string | null };
      expect(wsHostRes.hostId).toBe("env:Gcp");
      expect(wsHostRes.repoRoot).toBe("/home/Administrator/orca/workspaces/owlgate/selkie");

      const makeOkB64 = (nonce: string, version: string) => {
        const b64 = Buffer.from(
          JSON.stringify({ schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version } }),
          "utf8",
        ).toString("base64");
        return [`@@OG-BEGIN-B64:${nonce}`, b64, `@@OG-END:${nonce} 0`];
      };
      let createCount = 0;
      let sendCount = 0;
      let readCalls = 0;
      let failNextSendAsGone = false;
      let hangNextSend = false;
      let rateLimitNextRead = false;
      let truncateNextRead = false;
      const closedIds: string[] = [];
      const linesByTid = new Map<string, string[]>();
      const reuseHostApi: HostApiBridge = {
        has: () => true,
        call: async (method, params) => {
          if (method === "workspace.list") {
            return { workspaces: [{ id: "ws-reuse", path: "/home/dev/repo", hostId: "runtime:rt-reuse" }] };
          }
          if (method === "terminal.create") {
            const tid = `reuse-t-${++createCount}`;
            linesByTid.set(tid, []);
            return { terminalId: tid };
          }
          if (method === "terminal.sendText") {
            sendCount += 1;
            const tid = String(params?.["terminalId"] ?? "");
            if (failNextSendAsGone) {
              failNextSendAsGone = false;
              throw Object.assign(new Error("terminal_not_found: terminal is closed"), { code: "terminal_not_found" });
            }
            if (hangNextSend) {
              hangNextSend = false;
              return new Promise(() => {});
            }
            const cmd = String(params?.["text"] ?? "");
            const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
            const prev = linesByTid.get(tid) ?? [];
            linesByTid.set(tid, [...prev, ...makeOkB64(nonce, `1.7.${sendCount}`)]);
            return { accepted: true };
          }
          if (method === "terminal.read") {
            readCalls += 1;
            if (rateLimitNextRead) {
              rateLimitNextRead = false;
              throw Object.assign(new Error("rate_limited"), { code: "rate_limited", retryAfterMs: 50 });
            }
            const tid = String(params?.["terminalId"] ?? "");
            const all = linesByTid.get(tid) ?? [];
            if (truncateNextRead) {
              truncateNextRead = false;
              return { lines: all.slice(-1), truncated: true };
            }
            return { lines: all, truncated: false };
          }
          if (method === "terminal.close") {
            closedIds.push(String(params?.["terminalId"] ?? ""));
            return { closed: true };
          }
          return null;
        },
      };
      const diags: RemoteExecDiag[] = [];
      const firstRun = await runCliOnPairedEnv("ReuseHost", ["version"], {
        hostApi: reuseHostApi,
        runtimeId: "rt-reuse",
        pollIntervalMs: 1,
        onExecDiag: (d) => diags.push(d),
      });
      expect(firstRun.ok).toBe(true);
      expect(createCount).toBe(1);
      expect(diags[0]?.mode).toBe("create");

      rateLimitNextRead = true;
      const secondRun = await runCliOnPairedEnv("ReuseHost", ["version"], {
        hostApi: reuseHostApi,
        runtimeId: "rt-reuse",
        pollIntervalMs: 1,
        onExecDiag: (d) => diags.push(d),
      });
      expect(secondRun.ok).toBe(true);
      expect(createCount).toBe(1);
      expect(diags[1]?.mode).toBe("send");
      expect(readCalls).toBeGreaterThanOrEqual(3);

      truncateNextRead = true;
      const truncRun = await runCliOnPairedEnv("ReuseHost", ["version"], {
        hostApi: reuseHostApi,
        runtimeId: "rt-reuse",
        pollIntervalMs: 1,
        onExecDiag: (d) => diags.push(d),
      });
      expect(truncRun.ok).toBe(true);
      expect(createCount).toBe(2);
      expect(closedIds).toContain("reuse-t-1");

      failNextSendAsGone = true;
      const recreateRun = await runCliOnPairedEnv("ReuseHost", ["presence", "resting"], {
        hostApi: reuseHostApi,
        runtimeId: "rt-reuse",
        pollIntervalMs: 1,
        onExecDiag: (d) => diags.push(d),
      });
      expect(recreateRun.ok).toBe(true);
      expect(createCount).toBe(3);
      expect(diags[3]?.mode).toBe("recreate");

      let mutCliSpawns = 0;
      hangNextSend = true;
      const mutTimeout = await runCliOnPairedEnv("ReuseHost", ["config", "set", "--scope", "global", "--patch", '{"review":{"max_rounds":8}}'], {
        hostApi: reuseHostApi,
        runtimeId: "rt-reuse",
        createTimeoutMs: 60,
        pollIntervalMs: 1,
        runJson: async () => { mutCliSpawns += 1; return { ok: true }; },
      });
      expect(mutTimeout.ok).toBe(false);
      expect(mutTimeout.error).toContain("timed out");
      expect(createCount).toBe(3);
      expect(mutCliSpawns).toBe(0);

      const oneShotClosed: string[] = [];
      const oneShotHostApi: HostApiBridge = {
        has: (m) => m !== "terminal.sendText",
        call: async (method, params) => {
          if (method === "workspace.list") return { workspaces: [{ id: "ws-os", path: "/r", hostId: "runtime:rt-os" }] };
          if (method === "terminal.create") {
            const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(String(params?.["command"] ?? ""))?.[1] ?? "";
            linesByTid.set("os-1", makeOkB64(nonce, "1.7.0"));
            return { terminalId: "os-1" };
          }
          if (method === "terminal.read") return { lines: linesByTid.get("os-1") ?? [], truncated: false };
          if (method === "terminal.close") { oneShotClosed.push(String(params?.["terminalId"] ?? "")); return { closed: true }; }
          return null;
        },
      };
      const osRes = await runCliOnPairedEnv("OneShotHost", ["version"], { hostApi: oneShotHostApi, runtimeId: "rt-os", pollIntervalMs: 1 });
      expect(osRes.ok).toBe(true);
      expect(oneShotClosed).toEqual(["os-1"]);

      const hangCloseApi: HostApiBridge = {
        has: () => true,
        call: async (method, params) => {
          if (method === "workspace.list") return { workspaces: [{ id: "ws-hc", path: "/r", hostId: "runtime:rt-hc" }] };
          if (method === "terminal.create") return { terminalId: "hc-1" };
          if (method === "terminal.sendText") {
            const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(String(params?.["text"] ?? ""))?.[1] ?? "";
            linesByTid.set("hc-1", makeOkB64(nonce, "1.7.0"));
            return { accepted: true };
          }
          if (method === "terminal.read") return { lines: linesByTid.get("hc-1") ?? [], truncated: false };
          if (method === "terminal.close") return new Promise(() => {});
          return null;
        },
      };
      await runCliOnPairedEnv("HangCloseHost", ["version"], { hostApi: hangCloseApi, runtimeId: "rt-hc", pollIntervalMs: 1 });
      const tDeact = Date.now();
      await clearSyncTerminals({ deactivate: true, timeoutMs: 150 });
      expect(Date.now() - tDeact).toBeLessThan(1_000);
      activateSyncTerminals();

      const posixCached = buildPairedEnvCommand(["version"], false, { nonce: "a1b2c3d4" });
      expect(posixCached).toContain('[ -z "${_OG_N:-}" ] || [ ! -x "$_OG_N" ]');
      if (process.platform !== "win32") {
        const fakeHome = join(tmpDir, "fake-home");
        const fakeBinDir = join(fakeHome, ".local", "share", "owlgate", "bin");
        mkdirSync(fakeBinDir, { recursive: true });
        writeFileSync(
          join(fakeBinDir, "owlgate.bundle.mjs"),
          'process.stdout.write(JSON.stringify({schema_version:1,ok:true,command:"version",protocol_version:1,data:{version:"1.7.0"}})+"\\n");\n',
          "utf8",
        );
        const shimBin = join(tmpDir, "shim-bin");
        mkdirSync(shimBin, { recursive: true });
        const findLog = join(tmpDir, "find.log");
        writeFileSync(join(shimBin, "find"), `#!/bin/sh\necho hit >> '${findLog}'\nexec /usr/bin/find "$@"\n`, { encoding: "utf8", mode: 0o755 });
        const cmd1 = buildPairedEnvCommand(["version"], false, { nonce: "1111aaaa" });
        const cmd2 = buildPairedEnvCommand(["version"], false, { nonce: "2222bbbb" });
        const shRun = spawnSync("sh", ["-c", `${cmd1}\n${cmd2}`], {
          encoding: "utf8",
          env: { ...process.env, HOME: fakeHome, PATH: `${shimBin}:${process.env["PATH"] ?? ""}` },
        });
        expect(shRun.status).toBe(0);
        const lines = shRun.stdout.split(/\r?\n/);
        const ext1 = extractMarkedCliJson(lines, { nonce: "1111aaaa" });
        const ext2 = extractMarkedCliJson(lines, { nonce: "2222bbbb" });
        expect(ext1.ok).toBe(true);
        expect(ext2.ok).toBe(true);
        const findHits = existsSync(findLog) ? readFileSync(findLog, "utf8").trim().split("\n").filter(Boolean).length : 0;
        expect(findHits).toBeLessThanOrEqual(1);
      }
      const winCached = buildPairedEnvCommand(["version"], true, { nonce: "a1b2c3d4" });
      expect(winCached).toContain("$script:_ogN");
      expect(wrapWindowsHostApiCommand(winCached)).not.toBeNull();

      const globalPolFile = join(tmpDir, "global-policy.yaml");
      writeFileSync(globalPolFile, "cross_family:\n  reviewer: require_cross\n", "utf8");
      const statusOut = handleV1Status(
        parseCliArgs(["status", "--all", "--include-policy", "--json"]),
        { cwd: process.cwd(), v1DbPath: join(tmpDir, "status.sqlite"), env: { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: globalPolFile } },
        "1.7.0",
      );
      expect(statusOut.exitCode).toBe(0);
      const gpData = statusOut.output.data?.["globalPolicy"] as { ok?: boolean; scope?: string; exists?: boolean; layer?: { cross_family?: { reviewer?: string } } } | undefined;
      expect(gpData?.ok).toBe(true);
      expect(gpData?.scope).toBe("global");
      expect(gpData?.exists).toBe(true);
      expect(gpData?.layer?.cross_family?.reviewer).toBe("require_cross");

      const sharedStorage = new Map<string, unknown>();
      const remoteCmdsSeen: string[][] = [];
      const makeWorkerWithStorage = () => {
        const handlers = new Map<string, (req?: unknown) => unknown>();
        createPluginWorker({
          v1DbPath: join(tmpDir, "persist.sqlite"),
          discoverHosts: async () => ({ hosts: merged }),
          listModels: async () => ({
            models: [{ id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
          }),
          remoteOps: {
            listRepos: async () => [{ path: "/home/dev/repo", name: "repo" }],
            runRemote: async (_e, args) => {
              remoteCmdsSeen.push([...args]);
              if (args[0] === "config" && args[1] === "set") {
                return { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { updated: true } } };
              }
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.7.0",
                    presence: "online",
                    paused: false,
                    pipelines: [],
                    policy: { ok: true, source: "global", path: "/home/dev/.config/owlgate/policy.yaml", policy: { version: 1, cross_family: { reviewer: "require_cross", oracle: "prefer_cross" }, review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400000, timeout_minutes: 30 }, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] } },
                    globalPolicy: { ok: true, scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", exists: true, hash: "h-g2", hashes: { global: "h-g2", repo: null }, layer: { cross_family: { reviewer: "require_cross" } } },
                  },
                },
              };
            },
          },
        })({
          log: () => {},
          host: { call: async () => null },
          panels: { handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => unknown); }, post: () => {} },
          hooks: { on: () => {} },
          storage: {
            get: async (k) => sharedStorage.get(k) ?? null,
            set: async (k, v) => { sharedStorage.set(k, v); },
          },
        });
        return handlers;
      };

      const w1 = makeWorkerWithStorage();
      const gcpSnap1 = (await w1.get("v1.snapshot")!({ hostId: "env:Gcp" })) as { globalPolicy?: { crossFamily?: { reviewer: string }; hashes?: { global: string | null } } };
      expect(gcpSnap1.globalPolicy?.crossFamily?.reviewer).toBe("require_cross");
      expect(gcpSnap1.globalPolicy?.hashes?.global).toBe("h-g2");
      await w1.get("v1.models.list")!({ hostId: "env:Gcp" });
      remoteCmdsSeen.length = 0;
      const saveRes = (await w1.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", patch: { cross_family: { reviewer: "require_cross" } } })) as { ok: boolean; policy?: { crossFamily?: { reviewer: string } } };
      expect(saveRes.ok).toBe(true);
      expect(saveRes.policy?.crossFamily?.reviewer).toBe("require_cross");
      expect(remoteCmdsSeen.map((a) => `${a[0]} ${a[1]}`)).toEqual(["config set", "status --all"]);

      const w2 = makeWorkerWithStorage();
      const hydratedSnap = (await w2.get("v1.snapshot")!({ hostId: "env:Gcp", cachedOnly: true })) as { hostId: string; globalPolicy?: { crossFamily?: { reviewer: string } } } | null;
      expect(hydratedSnap?.hostId).toBe("env:Gcp");
      expect(hydratedSnap?.globalPolicy?.crossFamily?.reviewer).toBe("require_cross");
      const hydratedModels = (await w2.get("v1.models.list")!({ hostId: "env:Gcp", cachedOnly: true })) as { cached?: boolean; models: readonly { id: string }[] };
      expect(hydratedModels.cached).toBe(true);
      expect(hydratedModels.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra"]);

      if (process.platform !== "win32") {
        const appContents = join(realpathSync(tmpDir), "Orca.app", "Contents");
        const binScript = join(appContents, "Resources", "bin", "orca");
        const cliJs = join(appContents, "Resources", "app.asar.unpacked", "out", "cli", "index.js");
        const helperBin = join(appContents, "Helpers", "Orca Agents.app", "Contents", "MacOS", "Orca Agents");
        const fallbackBin = join(appContents, "MacOS", "Orca");
        mkdirSync(join(appContents, "Resources", "bin"), { recursive: true });
        mkdirSync(join(appContents, "Resources", "app.asar.unpacked", "out", "cli"), { recursive: true });
        mkdirSync(join(appContents, "Helpers", "Orca Agents.app", "Contents", "MacOS"), { recursive: true });
        mkdirSync(join(appContents, "MacOS"), { recursive: true });
        writeFileSync(binScript, "#!/usr/bin/env bash\nunset NODE_OPTIONS\nexec \"$NODE\" \"$CLI\" \"$@\"\n", "utf8");
        writeFileSync(cliJs, "", "utf8");
        writeFileSync(helperBin, "", "utf8");
        writeFileSync(fallbackBin, "", "utf8");
        const symlinkPath = join(tmpDir, "orca-link");
        symlinkSync(binScript, symlinkPath);

        const macSpec = resolveOrcaExecSpec(symlinkPath, ["host", "list", "--json"], {
          NODE_OPTIONS: "--inspect",
          NODE_REPL_EXTERNAL_MODULE: "foo",
        });
        expect(macSpec.file).toBe(helperBin);
        expect(macSpec.args).toEqual([DNS_RESULT_ORDER_FLAG, HAPPY_EYEBALLS_TIMEOUT_FLAG, cliJs, "host", "list", "--json"]);
        expect(macSpec.env["NODE_OPTIONS"]).toBeUndefined();
        expect(macSpec.env["NODE_REPL_EXTERNAL_MODULE"]).toBeUndefined();
        expect(macSpec.env["ELECTRON_RUN_AS_NODE"]).toBeUndefined();

        rmSync(helperBin, { force: true });
        const macFallback = resolveOrcaExecSpec(symlinkPath, ["host", "list", "--json"], { NODE_OPTIONS: "--inspect" });
        expect(macFallback.file).toBe(fallbackBin);
        expect(macFallback.env["ELECTRON_RUN_AS_NODE"]).toBe("1");
        expect(macFallback.args).toEqual([DNS_RESULT_ORDER_FLAG, HAPPY_EYEBALLS_TIMEOUT_FLAG, cliJs, "host", "list", "--json"]);
      }

      const envIdMerged = mergeOrcaEnvironmentsIntoHosts(
        [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", envId: "env-id-only" }],
        [{ id: "env-id-only", name: "Gcp-Renamed", runtimeId: "rt-by-env-id" }],
      );
      expect(envIdMerged).toHaveLength(1);
      expect(envIdMerged[0]?.runtimeId).toBe("rt-by-env-id");

      let coldNullCreates = 0;
      let coldNullCliSpawns = 0;
      const coldNullApi: HostApiBridge = {
        has: () => true,
        call: async (method) => {
          if (method === "workspace.list") return { workspaces: [{ id: "ws-cn", path: "/r", hostId: "runtime:rt-cn" }] };
          if (method === "terminal.create") { coldNullCreates += 1; return { terminalId: `cn-${coldNullCreates}` }; }
          if (method === "terminal.sendText") return null;
          if (method === "terminal.close") return { closed: true };
          return null;
        },
      };
      const coldNullMut = await runCliOnPairedEnv("ColdNullHost", ["presence", "resting"], {
        hostApi: coldNullApi,
        runtimeId: "rt-cn",
        pollIntervalMs: 1,
        runJson: async () => { coldNullCliSpawns += 1; return { ok: true }; },
      });
      expect(coldNullMut.ok).toBe(false);
      expect(coldNullCreates).toBe(1);
      expect(coldNullCliSpawns).toBe(0);

      let rlSendCreates = 0;
      let rlSendHits = 0;
      let rateLimitNextSend = false;
      let dropBeginWithoutTruncFlag = false;
      const rlClosed: string[] = [];
      const rlLines = new Map<string, string[]>();
      const rlSendApi: HostApiBridge = {
        has: () => true,
        call: async (method, params) => {
          if (method === "workspace.list") return { workspaces: [{ id: "ws-rls", path: "/r", hostId: "runtime:rt-rls" }] };
          if (method === "terminal.create") {
            const tid = `rls-${++rlSendCreates}`;
            rlLines.set(tid, []);
            return { terminalId: tid };
          }
          if (method === "terminal.sendText") {
            rlSendHits += 1;
            if (rateLimitNextSend) {
              rateLimitNextSend = false;
              throw Object.assign(new Error("rate_limited"), { code: "rate_limited", retryAfterMs: 50 });
            }
            const tid = String(params?.["terminalId"] ?? "");
            const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(String(params?.["text"] ?? ""))?.[1] ?? "";
            rlLines.set(tid, [...(rlLines.get(tid) ?? []), ...makeOkB64(nonce, "1.7.0")]);
            return { accepted: true };
          }
          if (method === "terminal.read") {
            const tid = String(params?.["terminalId"] ?? "");
            const all = rlLines.get(tid) ?? [];
            if (dropBeginWithoutTruncFlag) {
              dropBeginWithoutTruncFlag = false;
              return { lines: all.slice(-1), truncated: false };
            }
            return { lines: all, truncated: false };
          }
          if (method === "terminal.close") {
            rlClosed.push(String(params?.["terminalId"] ?? ""));
            return { closed: true };
          }
          return null;
        },
      };
      const rls1 = await runCliOnPairedEnv("RateLimitSendHost", ["version"], { hostApi: rlSendApi, runtimeId: "rt-rls", pollIntervalMs: 1 });
      expect(rls1.ok).toBe(true);
      expect(rlSendCreates).toBe(1);
      rateLimitNextSend = true;
      const rls2 = await runCliOnPairedEnv("RateLimitSendHost", ["presence", "online"], { hostApi: rlSendApi, runtimeId: "rt-rls", pollIntervalMs: 1 });
      expect(rls2.ok).toBe(true);
      expect(rlSendCreates).toBe(1);
      expect(rlSendHits).toBe(3);
      dropBeginWithoutTruncFlag = true;
      const rls3 = await runCliOnPairedEnv("RateLimitSendHost", ["version"], { hostApi: rlSendApi, runtimeId: "rt-rls", pollIntervalMs: 1 });
      expect(rls3.ok).toBe(true);
      expect(rlSendCreates).toBe(2);
      expect(rlClosed).toContain("rls-1");

      let sawRuntimeIdOnPresence: string | null = null;
      const coldHostApiHandlers = new Map<string, (req?: unknown) => unknown>();
      createPluginWorker({
        v1DbPath: join(tmpDir, "cold-pres-hostapi.sqlite"),
        discoverHosts: async () => ({ hosts: merged }),
      })({
        log: () => {},
        host: {
          has: () => true,
          call: async (method, params) => {
            if (method === "workspace.list") {
              return { workspaces: [{ id: "ws-gcp-cold", path: "/home/dev/r", hostId: "runtime:f25099b0-c582-48f6-aacc-e1913eadfb33" }] };
            }
            if (method === "terminal.create") {
              sawRuntimeIdOnPresence = String(params?.["workspaceId"] ?? "");
              return { terminalId: "cold-p-1" };
            }
            if (method === "terminal.sendText") {
              const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(String(params?.["text"] ?? ""))?.[1] ?? "";
              const isStatus = String(params?.["text"] ?? "").includes("'status'");
              const payload = isStatus
                ? { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { cliVersion: "3.5.0", presence: "online", paused: false, delegation: { presence: "online", route: "default_online", enabled: true, activeLease: null, pendingDecisions: [] }, pipelines: [], reviewers: [], oracles: [], policy: { ok: true, source: "default", path: "policy/default.yaml", policy: { version: 1, review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400000, timeout_minutes: 30 }, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] } } } }
                : { schema_version: 1, ok: true, command: "presence", protocol_version: 1, data: { presence: "resting", lease: { leaseId: "lease-cold-1", scopeType: "global", repo: null, maxDecisions: 5, usedDecisions: 0, grantedAt: "2026-12-09T00:00:00.000Z", expiresAt: "2026-12-09T08:00:00.000Z" } } };
              const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
              rlLines.set("cold-p-1", [...(rlLines.get("cold-p-1") ?? []), `@@OG-BEGIN-B64:${nonce}`, b64, `@@OG-END:${nonce} 0`]);
              return { accepted: true };
            }
            if (method === "terminal.read") return { lines: rlLines.get("cold-p-1") ?? [], truncated: false };
            if (method === "terminal.close") return { closed: true };
            return null;
          },
        },
        panels: { handle: (m, fn) => { coldHostApiHandlers.set(m, fn as (req?: unknown) => unknown); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });
      const coldPresRes = (await coldHostApiHandlers.get("v1.delegation.grantLease")!({ hostId: "env:Gcp", scopeType: "global" })) as { ok: boolean };
      expect(coldPresRes.ok).toBe(true);
      expect(sawRuntimeIdOnPresence).toBe("ws-gcp-cold");

      const delayedStorage = new Map<string, unknown>(sharedStorage);
      const raceHandlers = new Map<string, (req?: unknown) => unknown>();
      createPluginWorker({
        v1DbPath: join(tmpDir, "race.sqlite"),
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "本地", kind: "local", platform: "linux" }] }),
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { raceHandlers.set(m, fn as (req?: unknown) => unknown); }, post: () => {} },
        hooks: { on: () => {} },
        storage: {
          get: async (k) => {
            await new Promise((r) => setTimeout(r, 25));
            return delayedStorage.get(k) ?? null;
          },
          set: async (k, v) => {
            delayedStorage.set(k, v);
          },
        },
      });
      await raceHandlers.get("v1.snapshot")!({ hostId: "local" });
      await new Promise((r) => setTimeout(r, 60));
      const persistedAfterRace = delayedStorage.get("snapshotCache:v1") as Record<string, unknown> | undefined;
      expect(persistedAfterRace?.["local"]).toBeDefined();
      expect(persistedAfterRace?.["env:Gcp"]).toBeDefined();

      let invWsLookups = 0;
      let invCreateCount = 0;
      let invSendMode: "ok" | "reject" | "throw" = "ok";
      const invLines = new Map<string, string[]>();
      const invApi: HostApiBridge = {
        has: () => true,
        call: async (method, params) => {
          if (method === "workspace.list") {
            invWsLookups += 1;
            return { workspaces: [{ id: `ws-inv-${invWsLookups}`, path: "/r", hostId: "runtime:rt-inv" }] };
          }
          if (method === "terminal.create") {
            const tid = `inv-${++invCreateCount}`;
            invLines.set(tid, []);
            const cmd = String(params?.["command"] ?? "");
            if (cmd) {
              const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
              invLines.set(tid, makeOkB64(nonce, "1.7.0"));
            }
            return { terminalId: tid };
          }
          if (method === "terminal.sendText") {
            if (invSendMode === "reject") {
              invSendMode = "ok";
              return { accepted: false };
            }
            if (invSendMode === "throw") {
              invSendMode = "ok";
              throw Object.assign(new Error("unknown_terminal"), { code: "not_found" });
            }
            const tid = String(params?.["terminalId"] ?? "");
            const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(String(params?.["text"] ?? ""))?.[1] ?? "";
            invLines.set(tid, [...(invLines.get(tid) ?? []), ...makeOkB64(nonce, "1.7.0")]);
            return { accepted: true };
          }
          if (method === "terminal.read") {
            const tid = String(params?.["terminalId"] ?? "");
            return { lines: invLines.get(tid) ?? [], truncated: false };
          }
          if (method === "terminal.close") return { closed: true };
          return null;
        },
      };
      expect((await runCliOnPairedEnv("InvCacheHost", ["version"], { hostApi: invApi, runtimeId: "rt-inv", pollIntervalMs: 1 })).ok).toBe(true);
      expect(invWsLookups).toBe(1);
      expect((await runCliOnPairedEnv("InvCacheHost", ["version"], { hostApi: invApi, runtimeId: "rt-inv", pollIntervalMs: 1 })).ok).toBe(true);
      expect(invWsLookups).toBe(1);
      invSendMode = "reject";
      expect((await runCliOnPairedEnv("InvCacheHost", ["version"], { hostApi: invApi, runtimeId: "rt-inv", pollIntervalMs: 1 })).ok).toBe(true);
      expect((await runCliOnPairedEnv("InvCacheHost", ["version"], { hostApi: invApi, runtimeId: "rt-inv", pollIntervalMs: 1 })).ok).toBe(true);
      expect(invWsLookups).toBe(2);
      invSendMode = "throw";
      expect((await runCliOnPairedEnv("InvCacheHost", ["version"], { hostApi: invApi, runtimeId: "rt-inv", pollIntervalMs: 1 })).ok).toBe(true);
      expect((await runCliOnPairedEnv("InvCacheHost", ["version"], { hostApi: invApi, runtimeId: "rt-inv", pollIntervalMs: 1 })).ok).toBe(true);
      expect(invWsLookups).toBe(3);

      let coldInvWsLookups = 0;
      let coldInvCreates = 0;
      let coldInvMode: "reject" | "throw" | "ok" = "reject";
      const coldInvLines = new Map<string, string[]>();
      const coldInvApi: HostApiBridge = {
        has: () => true,
        call: async (method, params) => {
          if (method === "workspace.list") {
            coldInvWsLookups += 1;
            return { workspaces: [{ id: `ws-cinv-${coldInvWsLookups}`, path: "/r", hostId: "runtime:rt-cinv" }] };
          }
          if (method === "terminal.create") {
            const tid = `cinv-${++coldInvCreates}`;
            const cmd = String(params?.["command"] ?? "");
            if (cmd) {
              const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
              coldInvLines.set(tid, makeOkB64(nonce, "1.7.0"));
            } else {
              coldInvLines.set(tid, []);
            }
            return { terminalId: tid };
          }
          if (method === "terminal.sendText") {
            if (coldInvMode === "reject") return { accepted: false };
            if (coldInvMode === "throw") throw Object.assign(new Error("unknown_terminal"), { code: "not_found" });
            const tid = String(params?.["terminalId"] ?? "");
            const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(String(params?.["text"] ?? ""))?.[1] ?? "";
            coldInvLines.set(tid, makeOkB64(nonce, "1.7.0"));
            return { accepted: true };
          }
          if (method === "terminal.read") return { lines: coldInvLines.get(String(params?.["terminalId"] ?? "")) ?? [], truncated: false };
          if (method === "terminal.close") return { closed: true };
          return null;
        },
      };
      expect((await runCliOnPairedEnv("ColdInvHost", ["version"], { hostApi: coldInvApi, runtimeId: "rt-cinv", pollIntervalMs: 1 })).ok).toBe(true);
      expect(coldInvWsLookups).toBe(1);
      coldInvMode = "throw";
      expect((await runCliOnPairedEnv("ColdInvHost", ["version"], { hostApi: coldInvApi, runtimeId: "rt-cinv", pollIntervalMs: 1 })).ok).toBe(true);
      expect(coldInvWsLookups).toBe(2);
      coldInvMode = "ok";
      expect((await runCliOnPairedEnv("ColdInvHost", ["version"], { hostApi: coldInvApi, runtimeId: "rt-cinv", pollIntervalMs: 1 })).ok).toBe(true);
      expect(coldInvWsLookups).toBe(3);

      const firstBootHandlers = new Map<string, (req?: unknown) => unknown>();
      createPluginWorker({
        v1DbPath: join(tmpDir, "first-boot-hydrate.sqlite"),
        discoverHosts: async () => ({ hosts: merged }),
        remoteOps: {
          listRepos: async () => [],
          runRemote: async () => ({ ok: false, output: null, error: "network offline" }),
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { firstBootHandlers.set(m, fn as (req?: unknown) => unknown); }, post: () => {} },
        hooks: { on: () => {} },
        storage: {
          get: async (k) => {
            await new Promise((r) => setTimeout(r, 30));
            return sharedStorage.get(k) ?? null;
          },
          set: async () => {},
        },
      });
      const firstBootFail = (await firstBootHandlers.get("v1.snapshot")!({ hostId: "env:Gcp" })) as {
        dataStale?: boolean;
        hostError?: string;
        cliVersion?: string | null;
        policy: { source: string; crossFamily: { reviewer: string } };
      };
      expect(firstBootFail.dataStale).toBe(true);
      expect(firstBootFail.hostError).toContain("network offline");
      expect(firstBootFail.cliVersion).toBe("1.7.0");
      expect(firstBootFail.policy.source).toBe("global");
      expect(firstBootFail.policy.crossFamily.reviewer).toBe("require_cross");

      const badRepoDir = join(tmpDir, "bad-repo");
      mkdirSync(join(badRepoDir, ".owlgate", "policy.yaml"), { recursive: true });
      const badGlobalPath = join(tmpDir, "bad-global.yaml");
      writeFileSync(badGlobalPath, "review: [unterminated\n", "utf8");
      const badStatusOut = handleV1Status(
        parseCliArgs(["status", "--all", "--include-policy", "--repo", badRepoDir, "--json"]),
        { cwd: badRepoDir, v1DbPath: join(tmpDir, "bad-status.sqlite"), env: { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: badGlobalPath } },
        "1.7.1",
      );
      expect(badStatusOut.exitCode).toBe(0);
      expect(badStatusOut.output.ok).toBe(true);
      const badGlobalPayload = badStatusOut.output.data?.["globalPolicy"] as {
        ok?: boolean;
        hashes?: { global?: string | null; repo?: string | null };
      } | undefined;
      expect(badGlobalPayload?.ok).toBe(false);
      expect(typeof badGlobalPayload?.hashes?.global).toBe("string");
      expect(badGlobalPayload?.hashes?.repo).toBeNull();

      let transCreates = 0;
      let transSends = 0;
      let transCliSpawns = 0;
      let transSendMode: "ok" | "unavailable" | "null" = "ok";
      const transLines = new Map<string, string[]>();
      const transApi: HostApiBridge = {
        has: () => true,
        call: async (method, params) => {
          if (method === "workspace.list") return { workspaces: [{ id: "ws-tr", path: "/r", hostId: "runtime:rt-tr" }] };
          if (method === "terminal.create") {
            const tid = `tr-${++transCreates}`;
            const cmd = String(params?.["command"] ?? "");
            if (cmd) {
              const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
              transLines.set(tid, makeOkB64(nonce, "1.7.1"));
            } else {
              transLines.set(tid, []);
            }
            return { terminalId: tid };
          }
          if (method === "terminal.sendText") {
            transSends += 1;
            if (transSendMode === "unavailable") throw new Error("remote runtime unavailable");
            if (transSendMode === "null") return null;
            const tid = String(params?.["terminalId"] ?? "");
            const nonce = /-BEGIN-B64:([0-9a-f]+)/.exec(String(params?.["text"] ?? ""))?.[1] ?? "";
            transLines.set(tid, [...(transLines.get(tid) ?? []), ...makeOkB64(nonce, "1.7.1")]);
            return { accepted: true };
          }
          if (method === "terminal.read") return { lines: transLines.get(String(params?.["terminalId"] ?? "")) ?? [], truncated: false };
          if (method === "terminal.close") return { closed: true };
          return null;
        },
      };
      expect((await runCliOnPairedEnv("TransHost", ["version"], { hostApi: transApi, runtimeId: "rt-tr", pollIntervalMs: 1 })).ok).toBe(true);
      expect(transCreates).toBe(1);
      transSendMode = "unavailable";
      const transWrite = await runCliOnPairedEnv("TransHost", ["presence", "resting"], {
        hostApi: transApi,
        runtimeId: "rt-tr",
        pollIntervalMs: 1,
        runJson: async () => { transCliSpawns += 1; return { ok: true }; },
      });
      expect(transWrite.ok).toBe(false);
      expect(transCreates).toBe(1);
      expect(transCliSpawns).toBe(0);
      const transWriteCold = await runCliOnPairedEnv("TransHost", ["presence", "resting"], {
        hostApi: transApi,
        runtimeId: "rt-tr",
        pollIntervalMs: 1,
        runJson: async () => { transCliSpawns += 1; return { ok: true }; },
      });
      expect(transWriteCold.ok).toBe(false);
      expect(transCreates).toBe(2);
      expect(transCliSpawns).toBe(0);
      transSendMode = "null";
      expect((await runCliOnPairedEnv("TransHost", ["version"], { hostApi: transApi, runtimeId: "rt-tr", pollIntervalMs: 1 })).ok).toBe(true);
      transSendMode = "ok";
      const recDiags: RemoteExecDiag[] = [];
      expect((await runCliOnPairedEnv("TransHost", ["version"], { hostApi: transApi, runtimeId: "rt-tr", pollIntervalMs: 1, onExecDiag: (d) => recDiags.push(d) })).ok).toBe(true);
      const createsAfterFirstRec = transCreates;
      expect((await runCliOnPairedEnv("TransHost", ["version"], { hostApi: transApi, runtimeId: "rt-tr", pollIntervalMs: 1, onExecDiag: (d) => recDiags.push(d) })).ok).toBe(true);
      expect(transCreates).toBe(createsAfterFirstRec);
      expect(recDiags[1]?.mode).toBe("send");

      let deactivatedModelCliCalls = 0;
      await clearSyncTerminals({ close: false, deactivate: true });
      const deactModels = await listModelsViaOrca(
        "TransHost",
        "orca",
        async () => { deactivatedModelCliCalls += 1; return { ok: true }; },
        { hostApi: transApi, runtimeId: "rt-tr" },
      );
      expect(deactModels.models).toEqual([]);
      expect(deactivatedModelCliCalls).toBe(0);
      activateSyncTerminals();

      let staleSaveMode: "reload_ok" | "reload_fail" = "reload_ok";
      let staleSnapshotFail = false;
      const stalePosts: unknown[] = [];
      const staleHandlers = new Map<string, (req?: unknown) => unknown>();
      createPluginWorker({
        v1DbPath: join(tmpDir, "stale-mut.sqlite"),
        discoverHosts: async () => ({ hosts: merged }),
        remoteOps: {
          listRepos: async () => [{ path: "/home/dev/owlgate", name: "owlgate" }],
          runRemote: async (_env, args) => {
            if (args[0] === "status") {
              if (staleSnapshotFail) return { ok: false, output: null, error: "transient snapshot timeout" };
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.7.1",
                    presence: "online",
                    paused: false,
                    pipelines: [],
                    policy: { ok: true, source: "global", path: "/home/dev/.config/owlgate/policy.yaml", hashes: { global: "h-old", repo: null }, policy: { version: 1, cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" }, review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400000, timeout_minutes: 30 }, oracle: { candidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }] }, reviewer: { candidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }] } } },
                    globalPolicy: { ok: true, scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", exists: true, hash: "h-old", hashes: { global: "h-old", repo: null }, layer: { cross_family: { reviewer: "prefer_cross" } } },
                  },
                },
              };
            }
            if (args[0] === "config" && args[1] === "set") {
              return { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { updated: true } } };
            }
            if (args[0] === "config" && args[1] === "show") {
              if (staleSaveMode === "reload_fail") return { ok: false, output: null, error: "config show unreachable" };
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: { scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", exists: true, hash: "h-new", hashes: { global: "h-new", repo: null }, layer: { cross_family: { reviewer: "require_cross" } } },
                },
              };
            }
            return { ok: false, output: null, error: "unexpected" };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { staleHandlers.set(m, fn as (req?: unknown) => unknown); }, post: (_e, p) => { stalePosts.push(p); } },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });
      await staleHandlers.get("v1.snapshot")!({ hostId: "env:Gcp" });
      staleSnapshotFail = true;
      stalePosts.length = 0;
      const staleSaveOk = (await staleHandlers.get("v1.config.save")!({
        hostId: "env:Gcp",
        scope: "global",
        expectHash: "h-old",
        patch: { cross_family: { reviewer: "require_cross" } },
      })) as { ok: boolean; policy?: { crossFamily?: { reviewer: string }; hashes?: { global: string | null } }; snapshot?: { globalPolicy?: { crossFamily?: { reviewer: string } } } };
      expect(staleSaveOk.ok).toBe(true);
      expect(staleSaveOk.policy?.crossFamily?.reviewer).toBe("require_cross");
      expect(staleSaveOk.policy?.hashes?.global).toBe("h-new");
      expect(staleSaveOk.snapshot?.globalPolicy?.crossFamily?.reviewer).toBe("require_cross");
      expect(stalePosts).toHaveLength(1);
      staleSaveMode = "reload_fail";
      stalePosts.length = 0;
      const staleSaveDegraded = (await staleHandlers.get("v1.config.save")!({
        hostId: "env:Gcp",
        scope: "global",
        expectHash: "h-new",
        patch: { cross_family: { reviewer: "require_cross" } },
      })) as { ok: boolean; policy?: unknown; snapshot?: { dataStale?: boolean; globalPolicy?: unknown } };
      expect(staleSaveDegraded.ok).toBe(true);
      expect(staleSaveDegraded.policy).toBeUndefined();
      expect(staleSaveDegraded.snapshot?.dataStale).toBe(true);
      expect(staleSaveDegraded.snapshot?.globalPolicy).toBeUndefined();
      expect(stalePosts).toHaveLength(0);
    } finally {
      await clearSyncTerminals({ close: false });
      activateSyncTerminals();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("covers remote smoothness & worktreeHostIndex: stable fingerprint, raw CR send, Host API short-circuit, repoId disambiguation, write coalescing + hash chaining, and in-place switch updates", async () => {
    clearOrcaEnvCaches();
    await clearSyncTerminals({ close: false });
    activateSyncTerminals();

    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-smoothness-"));
    const prevUserData = process.env["ORCA_USER_DATA_PATH"];
    try {
      process.env["ORCA_USER_DATA_PATH"] = tmpDir;
      const envFile = join(tmpDir, "orca-environments.json");
      const writeEnvs = (lastUsedAt: string, endpoint = "https://gcp.example.com") => {
        writeFileSync(
          envFile,
          JSON.stringify({
            version: 1,
            environments: [
              {
                id: "env-gcp-1",
                name: "Gcp",
                runtimeId: "rt-gcp-1",
                preferredEndpointId: "ep-1",
                lastUsedAt,
                updatedAt: lastUsedAt,
                endpoints: [{ id: "ep-1", endpoint }],
              },
            ],
          }),
          "utf8",
        );
      };
      writeEnvs("2026-12-08T10:00:00.000Z");
      const fp1 = environmentsConfigFingerprint(envFile);
      expect(fp1).toBeTruthy();

      let wtListCalls = 0;
      const fakeListJson = async (_bin: string, args: readonly string[]) => {
        if (args[0] === "worktree" && args[1] === "list") {
          wtListCalls += 1;
          return {
            ok: true,
            result: {
              worktrees: [
                { id: "gcp-repo-uuid::/home/Administrator/orca/workspaces/owlgate/sandperch", path: "/home/Administrator/orca/workspaces/owlgate/sandperch", displayName: "sandperch" },
              ],
            },
          };
        }
        return { ok: true };
      };
      const repos1 = (await listPairedEnvReposWithMetaAsync("Gcp", "orca", fakeListJson)).repos;
      expect(repos1).toHaveLength(1);
      expect(wtListCalls).toBe(1);

      writeEnvs("2026-12-08T10:05:30.999Z");
      const fp2 = environmentsConfigFingerprint(envFile);
      expect(fp2).toBe(fp1);
      const repos2 = (await listPairedEnvReposWithMetaAsync("Gcp", "orca", fakeListJson)).repos;
      expect(repos2).toHaveLength(1);
      expect(wtListCalls).toBe(1);

      writeEnvs("2026-12-08T10:05:30.999Z", "https://gcp-v2.example.com");
      const fp3 = environmentsConfigFingerprint(envFile);
      expect(fp3).not.toBe(fp1);
      await listPairedEnvReposWithMetaAsync("Gcp", "orca", fakeListJson);
      expect(wtListCalls).toBe(2);

      for (const isWin of [false, true]) {
        clearOrcaEnvCaches();
        await clearSyncTerminals({ close: false });
        activateSyncTerminals();
        const sendCalls: string[][] = [];
        let cursor = 0;
        const envName = isWin ? "WinRawCr" : "PosixRawCr";
        const wtPath = isWin ? "C:\\Users\\admin\\owlgate" : "/home/admin/owlgate";
        const okJson = JSON.stringify({ schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.9.0" } });
        let lastCrNonce = "";
        const grabNonce = (args: readonly string[]) => {
          const cIdx = args.indexOf("--command");
          const tIdx = args.indexOf("--text");
          const raw = cIdx >= 0 ? (args[cIdx + 1] ?? "") : tIdx >= 0 ? (args[tIdx + 1] ?? "") : "";
          const m = /-END:([0-9a-f]+)/.exec(raw);
          if (m?.[1]) lastCrNonce = m[1];
        };
        const runJson = async (_bin: string, args: readonly string[]) => {
          if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: `r::${wtPath}`, path: wtPath }] } };
          if (args[0] === "terminal" && args[1] === "create") { grabNonce(args); cursor = 0; return { ok: true, result: { terminal: { handle: "t-cr-1" } } }; }
          if (args[0] === "terminal" && args[1] === "send") { grabNonce(args); sendCalls.push([...args]); return { ok: true }; }
          if (args[0] === "terminal" && args[1] === "read") {
            cursor += 3;
            const sfx = lastCrNonce ? `:${lastCrNonce}` : "";
            const payload = [`@@OG-BEGIN-B64${sfx}`, Buffer.from(okJson, "utf8").toString("base64"), `@@OG-END${sfx} 0`];
            return { ok: true, result: { terminal: { tail: payload, nextCursor: String(cursor), latestCursor: String(cursor) } } };
          }
          return { ok: true };
        };
        const rFirst = await runCliOnPairedEnv(envName, ["version"], { runJson });
        const rReuse = await runCliOnPairedEnv(envName, ["version"], { runJson });
        expect(rFirst.ok && rReuse.ok).toBe(true);
        expect(sendCalls).toHaveLength(1);
        expect(sendCalls[0]).not.toContain("--enter");
        const textIdx = sendCalls[0]!.indexOf("--text");
        expect(textIdx).toBeGreaterThan(-1);
        expect(sendCalls[0]![textIdx + 1]?.endsWith("\r")).toBe(true);
      }

      clearOrcaEnvCaches();
      await clearSyncTerminals({ close: false });
      activateSyncTerminals();
      let localOnlyWsListCalls = 0;
      const localOnlyHostApi: HostApiBridge = {
        has: () => true,
        call: async (method) => {
          if (method === "workspace.list") {
            localOnlyWsListCalls += 1;
            return {
              workspaces: [
                { id: "loc-1", path: "/Users/lin/repo1", hostId: "local" },
                { id: "loc-2", path: "/Users/lin/repo2", hostId: "local" },
                { id: "ssh-1", path: "/srv/repo3", hostId: "ssh:box" },
              ],
            };
          }
          return null;
        },
      };
      const shortCircuitLogs: Array<{ level: string; detail: string }> = [];
      let scCursor = 0;
      let scNonce = "";
      const scOkJson = JSON.stringify({ schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.9.0" } });
      const scRunJson = async (_bin: string, args: readonly string[]) => {
        if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "g::/home/g/r", path: "/home/g/r" }] } };
        if (args[0] === "terminal" && (args[1] === "create" || args[1] === "send")) {
          const cIdx = args.indexOf("--command");
          const tIdx = args.indexOf("--text");
          const raw = cIdx >= 0 ? (args[cIdx + 1] ?? "") : tIdx >= 0 ? (args[tIdx + 1] ?? "") : "";
          const m = /-END:([0-9a-f]+)/.exec(raw);
          if (m?.[1]) scNonce = m[1];
          if (args[1] === "create") { scCursor = 0; return { ok: true, result: { terminal: { handle: "t-sc" } } }; }
          return { ok: true };
        }
        if (args[0] === "terminal" && args[1] === "read") {
          scCursor += 3;
          const sfx = scNonce ? `:${scNonce}` : "";
          return { ok: true, result: { terminal: { tail: [`@@OG-BEGIN-B64${sfx}`, Buffer.from(scOkJson, "utf8").toString("base64"), `@@OG-END${sfx} 0`], nextCursor: String(scCursor), latestCursor: String(scCursor) } } };
        }
        return { ok: true };
      };
      await runCliOnPairedEnv("GcpSc", ["version"], { hostApi: localOnlyHostApi, runJson: scRunJson, onDiag: (level, detail) => shortCircuitLogs.push({ level, detail }) });
      await runCliOnPairedEnv("GcpSc", ["version"], { hostApi: localOnlyHostApi, runJson: scRunJson, onDiag: (level, detail) => shortCircuitLogs.push({ level, detail }) });
      expect(localOnlyWsListCalls).toBe(1);
      expect(shortCircuitLogs.filter((l) => l.level === "warn")).toHaveLength(0);
      expect(shortCircuitLogs.filter((l) => l.level === "info")).toHaveLength(1);
      expect(shortCircuitLogs[0]?.detail).toContain("local:2");
      await resolvePairedEnvViaHostApi(localOnlyHostApi, "GcpSc", null, 5_000, { force: true });
      expect(localOnlyWsListCalls).toBe(2);

      const storage = new Map<string, unknown>();
      const localRealDir = join(tmpDir, "local-repo");
      mkdirSync(localRealDir, { recursive: true });
      let focusedWs = { workspaceId: `local-uuid::/Users/lin/orca/workspaces/owlgate/main`, displayName: "Local Main" };
      const posted: Array<{ event: string; payload: unknown }> = [];
      const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const events = new Map<string, (payload?: unknown) => Promise<void>>();
      let gcpWorktrees = [
        { id: "gcp-uuid::/home/Administrator/orca/workspaces/owlgate/sandperch", repoId: "gcp-uuid", path: "/home/Administrator/orca/workspaces/owlgate/sandperch", displayName: "sandperch" },
      ];
      let miniWorktrees = [
        { id: "mini-uuid::/Users/lin/orca/workspaces/owlgate/main", repoId: "mini-uuid", path: "/Users/lin/orca/workspaces/owlgate/main", displayName: "Mini Main" },
      ];
      let gcpListWtCalls = 0;

      createPluginWorker({
        v1DbPath: join(tmpDir, "idx.sqlite"),
        existsSync: (p) => p === localRealDir,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local", platform: "darwin" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", platform: "linux" },
            { hostId: "env:Mini", label: "Mini", kind: "environment", envName: "Mini", platform: "darwin" },
          ],
        }),
        remoteOps: {
          listWorktrees: async (envName) => {
            if (envName === "Gcp") {
              gcpListWtCalls += 1;
              return gcpWorktrees;
            }
            if (envName === "Mini") return miniWorktrees;
            return [];
          },
          listRepos: async (envName) =>
            (envName === "Gcp" ? gcpWorktrees : miniWorktrees).map((w) => ({ path: w.path, name: w.displayName ?? w.path })),
          runRemote: async () => ({
            ok: true,
            output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { cliVersion: "1.9.0", reviewers: [], oracles: [] } },
          }),
        },
      })({
        log: () => {},
        host: {
          call: async (method) => {
            if (method === "workspace.readContext") return focusedWs;
            if (method === "workspace.list") {
              return {
                workspaces: [
                  { id: "local-uuid::/Users/lin/orca/workspaces/owlgate/main", projectId: "local-uuid", path: "/Users/lin/orca/workspaces/owlgate/main", hostId: "local" },
                ],
              };
            }
            return null;
          },
        },
        panels: {
          handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => Promise<unknown>); },
          post: (event, payload) => { posted.push({ event, payload }); },
        },
        hooks: { on: () => {} },
        events: { on: (e, fn) => { events.set(e, fn as (payload?: unknown) => Promise<void>); } },
        storage: {
          get: async (k) => storage.get(k) ?? null,
          set: async (k, v) => { storage.set(k, v); },
        },
      });
      await new Promise((r) => setTimeout(r, 30));

      const persistedIdx = storage.get("worktreeHostIndex:v1") as {
        byWorktreeId: Record<string, string>;
        byRepoId: Record<string, string>;
        byPath: Record<string, string>;
      };
      expect(persistedIdx.byRepoId["gcp-uuid"]).toBe("env:Gcp");
      expect(persistedIdx.byRepoId["mini-uuid"]).toBe("env:Mini");
      expect(persistedIdx.byPath["/Users/lin/orca/workspaces/owlgate/main"]).toBeUndefined();

      focusedWs = { workspaceId: "mini-uuid::/Users/lin/orca/workspaces/owlgate/main", displayName: "Mini Main" };
      const miniRes = (await handlers.get("v1.workspaceHost")!({})) as { hostId: string | null; worktreePath?: string | null; displayName?: string | null };
      expect(miniRes.hostId).toBe("env:Mini");
      expect(miniRes.worktreePath).toBe("/Users/lin/orca/workspaces/owlgate/main");
      expect(miniRes.displayName).toBe("Mini Main");

      const beforeNewWtCalls = gcpListWtCalls;
      focusedWs = { workspaceId: "gcp-uuid::/home/Administrator/orca/workspaces/owlgate/horseshoe", displayName: "horseshoe" };
      const newWtRes = (await handlers.get("v1.workspaceHost")!({})) as { hostId: string | null; worktreePath?: string | null };
      expect(newWtRes.hostId).toBe("env:Gcp");
      expect(newWtRes.worktreePath).toBe("/home/Administrator/orca/workspaces/owlgate/horseshoe");
      expect(gcpListWtCalls).toBe(beforeNewWtCalls);

      const localSnap = (await handlers.get("v1.snapshot")!({ hostId: "local" })) as { repoRoot: string | null };
      expect(localSnap.repoRoot).not.toBe("/home/Administrator/orca/workspaces/owlgate/horseshoe");

      posted.length = 0;
      gcpWorktrees = [
        ...gcpWorktrees,
        { id: "new-gcp-repo::/home/Administrator/orca/workspaces/newproj/alpha", repoId: "new-gcp-repo", path: "/home/Administrator/orca/workspaces/newproj/alpha", displayName: "alpha" },
      ];
      focusedWs = { workspaceId: "new-gcp-repo::/home/Administrator/orca/workspaces/newproj/alpha", displayName: "alpha" };
      const unresolvedRes = (await handlers.get("v1.workspaceHost")!({})) as { hostId: string | null; unresolved?: boolean };
      expect(unresolvedRes.hostId).toBeNull();
      expect(unresolvedRes.unresolved).toBe(true);
      await new Promise((r) => setTimeout(r, 30));
      const resolvedPush = posted.find((p) => p.event === "v1.workspaceHost.changed" && (p.payload as { hostId?: string }).hostId === "env:Gcp");
      expect(resolvedPush).toBeDefined();

      const parsedMixedRepoId = await listPairedEnvWorktreesAsync(
        "MixedRepoHost",
        "orca",
        async () => ({
          ok: true,
          result: {
            worktrees: [
              { id: "prefix-uuid::/home/dev/alt/wt1", repoId: "db-internal-id", path: "/home/dev/alt/wt1", displayName: "wt1" },
            ],
          },
        }),
        {},
        { force: true },
      );
      expect(parsedMixedRepoId[0]?.repoId).toBe("prefix-uuid");
      gcpWorktrees = [
        ...gcpWorktrees,
        { id: "prefix-uuid::/home/dev/alt/wt1", repoId: "db-internal-id", path: "/home/dev/alt/wt1", displayName: "wt1" },
      ];
      focusedWs = { workspaceId: "prefix-uuid::/home/dev/alt/wt2", displayName: "wt2" };
      const mixedBefore = (await handlers.get("v1.workspaceHost")!({})) as { hostId: string | null; unresolved?: boolean };
      expect(mixedBefore.unresolved).toBe(true);
      await new Promise((r) => setTimeout(r, 30));
      const mixedAfter = (await handlers.get("v1.workspaceHost")!({})) as { hostId: string | null; worktreePath?: string | null };
      expect(mixedAfter.hostId).toBe("env:Gcp");
      expect(mixedAfter.worktreePath).toBe("/home/dev/alt/wt2");

      let nowMs = Date.parse("2026-12-08T12:00:00.000Z");
      const writeHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const remoteCmdLog: string[][] = [];
      let statusCount = 0;
      let serverHash = "H1";
      let serverPolicy = {
        version: 1,
        cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        roles: { oracle: [], reviewer: [] },
        rules: [{ default: null, then: { action: "review" } }],
      };
      let releaseFirstSave: (() => void) | null = null;
      let releaseFirstPause: (() => void) | null = null;
      let saveCallSeq = 0;
      let presenceCallSeq = 0;
      let pauseCallSeq = 0;

      createPluginWorker({
        v1DbPath: join(tmpDir, "writes.sqlite"),
        now: () => nowMs,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/home/dev/owlgate", name: "owlgate" }],
          runRemote: async (_env, args) => {
            remoteCmdLog.push([...args]);
            if (args[0] === "status") {
              statusCount += 1;
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.9.0",
                    presence: "online",
                    paused: false,
                    delegation: { presence: "online", route: "default_online" },
                    pipelines: [],
                    policy: { ok: true, source: "global", path: "/home/dev/.config/owlgate/policy.yaml", hashes: { global: serverHash, repo: null }, policy: serverPolicy },
                    globalPolicy: { ok: true, scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", exists: true, hash: serverHash, hashes: { global: serverHash, repo: null }, layer: { cross_family: serverPolicy.cross_family, review: serverPolicy.review } },
                  },
                },
              };
            }
            if (args[0] === "config" && args[1] === "set") {
              saveCallSeq += 1;
              if (saveCallSeq === 1) {
                await new Promise<void>((r) => { releaseFirstSave = r; });
              }
              const ehIdx = args.indexOf("--expect-hash");
              const expectHash = ehIdx >= 0 ? args[ehIdx + 1] : undefined;
              if (expectHash && expectHash !== serverHash) {
                return {
                  ok: false,
                  output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: "hash mismatch" } },
                  error: "POLICY_CONFLICT",
                };
              }
              const patchIdx = args.indexOf("--patch");
              const patch = patchIdx >= 0 ? (JSON.parse(args[patchIdx + 1]!) as { cross_family?: { reviewer?: string; oracle?: string }; review?: Record<string, number> }) : {};
              serverPolicy = {
                ...serverPolicy,
                ...(patch.cross_family ? { cross_family: { ...serverPolicy.cross_family, ...patch.cross_family } } : {}),
                ...(patch.review ? { review: { ...serverPolicy.review, ...patch.review } } : {}),
              };
              serverHash = `H${saveCallSeq + 1}`;
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: { updated: true, scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", hash: serverHash, policy: serverPolicy },
                },
              };
            }
            if (args[0] === "config" && args[1] === "show") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: { scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", exists: true, hash: serverHash, hashes: { global: serverHash, repo: null }, layer: { cross_family: serverPolicy.cross_family, review: serverPolicy.review } },
                },
              };
            }
            if (args[0] === "presence") {
              presenceCallSeq += 1;
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "presence",
                  protocol_version: 1,
                  data: args[1] === "resting"
                    ? { presence: "resting", lease: { leaseId: "lease-w-1", scopeType: "global", repo: null, maxDecisions: 5, usedDecisions: 0, grantedAt: "2026-12-09T00:00:00.000Z", expiresAt: "2026-12-09T08:00:00.000Z" } }
                    : { presence: "online", revoked: 1 },
                },
              };
            }
            if (args[0] === "pause" || args[0] === "resume") {
              pauseCallSeq += 1;
              if (pauseCallSeq === 1) await new Promise<void>((r) => { releaseFirstPause = r; });
              return { ok: true, output: { schema_version: 1, ok: true, command: args[0], protocol_version: 1, data: { paused: args[0] === "pause" } } };
            }
            return { ok: false, output: null, error: "unexpected" };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { writeHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      await writeHandlers.get("v1.snapshot")!({ hostId: "env:Gcp" });
      expect(statusCount).toBe(1);
      nowMs += 20_000;
      await writeHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", maxAgeMs: 45_000 });
      expect(statusCount).toBe(1);
      nowMs += 30_000;
      await writeHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", maxAgeMs: 45_000 });
      expect(statusCount).toBe(2);

      const pSave1 = writeHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "H1", patch: { cross_family: { reviewer: "require_cross" } } });
      await new Promise((r) => setImmediate(r));
      const pSave2 = writeHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "H1", patch: { review: { max_rounds: 7 } } });
      const pSave3 = writeHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "H1", patch: { review: { arbitrate_after: 2 } } });
      releaseFirstSave!();
      const [res1, res2, res3] = (await Promise.all([pSave1, pSave2, pSave3])) as Array<{ ok: boolean; conflict?: boolean; policy?: { hashes?: { global: string | null }; review: { max_rounds: number; arbitrate_after: number } } }>;
      expect([res1?.ok, res2?.ok, res3?.ok]).toEqual([true, true, true]);
      expect(saveCallSeq).toBe(2);
      expect(statusCount).toBe(2);
      expect(res3?.policy?.hashes?.global).toBe("H3");
      expect(res3?.policy?.review.max_rounds).toBe(7);
      expect(res3?.policy?.review.arbitrate_after).toBe(2);
      const setCmds = remoteCmdLog.filter((c) => c[0] === "config" && c[1] === "set");
      expect(setCmds[0]).toContain("H1");
      expect(setCmds[1]).toContain("H2");

      serverHash = "H-EXTERNAL";
      const extConflict = (await writeHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "H3", patch: { cross_family: { reviewer: "any" } } })) as { ok: boolean; conflict?: boolean };
      expect([extConflict.ok, extConflict.conflict]).toEqual([false, true]);
      expect(statusCount).toBe(2);

      const presGrant = (await writeHandlers.get("v1.delegation.grantLease")!({ hostId: "env:Gcp", scopeType: "global" })) as { ok: boolean; snapshot?: { presence: string } };
      const presRevoke = (await writeHandlers.get("v1.delegation.revokeLease")!({ hostId: "env:Gcp" })) as { ok: boolean; snapshot?: { presence: string } };
      expect(presGrant.ok).toBe(true);
      expect(presRevoke.ok).toBe(true);
      expect(presenceCallSeq).toBe(2);
      expect(presRevoke.snapshot?.presence).toBe("online");
      const statusCountBeforePause = statusCount;

      const pPause1 = writeHandlers.get("v1.pause.set")!({ hostId: "env:Gcp", paused: true });
      await new Promise((r) => setImmediate(r));
      const pPause2 = writeHandlers.get("v1.pause.set")!({ hostId: "env:Gcp", paused: false });
      const pPause3 = writeHandlers.get("v1.pause.set")!({ hostId: "env:Gcp", paused: true });
      releaseFirstPause!();
      const pauseResults = (await Promise.all([pPause1, pPause2, pPause3])) as Array<{ ok: boolean; snapshot?: { paused: boolean } }>;
      expect(pauseResults.every((r) => r.ok)).toBe(true);
      expect(pauseCallSeq).toBe(1);
      expect(statusCount).toBe(statusCountBeforePause);
      expect(pauseResults[2]?.snapshot?.paused).toBe(true);

      const regHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const regEventLog: string[] = [];
      let regHash = "RH1";
      let regStatusCount = 0;
      let regSaveIdx = 0;
      const saveGates: Array<() => void> = [];
      let injectConflictBeforeSave2 = false;
      const regPolicy = {
        version: 1,
        cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        roles: { oracle: [], reviewer: [] },
        rules: [{ default: null, then: { action: "review" } }],
      };
      createPluginWorker({
        v1DbPath: join(tmpDir, "reg-writes.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/home/dev/owlgate", name: "owlgate" }],
          runRemote: async (_env, args) => {
            if (args[0] === "status") {
              regStatusCount += 1;
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.9.0",
                    presence: "online",
                    paused: false,
                    pipelines: [],
                    policy: { ok: true, source: "repo", path: "/home/dev/owlgate/.owlgate/policy.yaml", layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/home/dev/owlgate/.owlgate/policy.yaml" }, fieldSources: { "review.max_rounds": "repo" }, hashes: { global: "GH1", repo: regHash }, policy: regPolicy },
                    globalPolicy: { ok: true, scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", exists: true, hash: "GH1", hashes: { global: "GH1", repo: null }, layer: { review: { max_rounds: 6 } } },
                  },
                },
              };
            }
            if (args[0] === "config" && args[1] === "set") {
              regSaveIdx += 1;
              const curIdx = regSaveIdx;
              regEventLog.push(`save-start-${curIdx}`);
              await new Promise<void>((r) => { saveGates.push(r); });
              const ehIdx = args.indexOf("--expect-hash");
              const eh = ehIdx >= 0 ? args[ehIdx + 1] : undefined;
              if (injectConflictBeforeSave2 && curIdx === 2) {
                regEventLog.push(`save-conflict-${curIdx}`);
                return {
                  ok: false,
                  output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: "external change" } },
                  error: "POLICY_CONFLICT",
                };
              }
              if (eh && eh !== regHash) {
                regEventLog.push(`save-self-conflict-${curIdx}:${eh}!=${regHash}`);
                return {
                  ok: false,
                  output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: "hash mismatch" } },
                  error: "POLICY_CONFLICT",
                };
              }
              regHash = `RH${curIdx + 1}`;
              regEventLog.push(`save-end-${curIdx}:${regHash}`);
              return {
                ok: true,
                output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { updated: true, scope: "repo", path: "/home/dev/owlgate/.owlgate/policy.yaml", hash: regHash, policy: regPolicy } },
              };
            }
            if (args[0] === "config" && args[1] === "unset") {
              regEventLog.push("unset");
              regHash = "RH-UNSET";
              return {
                ok: true,
                output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { updated: true, scope: "repo", path: "/home/dev/owlgate/.owlgate/policy.yaml", hash: regHash, policy: regPolicy } },
              };
            }
            if (args[0] === "config" && args[1] === "promote") {
              regEventLog.push("promote");
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: { promoted: true, promotedKeys: ["review.max_rounds"], globalPath: "/home/dev/.config/owlgate/policy.yaml", repoPath: "/home/dev/owlgate/.owlgate/policy.yaml", globalHash: "GH2", repoHash: "RH-AFTER-PROMOTE", policy: { ...regPolicy, review: { ...regPolicy.review, max_rounds: 12 } } },
                },
              };
            }
            if (args[0] === "config" && args[1] === "show") {
              return {
                ok: true,
                output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { scope: "effective", source: "repo", path: "/home/dev/owlgate/.owlgate/policy.yaml", hashes: { global: "GH1", repo: "RH-EXT" }, policy: regPolicy } },
              };
            }
            return { ok: false, output: null, error: "unexpected" };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { regHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });
      await regHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/home/dev/owlgate" });
      expect(regStatusCount).toBe(1);

      const b1 = regHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: "RH1", patch: { cross_family: { reviewer: "require_cross" } } });
      await new Promise((r) => setImmediate(r));
      const b2 = regHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: "RH1", patch: { review: { max_rounds: 7 } } });
      const bUnset = regHandlers.get("v1.config.unset")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", keys: ["cross_family.reviewer"], expectHash: "RH4" });
      saveGates.shift()!();
      await new Promise((r) => setTimeout(r, 10));
      const b3 = regHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: "RH1", patch: { review: { arbitrate_after: 2 } } });
      saveGates.shift()!();
      await new Promise((r) => setTimeout(r, 10));
      saveGates.shift()!();
      const [br1, br2, br3, brUnset] = (await Promise.all([b1, b2, b3, bUnset])) as Array<{ ok: boolean; conflict?: boolean }>;
      expect([br1?.ok, br2?.ok, br3?.ok, brUnset?.ok]).toEqual([true, true, true, true]);
      expect(regEventLog.indexOf("unset")).toBeGreaterThan(regEventLog.indexOf("save-end-3:RH4"));

      const promRes = (await regHandlers.get("v1.config.promote")!({
        hostId: "env:Gcp",
        repoRoot: "/home/dev/owlgate",
        keys: ["review.max_rounds"],
        expectRepoHash: "RH-UNSET",
        expectGlobalHash: "GH1",
      })) as { ok: boolean; snapshot?: { globalPolicy?: unknown } };
      expect(promRes.ok).toBe(true);
      expect(promRes.snapshot?.globalPolicy).toBeUndefined();
      expect(regStatusCount).toBe(1);

      regSaveIdx = 0;
      regHash = "RH-BASE";
      injectConflictBeforeSave2 = true;
      const c1 = regHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: "RH-BASE", patch: { cross_family: { reviewer: "require_cross" } } });
      await new Promise((r) => setImmediate(r));
      const c2 = regHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: "RH-BASE", patch: { review: { max_rounds: 9 } } });
      saveGates.shift()!();
      await new Promise((r) => setTimeout(r, 10));
      const c3 = regHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: "RH-BASE", patch: { review: { max_rounds: 10 } } });
      saveGates.shift()!();
      const [cr1, cr2, cr3] = (await Promise.all([c1, c2, c3])) as Array<{ ok: boolean; conflict?: boolean }>;
      expect(cr1?.ok).toBe(true);
      expect([cr2?.ok, cr2?.conflict]).toEqual([false, true]);
      expect([cr3?.ok, cr3?.conflict]).toEqual([false, true]);
    } finally {
      if (prevUserData === undefined) delete process.env["ORCA_USER_DATA_PATH"];
      else process.env["ORCA_USER_DATA_PATH"] = prevUserData;
      await clearSyncTerminals({ close: false });
      activateSyncTerminals();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("discovers paired host scopes at Orca project granularity via project.list, project setups CLI, and collapsed worktrees", async () => {
    clearOrcaEnvCaches();
    let projectListCalls = 0;
    const hostApiWithProjects = {
      has: (m: string) => m === "project.list" || m === "workspace.list",
      call: async (method: string) => {
        if (method === "project.list") {
          projectListCalls += 1;
          return {
            projects: [
              { id: "github:u/matrix-script", name: "matrix-script", kind: "git", hostId: "runtime:rt-gcp", path: "/home/dev/workspace/matrix-script" },
              { id: "github:u/owlgate", name: "owlgate", kind: "git", hostId: "runtime:rt-gcp", path: "/home/dev/workspace/owlgate" },
              { id: "github:u/hidden-proj", name: "hidden-proj", kind: "git", hostId: "runtime:rt-gcp", path: "/home/dev/workspace/hidden", hidden: true },
              { id: "github:u/local-only", name: "local-only", kind: "git", hostId: "local", path: "/local/only" },
            ],
            truncated: false,
          };
        }
        throw new Error(`unexpected call: ${method}`);
      },
    };
    const fromHostProjects = (await listPairedEnvReposWithMetaAsync("Gcp", "orca", async () => ({}), {
      hostApi: hostApiWithProjects,
      runtimeId: "rt-gcp",
    })).repos;
    expect(fromHostProjects).toEqual([
      { path: "/home/dev/workspace/matrix-script", name: "matrix-script" },
      { path: "/home/dev/workspace/owlgate", name: "owlgate" },
    ]);
    await listPairedEnvReposWithMetaAsync("Gcp", "orca", async () => ({}), {
      hostApi: hostApiWithProjects,
      runtimeId: "rt-gcp",
    });
    expect(projectListCalls).toBe(1);

    const fromCliSetups = (await listPairedEnvReposWithMetaAsync(
      "Gcp",
      "orca",
      async (_bin, args) => {
        if (args[0] === "project" && args[1] === "setups") {
          return {
            ok: true,
            result: {
              setups: [
                { id: "s1", projectId: "github:u/matrix-script", hostId: "local", path: "/home/dev/workspace/matrix-script", displayName: "matrix-script", setupState: "ready" },
                { id: "s2", projectId: "github:u/owlgate", hostId: "local", path: "/home/dev/workspace/owlgate", displayName: "owlgate", setupState: "ready" },
                { id: "s3", projectId: "github:u/missing", hostId: "local", path: "/home/dev/workspace/missing", displayName: "missing", setupState: "missing" },
              ],
            },
          };
        }
        throw new Error(`unexpected cli: ${args.join(" ")}`);
      },
    )).repos;
    expect(fromCliSetups).toEqual([
      { path: "/home/dev/workspace/matrix-script", name: "matrix-script" },
      { path: "/home/dev/workspace/owlgate", name: "owlgate" },
    ]);

    clearOrcaEnvCaches();
    const fromCollapsedWts = (await listPairedEnvReposWithMetaAsync(
      "Gcp",
      "orca",
      async (_bin, args) => {
        if (args[0] === "project") throw new Error("Unknown command: project");
        return {
          ok: true,
          result: {
            worktrees: [
              { id: "wt-1", path: "/home/dev/orca/workspaces/matrix-script/fix-ci", displayName: "Fix ci", project: "matrix-script", projectId: "github:u/matrix-script" },
              { id: "wt-2", path: "/home/dev/workspace/matrix-script", displayName: "master", project: "matrix-script", projectId: "github:u/matrix-script", isMainWorktree: true },
              { id: "wt-3", path: "/home/dev/orca/workspaces/matrix-script/hamlet", displayName: "hamlet", project: "matrix-script", projectId: "github:u/matrix-script" },
            ],
          },
        };
      },
    )).repos;
    expect(fromCollapsedWts).toEqual([
      {
        path: "/home/dev/workspace/matrix-script",
        name: "matrix-script",
        aliasPaths: [
          "/home/dev/orca/workspaces/matrix-script/fix-ci",
          "/home/dev/orca/workspaces/matrix-script/hamlet",
        ],
      },
    ]);
  });

  it("F2: collapseWorktreesToProjects unifies repoId main + projectId child, separates distinct same-name ID-less repos, and collapses linked local worktrees", () => {
    const unified = collapseWorktreesToProjects([
      {
        id: "repo-1::main",
        path: "/home/dev/repos/owlgate",
        displayName: "main",
        repoId: "repo-1",
        isMainWorktree: true,
      },
      {
        id: "repo-1::flatworm",
        path: "/home/dev/orca/workspaces/owlgate/flatworm",
        displayName: "flatworm",
        repoId: "repo-1",
        projectId: "github:matrix7095/owlgate",
        project: "owlgate",
      },
    ]);
    expect(unified).toEqual([
      {
        path: "/home/dev/repos/owlgate",
        name: "owlgate",
        aliasPaths: ["/home/dev/orca/workspaces/owlgate/flatworm"],
      },
    ]);

    const sameName = collapseWorktreesToProjects([
      { path: "/owner-a/api", name: "api" },
      { path: "/owner-b/api", name: "api" },
    ]);
    expect(sameName).toEqual([
      { path: "/owner-a/api", name: "api (owner-a)" },
      { path: "/owner-b/api", name: "api (owner-b)" },
    ]);

    const byPrimary = collapseWorktreesToProjects(
      [
        { path: "/repos/app", name: "app" },
        { path: "/tmp/custom-child", name: "custom-child" },
      ],
      { resolvePrimaryRoot: (p) => (p === "/tmp/custom-child" ? "/repos/app" : null) },
    );
    expect(byPrimary).toEqual([
      { path: "/repos/app", name: "app", aliasPaths: ["/tmp/custom-child"] },
    ]);
  });

  it("uses the CLI worktree cache when the host has no paired workspace support", async () => {
    clearOrcaEnvCaches();
    const name = "CliFallback";
    const localOnly: HostApiBridge = {
      has: () => true, call: async () => ({ workspaces: [{ id: "local", path: "/repo", hostId: "local" }] }),
    };
    const unavailable: HostApiBridge = { has: () => false, call: async () => null };
    expect((await resolvePairedEnvViaHostApi(localOnly, name)).ok).toBe(false);
    expect(canOverlapPairedStatus(name, { hostApi: localOnly })).toBe(false);
    await listPairedEnvWorktreesAsync(name, "orca", async () => ({
      ok: true, result: { worktrees: [{ id: "ws-remote", path: "/repo", displayName: "repo" }] },
    }));
    for (const hostApi of [unavailable, localOnly]) expect(canOverlapPairedStatus(name, { hostApi })).toBe(true);
    invalidatePairedEnvRepos(name);
    expect(canOverlapPairedStatus(name, { hostApi: unavailable })).toBe(false);
    clearOrcaEnvCaches();
  });

  it("starts scoped status before discovery finishes, but waits for the default project without a target", async () => {
    for (const scope of [{ repoRoot: "/selected" }, { activeWorkspaceRepo: "/selected" }, {}]) {
      let finish!: (repos: { path: string; name: string }[]) => void;
      const calls: string[] = [];
      const snapshot = buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp", hosts: [], ...scope,
        ops: {
          listRepos: () => new Promise((resolve) => { finish = resolve; }),
          runRemote: async (_name, args) => {
            calls.push(args.at(-1)!);
            return { ok: false, output: null, error: "unavailable" };
          },
        },
      });
      await Promise.resolve();
      const early = calls.slice();
      finish([{ path: "/default", name: "default" }]);
      const snap = await snapshot;
      const known = Object.keys(scope).length > 0;
      expect(early).toEqual(known ? ["/selected"] : []);
      expect(calls).toEqual([known ? "/selected" : "/default"]);
      expect(snap.dataStale).toBe(true);
    }
    const failed = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp", hosts: [], repoRoot: "/selected",
      ops: { listRepos: async () => { throw new Error("offline"); }, runRemote: async () => ({ ok: false, output: null }) },
    });
    expect(failed.repoRoot).toBe("/selected");
    expect(failed.repos).toEqual([]);
  });

  it("F3 & F1 Case B: reconciles active child worktrees without duplicates on paired & local snapshots and binds child overrides cleanly", async () => {
    const hosts = [{ hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, envName: "Gcp", reachable: true, stale: false }];
    const baseProject = [{ path: "/repos/app", name: "app", aliasPaths: ["/worktrees/app/fix"] }];
    const mkStatus = (repoLayer: string | null) => ({
      ok: true as const,
      output: {
        schema_version: 1 as const,
        ok: true,
        command: "status",
        protocol_version: 1 as const,
        data: {
          cliVersion: PLUGIN_VERSION,
          presence: "online",
          paused: false,
          reviewers: [],
          oracles: [],
          policy: {
            ok: true,
            source: repoLayer ? "repo" : "global",
            path: repoLayer ?? "/home/dev/.config/owlgate/policy.yaml",
            layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: repoLayer },
            hashes: { global: "h1", repo: repoLayer ? "h2" : null },
            policy: {
              version: 1,
              roles: {
                oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
                reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
              },
              cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
              rules: [{ default: null, then: { action: "review" } }],
            },
          },
        },
      },
    });

    const snapInherited = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/worktrees/app/fix",
      ops: {
        listRepos: async () => baseProject,
        runRemote: async () => mkStatus("/repos/app/.owlgate/policy.yaml"),
      },
    });
    expect(snapInherited.repos).toEqual([
      { path: "/repos/app", name: "app", aliasPaths: ["/worktrees/app/fix"], hasOverride: true },
    ]);

    const snapChildOwned = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/worktrees/app/fix",
      ops: {
        listRepos: async () => baseProject,
        runRemote: async () => mkStatus("/worktrees/app/fix/.owlgate/policy.yaml"),
      },
    });
    expect(snapChildOwned.repos).toEqual([
      { path: "/worktrees/app/fix", name: "app", aliasPaths: ["/repos/app"], hasOverride: true },
    ]);

    const withStandalone = reconcileActiveRepoIntoProjects(baseProject, "/other/standalone", {
      activeRepoOverride: false,
    });
    expect(withStandalone.map((r) => ({ name: r.name, path: r.path }))).toEqual([
      { name: "standalone", path: "/other/standalone" },
      { name: "app", path: "/repos/app" },
    ]);

    const dir = mkdtempSync(join(tmpdir(), "owlgate-f1-case-b-"));
    try {
      const primary = join(dir, "app");
      const child = join(dir, "app-child");
      mkdirSync(primary, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: primary, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: primary });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: primary });
      writeFileSync(join(primary, "README.md"), "# app\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: primary });
      execFileSync("git", ["commit", "-m", "init"], { cwd: primary, stdio: "ignore" });
      execFileSync("git", ["worktree", "add", "-b", "feat/child", child], { cwd: primary, stdio: "ignore" });
      const realPrimary = realpathSync.native(primary);
      const realChild = realpathSync.native(child);
      mkdirSync(join(realPrimary, ".owlgate"), { recursive: true });
      mkdirSync(join(realChild, ".owlgate"), { recursive: true });
      writeFileSync(join(realPrimary, ".owlgate", "policy.yaml"), "review:\n  max_rounds: 9\n", "utf8");
      writeFileSync(join(realChild, ".owlgate", "policy.yaml"), "review:\n  max_rounds: 4\n", "utf8");

      const fake = createFakeOrca({
        workspaces: [{ id: "ws-child", path: realChild }],
        activeWorkspaceId: "ws-child",
      });
      const origCall = fake.api.host.call;
      fake.api.host.call = async (method, params) => {
        if (method === "project.list") {
          return {
            projects: [{ id: "github:u/app", name: "app", kind: "git", hostId: "local", path: realPrimary }],
            truncated: false,
          };
        }
        return origCall(method, params);
      };
      const localSnap = await buildV1PanelSnapshot(fake.api, {
        v1DbPath: join(dir, "owlgate.v1.sqlite"),
        repoRoot: realChild,
      });
      expect(localSnap.repos).toHaveLength(1);
      expect(localSnap.repos[0]!.path).toBe(realChild);
      expect(localSnap.repos[0]!.aliasPaths).toContain(realPrimary);
      expect(localSnap.repos[0]!.hasOverride).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("omits a comparison without a base and counts changes against origin/HEAD locally", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-snapshot-base-"));
    const repoRoot = join(dir, "checkout");
    const fake = createFakeOrca({});
    const snapshot = () => buildV1PanelSnapshot(fake.api, { repoRoot, v1DbPath: join(dir, "db.sqlite") });
    try {
      execFileSync("git", ["init", "-b", "feature", repoRoot], { stdio: "ignore" });
      const git = (...args: string[]) => execFileSync("git", args, { cwd: repoRoot, stdio: "ignore" });
      git("config", "user.email", "test@example.com");
      git("config", "user.name", "Test");
      git("commit", "--allow-empty", "-m", "init");
      expect((await snapshot()).worktreeDiff).toBeUndefined();
      git("update-ref", "refs/remotes/origin/trunk", "HEAD");
      git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
      expect((await snapshot()).worktreeDiff?.scope).toBe("clean");
      writeFileSync(join(repoRoot, "a.txt"), "a\n");
      git("add", ".");
      git("commit", "-m", "add file");
      expect((await snapshot()).worktreeDiff).toMatchObject({ scope: "branch", files: 1, added: 1 });
      git("symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
      git("branch", "main", "HEAD~1");
      git("tag", "main", "HEAD");
      expect((await snapshot()).worktreeDiff).toMatchObject({ scope: "branch", files: 1, added: 1 });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("F4: authoritative project.list returning only hidden projects does not fall back to workspace.list, while Host API <1.7 falls back", async () => {
    clearOrcaEnvCaches();
    let workspaceListCalls = 0;
    const allHiddenHostApi: HostApiBridge = {
      has: (m) => m === "project.list" || m === "workspace.list",
      call: async (method) => {
        if (method === "project.list") {
          return {
            projects: [
              { id: "github:u/secret", name: "secret", kind: "git", hostId: "runtime:rt-gcp", path: "/remote/secret", hidden: true },
            ],
            truncated: false,
          };
        }
        if (method === "workspace.list") {
          workspaceListCalls += 1;
          return { workspaces: [{ id: "w1", hostId: "runtime:rt-gcp", path: "/remote/secret", projectId: "github:u/secret" }] };
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const pairedHiddenMeta = await listPairedEnvReposWithMetaAsync("Gcp", "orca", async () => ({}), {
      hostApi: allHiddenHostApi,
      runtimeId: "rt-gcp",
    });
    expect(pairedHiddenMeta.repos).toEqual([]);
    expect(pairedHiddenMeta.hiddenPaths).toContain("/remote/secret");
    expect(workspaceListCalls).toBeLessThanOrEqual(1);

    const dir = mkdtempSync(join(tmpdir(), "owlgate-f4-hidden-"));
    try {
      const fake = createFakeOrca({
        workspaces: [{ id: "ws-secret", path: "/local/secret" }],
        activeWorkspaceId: "ws-secret",
      });
      const origCall = fake.api.host.call;
      fake.api.host.call = async (method, params) => {
        if (method === "project.list") {
          return {
            projects: [{ id: "github:u/secret", name: "secret", kind: "git", hostId: "local", path: "/local/secret", hidden: true }],
            truncated: false,
          };
        }
        if (method === "workspace.list") {
          return { workspaces: [{ id: "ws-secret", path: "/local/secret", projectId: "github:u/secret" }] };
        }
        return origCall(method, params);
      };
      const hiddenSnap = await buildV1PanelSnapshot(fake.api, {
        v1DbPath: join(dir, "owlgate.v1.sqlite"),
        repoRoot: "/local/secret",
      });
      expect(hiddenSnap.repos).toEqual([]);

      fake.api.host.has = (m) => m !== "project.list";
      fake.api.host.call = async (method, params) => {
        if (method === "workspace.list") {
          return {
            workspaces: [
              { id: "ws-a", path: "/home/dev/orca/workspaces/demo/wt-1", project: "demo", projectId: "github:u/demo" },
              { id: "ws-b", path: "/home/dev/demo", project: "demo", projectId: "github:u/demo" },
            ],
          };
        }
        return origCall(method, params);
      };
      const legacySnap = await buildV1PanelSnapshot(fake.api, {
        v1DbPath: join(dir, "owlgate.v1.sqlite"),
        repoRoot: "/home/dev/orca/workspaces/demo/wt-1",
      });
      expect(legacySnap.repos.map((r) => ({ name: r.name, path: r.path }))).toEqual([
        { name: "demo", path: "/home/dev/demo" },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("F4/F5/F6/F7/F8 (rev-113f247c): isolates paired aliases per host on cold/warm cache, excludes hidden scopes incl. Windows, prefers confirmed primary & repoId/isMainWorktree, keeps projects/<owner> separate, and preserves invalid child ownership", async () => {
    clearOrcaEnvCaches();
    const multiHostApi: HostApiBridge = {
      has: (m) => m === "project.list" || m === "workspace.list",
      call: async (method) => {
        if (method === "project.list") {
          return {
            projects: [
              { id: "github:u/app", name: "app", kind: "git", hostId: "runtime:rt-gcp", path: "/repos/app" },
              { id: "github:u/app", name: "app", kind: "git", hostId: "local", path: "/local/app" },
              { id: "github:u/secret", name: "secret", kind: "git", hostId: "runtime:rt-gcp", path: "/remote/secret", hidden: true },
            ],
            truncated: false,
          };
        }
        if (method === "workspace.list") {
          return {
            workspaces: [
              { id: "ws-local", hostId: "local", path: "/local/unrelated", project: "app", projectId: "github:u/app" },
              { id: "ws-gcp-1", hostId: "runtime:rt-gcp", path: "/branches/feature", project: "app", projectId: "github:u/app" },
              { id: "ws-gcp-secret", hostId: "runtime:rt-gcp", path: "/remote/secret-wt", project: "secret", projectId: "github:u/secret" },
            ],
          };
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const coldMeta = await listPairedEnvReposWithMetaAsync("Gcp", "orca", async () => ({}), {
      hostApi: multiHostApi,
      runtimeId: "rt-gcp",
    });
    expect(coldMeta.repos).toEqual([
      { path: "/repos/app", name: "app", aliasPaths: ["/branches/feature"] },
    ]);
    expect(coldMeta.hiddenPaths).toEqual(expect.arrayContaining(["/remote/secret", "/remote/secret-wt"]));
    const warmMeta = await listPairedEnvReposWithMetaAsync("Gcp", "orca", async () => ({}), {
      hostApi: multiHostApi,
      runtimeId: "rt-gcp",
    });
    expect(warmMeta.repos).toEqual([
      { path: "/repos/app", name: "app", aliasPaths: ["/branches/feature"] },
    ]);

    const hosts = [{ hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, envName: "Gcp", reachable: true, stale: false }];
    const okPolicyData = {
      ok: true,
      source: "repo",
      path: "/repos/app/.owlgate/policy.yaml",
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/repos/app/.owlgate/policy.yaml" },
      hashes: { global: "hg", repo: "hr" },
      policy: {
        version: 1,
        roles: {
          oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
          reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        },
        cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        rules: [{ default: null, then: { action: "review" } }],
      },
    };
    const mkStatusRes = (policyObj: Record<string, unknown>) => ({
      ok: true as const,
      output: {
        schema_version: 1 as const,
        ok: true,
        command: "status",
        protocol_version: 1 as const,
        data: { cliVersion: PLUGIN_VERSION, presence: "online", paused: false, reviewers: [], oracles: [], policy: policyObj },
      },
    });

    clearOrcaEnvCaches();
    const pairedSnap = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/branches/feature",
      ops: {
        hostApi: multiHostApi,
        resolveRuntimeId: () => "rt-gcp",
        runRemote: async () => mkStatusRes(okPolicyData),
      },
    });
    expect(pairedSnap.repos).toEqual([
      { path: "/repos/app", name: "app", aliasPaths: ["/branches/feature"], hasOverride: true },
    ]);

    clearOrcaEnvCaches();
    const hiddenOnlyApi: HostApiBridge = {
      has: (m) => m === "project.list" || m === "workspace.list",
      call: async (method) => {
        if (method === "project.list") {
          return {
            projects: [{ id: "github:u/secret", name: "secret", kind: "git", hostId: "runtime:rt-gcp", path: "/remote/secret", hidden: true }],
          };
        }
        if (method === "workspace.list") {
          return {
            workspaces: [{ id: "ws-sec", hostId: "runtime:rt-gcp", path: "/remote/secret-wt", projectId: "github:u/secret" }],
          };
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const pairedHiddenActive = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/remote/secret-wt",
      ops: {
        hostApi: hiddenOnlyApi,
        resolveRuntimeId: () => "rt-gcp",
        runRemote: async () => mkStatusRes(okPolicyData),
      },
    });
    expect(pairedHiddenActive.repos).toEqual([]);
    expect(pairedHiddenActive.hiddenRepoPaths).toEqual(expect.arrayContaining(["/remote/secret", "/remote/secret-wt"]));

    const pairedVisibleStandalone = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/remote/standalone",
      ops: {
        hostApi: hiddenOnlyApi,
        resolveRuntimeId: () => "rt-gcp",
        runRemote: async () => mkStatusRes(okPolicyData),
      },
    });
    expect(pairedVisibleStandalone.repos.map((r) => r.path)).toEqual(["/remote/standalone"]);

    clearOrcaEnvCaches();
    const opaqueHiddenApi: HostApiBridge = {
      has: (m) => m === "project.list" || m === "workspace.list",
      call: async (method) => {
        if (method === "project.list") {
          return {
            projects: [{ id: "github:u/app", name: "app", kind: "git", hostId: "runtime:rt-gcp", path: "/repos/app", hidden: true }],
          };
        }
        if (method === "workspace.list") {
          return {
            workspaces: [{ id: "ws-opaque-fix", hostId: "runtime:rt-gcp", path: "/worktrees/app/fix" }],
          };
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const pairedOpaqueHiddenChild = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/worktrees/app/fix",
      ops: {
        hostApi: opaqueHiddenApi,
        resolveRuntimeId: () => "rt-gcp",
        runRemote: async () => mkStatusRes(okPolicyData),
      },
    });
    expect(pairedOpaqueHiddenChild.repos).toEqual([]);
    expect(pairedOpaqueHiddenChild.hiddenRepoPaths).toEqual(
      expect.arrayContaining(["/repos/app", "/worktrees/app/fix"]),
    );

    const pairedOpaqueUnrelated = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/other/unrelated",
      ops: {
        hostApi: opaqueHiddenApi,
        resolveRuntimeId: () => "rt-gcp",
        runRemote: async () =>
          mkStatusRes({
            ...okPolicyData,
            source: "global",
            path: "/home/dev/.config/owlgate/policy.yaml",
            layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null },
          }),
      },
    });
    expect(pairedOpaqueUnrelated.repos.map((r) => r.path)).toEqual(["/other/unrelated"]);

    clearOrcaEnvCaches();
    const nestedVisibleApi: HostApiBridge = {
      has: (m) => m === "project.list" || m === "workspace.list",
      call: async (method) => {
        if (method === "project.list") {
          return {
            projects: [
              { id: "folder:/repos/team", name: "team", kind: "folder", hostId: "runtime:rt-gcp", path: "/repos/team", hidden: true },
              { id: "github:u/api", name: "api", kind: "git", hostId: "runtime:rt-gcp", path: "/repos/team/api" },
            ],
          };
        }
        if (method === "workspace.list") {
          return {
            workspaces: [{ id: "ws-api", hostId: "runtime:rt-gcp", path: "/repos/team/api", projectId: "github:u/api" }],
          };
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const nestedVisibleSnap = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/repos/team/api",
      ops: {
        hostApi: nestedVisibleApi,
        resolveRuntimeId: () => "rt-gcp",
        runRemote: async () =>
          mkStatusRes({
            ...okPolicyData,
            source: "repo",
            path: "/repos/team/api/.owlgate/policy.yaml",
            layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/repos/team/api/.owlgate/policy.yaml" },
          }),
      },
    });
    expect(nestedVisibleSnap.repos).toEqual([
      { path: "/repos/team/api", name: "api", hasOverride: true },
    ]);
    expect(nestedVisibleSnap.hiddenRepoPaths).toEqual(["/repos/team"]);

    clearOrcaEnvCaches();
    const uncHiddenApi: HostApiBridge = {
      has: (m) => m === "project.list" || m === "workspace.list",
      call: async (method) => {
        if (method === "project.list") {
          return {
            projects: [
              { id: "unc:/fs/projects/team", name: "team", kind: "git", hostId: "runtime:rt-win", path: "\\\\fs\\projects\\team", hidden: true },
            ],
          };
        }
        if (method === "workspace.list") {
          return {
            workspaces: [{ id: "ws-unc-child", hostId: "runtime:rt-win", path: "\\\\fs\\worktrees\\team\\fix" }],
          };
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const uncHiddenSnap = await buildPairedEnvSnapshot("WinBox", {
      hostId: "env:WinBox",
      hosts: [{ hostId: "env:WinBox", label: "WinBox", kind: "environment" as const, reachable: true, stale: false }],
      repoRoot: "\\\\fs\\worktrees\\team\\fix",
      ops: {
        hostApi: uncHiddenApi,
        resolveRuntimeId: () => "rt-win",
        runRemote: async () =>
          mkStatusRes({
            ...okPolicyData,
            source: "repo",
            path: "\\\\fs\\projects\\team\\.owlgate\\policy.yaml",
            layers: {
              global: "C:\\Users\\dev\\AppData\\Roaming\\owlgate\\policy.yaml",
              repo: "\\\\fs\\projects\\team\\.owlgate\\policy.yaml",
            },
          }),
      },
    });
    expect(uncHiddenSnap.repos).toEqual([]);
    expect(uncHiddenSnap.hiddenRepoPaths).toEqual(
      expect.arrayContaining(["\\\\fs\\projects\\team", "\\\\fs\\worktrees\\team\\fix"]),
    );

    const winDir = mkdtempSync(join(tmpdir(), "owlgate-f5-win-"));
    try {
      const fakeWin = createFakeOrca({ workspaces: [{ id: "ws-w", path: "c:/repos/secret" }], activeWorkspaceId: "ws-w" });
      const origWinCall = fakeWin.api.host.call;
      fakeWin.api.host.call = async (method, params) => {
        if (method === "project.list") {
          return { projects: [{ id: "p-win", name: "Secret", hostId: "local", path: "C:\\Repos\\Secret", hidden: true }] };
        }
        if (method === "workspace.list") {
          return { workspaces: [{ id: "ws-w", path: "c:/repos/secret", projectId: "p-win" }] };
        }
        return origWinCall(method, params);
      };
      const winSnap = await buildV1PanelSnapshot(fakeWin.api, {
        v1DbPath: join(winDir, "owlgate.v1.sqlite"),
        repoRoot: "c:/repos/secret",
      });
      expect(winSnap.repos).toEqual([]);
      expect(winSnap.hiddenRepoPaths).toContain("C:\\Repos\\Secret");
    } finally {
      rmSync(winDir, { recursive: true, force: true });
    }

    const primaryWins = collapseWorktreesToProjects(
      [
        { path: "/tmp/f", name: "f" },
        { path: "/home/dev/source/app", name: "app" },
      ],
      { resolvePrimaryRoot: (p) => (p === "/tmp/f" ? "/home/dev/source/app" : null) },
    );
    expect(primaryWins).toEqual([
      { path: "/home/dev/source/app", name: "app", aliasPaths: ["/tmp/f"] },
    ]);

    const mixedForward = collapseWorktreesToProjects(
      [
        { id: "ws-main", path: "/home/dev/source/app", projectId: "P", project: "app" },
        { id: "ws-opaque", path: "/branches/feature" },
      ],
      { resolvePrimaryRoot: (p) => (p === "/branches/feature" ? "/home/dev/source/app" : null) },
    );
    expect(mixedForward).toEqual([
      { path: "/home/dev/source/app", name: "app", aliasPaths: ["/branches/feature"] },
    ]);
    const mixedReverse = collapseWorktreesToProjects(
      [
        { id: "ws-opaque", path: "/branches/feature" },
        { id: "ws-main", path: "/home/dev/source/app", projectId: "P", project: "app" },
      ],
      { resolvePrimaryRoot: (p) => (p === "/branches/feature" ? "/home/dev/source/app" : null) },
    );
    expect(mixedReverse).toEqual([
      { path: "/home/dev/source/app", name: "app", aliasPaths: ["/branches/feature"] },
    ]);

    clearOrcaEnvCaches();
    const opaquePairedApi: HostApiBridge = {
      has: (m) => m === "workspace.list",
      call: async () => ({
        workspaces: [
          { id: "opaque-child", hostId: "runtime:rt-gcp", path: "/tmp/c", repoId: "repo-99", name: "c" },
          { id: "opaque-main", hostId: "runtime:rt-gcp", path: "/home/dev/source/long-app", repoId: "repo-99", isMainWorktree: true, repoName: "long-app" },
        ],
      }),
    };
    const opaqueResolved = await resolvePairedEnvViaHostApi(opaquePairedApi, "Gcp", undefined, 10_000, { runtimeId: "rt-gcp" });
    expect(opaqueResolved.ok).toBe(true);
    if (opaqueResolved.ok) {
      expect(opaqueResolved.wt.repos).toEqual([
        { path: "/home/dev/source/long-app", name: "long-app", aliasPaths: ["/tmp/c"] },
      ]);
    }

    const opaqueDir = mkdtempSync(join(tmpdir(), "owlgate-f6-opaque-"));
    try {
      const fakeOp = createFakeOrca({ workspaces: [{ id: "opaque-child", path: "/tmp/c" }], activeWorkspaceId: "opaque-child" });
      fakeOp.api.host.has = (m) => m !== "project.list";
      const origOp = fakeOp.api.host.call;
      fakeOp.api.host.call = async (method, params) => {
        if (method === "workspace.list") {
          return {
            workspaces: [
              { id: "opaque-child", path: "/tmp/c", repoId: "repo-99", name: "c" },
              { id: "opaque-main", path: "/home/dev/source/long-app", repoId: "repo-99", isMainWorktree: true, repoName: "long-app" },
            ],
          };
        }
        return origOp(method, params);
      };
      const opSnap = await buildV1PanelSnapshot(fakeOp.api, {
        v1DbPath: join(opaqueDir, "owlgate.v1.sqlite"),
        repoRoot: "/tmp/c",
      });
      expect(opSnap.repos.map((r) => ({ name: r.name, path: r.path, aliasPaths: r.aliasPaths }))).toEqual([
        { name: "long-app", path: "/home/dev/source/long-app", aliasPaths: ["/tmp/c"] },
      ]);
    } finally {
      rmSync(opaqueDir, { recursive: true, force: true });
    }

    expect(
      collapseWorktreesToProjects([
        { path: "/projects/team/api", name: "api" },
        { path: "/projects/team/web", name: "web" },
      ]),
    ).toEqual([
      { path: "/projects/team/api", name: "api" },
      { path: "/projects/team/web", name: "web" },
    ]);
    expect(
      collapseWorktreesToProjects([
        { path: "/workspaces/team/wt-1", name: "wt-1" },
        { path: "/workspaces/team/wt-2", name: "wt-2" },
      ]),
    ).toEqual([
      { path: "/workspaces/team/wt-1", name: "team", aliasPaths: ["/workspaces/team/wt-2"] },
    ]);

    const baseProjectsF8 = [{ path: "/repos/app", name: "app", aliasPaths: ["/worktrees/app/feat"] }];
    const snapInvalidChild = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/worktrees/app/feat",
      ops: {
        listRepos: async () => baseProjectsF8,
        runRemote: async () =>
          mkStatusRes({
            ok: false,
            source: "repo",
            path: "/worktrees/app/feat/.owlgate/policy.yaml",
            error: "Invalid YAML in /worktrees/app/feat/.owlgate/policy.yaml",
          }),
      },
    });
    expect(snapInvalidChild.repos).toEqual([
      { path: "/worktrees/app/feat", name: "app", aliasPaths: ["/repos/app"], hasOverride: true },
    ]);
    expect(snapInvalidChild.policy.source).toBe("error");
    expect(snapInvalidChild.policy.path).toBe("/worktrees/app/feat/.owlgate/policy.yaml");

    const snapLegacyErr = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/worktrees/app/feat",
      ops: {
        listRepos: async () => baseProjectsF8,
        runRemote: async () =>
          mkStatusRes({
            ok: false,
            error: "Legacy policy error without ownership metadata",
          }),
      },
    });
    expect(snapLegacyErr.repos).toEqual([
      { path: "/repos/app", name: "app", aliasPaths: ["/worktrees/app/feat"] },
    ]);
  });

  it("F3 & F4 (rev-6eab46d9): resolves opaque paired worktree buckets & CLI setup aliases, and filters non-Git kind=folder projects across local, paired, and CLI discovery", async () => {
    const hosts = [{ hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, reachable: true, stale: false }];
    const baseOkPol = {
      ok: true,
      source: "global",
      path: "/home/dev/.config/owlgate/policy.yaml",
      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null as string | null },
      hashes: { global: "hg", repo: null as string | null },
      policy: {
        version: 1,
        roles: {
          oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
          reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        },
        cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        rules: [{ default: null, then: { action: "review" } }],
      },
    };
    const mkStatus = (policyObj: Record<string, unknown>, extraData: Record<string, unknown> = {}) => ({
      ok: true as const,
      output: {
        schema_version: 1 as const,
        ok: true,
        command: "status",
        protocol_version: 1 as const,
        data: { cliVersion: PLUGIN_VERSION, presence: "online", paused: false, reviewers: [], oracles: [], policy: policyObj, ...extraData },
      },
    });

    clearOrcaEnvCaches();
    const bucketApi: HostApiBridge = {
      has: (m) => m === "project.list" || m === "workspace.list",
      call: async (method) => {
        if (method === "project.list") {
          return {
            projects: [
              { id: "github:u/secret", name: "secret", kind: "git", hostId: "runtime:rt-gcp", path: "/repos/secret", hidden: true },
              { id: "github:u/api", name: "api", kind: "git", hostId: "runtime:rt-gcp", path: "/repos/api" },
              { id: "github:a/dup", name: "dup", kind: "git", hostId: "runtime:rt-gcp", path: "/owner-a/dup" },
              { id: "github:b/dup", name: "dup", kind: "git", hostId: "runtime:rt-gcp", path: "/owner-b/dup" },
            ],
          };
        }
        if (method === "workspace.list") {
          return {
            workspaces: [
              { id: "opaque-1", hostId: "runtime:rt-gcp", path: "/worktrees/secret/fix" },
              { id: "opaque-2", hostId: "runtime:rt-gcp", path: "/worktrees/api/prior" },
              { id: "opaque-3", hostId: "runtime:rt-gcp", path: "/worktrees/dup/wt" },
            ],
          };
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const hiddenWithChildPol = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/worktrees/secret/fix",
      ops: {
        hostApi: bucketApi,
        resolveRuntimeId: () => "rt-gcp",
        runRemote: async () =>
          mkStatus({
            ...baseOkPol,
            source: "repo",
            path: "/worktrees/secret/fix/.owlgate/policy.yaml",
            layers: { ...baseOkPol.layers, repo: "/worktrees/secret/fix/.owlgate/policy.yaml" },
          }),
      },
    });
    expect(hiddenWithChildPol.repos.map((r) => r.path)).not.toContain("/worktrees/secret/fix");
    expect(hiddenWithChildPol.hiddenRepoPaths).toEqual(
      expect.arrayContaining(["/repos/secret", "/worktrees/secret/fix"]),
    );

    const hiddenNoPol = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/worktrees/secret/fix",
      ops: {
        hostApi: bucketApi,
        resolveRuntimeId: () => "rt-gcp",
        runRemote: async () => mkStatus(baseOkPol),
      },
    });
    expect(hiddenNoPol.repos.map((r) => r.path)).not.toContain("/worktrees/secret/fix");
    expect(hiddenNoPol.hiddenRepoPaths).toEqual(
      expect.arrayContaining(["/repos/secret", "/worktrees/secret/fix"]),
    );

    const visibleApiSnap = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/repos/api",
      ops: {
        hostApi: bucketApi,
        resolveRuntimeId: () => "rt-gcp",
        runRemote: async () => mkStatus(baseOkPol),
      },
    });
    const apiOpt = visibleApiSnap.repos.find((r) => r.path === "/repos/api");
    expect(apiOpt?.aliasPaths).toContain("/worktrees/api/prior");
    expect(visibleApiSnap.repos.filter((r) => r.name.startsWith("dup")).every((r) => !r.aliasPaths?.includes("/worktrees/dup/wt"))).toBe(true);

    const unrelatedSnap = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/other/standalone",
      ops: {
        hostApi: bucketApi,
        resolveRuntimeId: () => "rt-gcp",
        runRemote: async () => mkStatus(baseOkPol),
      },
    });
    expect(unrelatedSnap.repos.map((r) => r.path)).toContain("/other/standalone");

    clearOrcaEnvCaches();
    const cliMeta = await listPairedEnvReposWithMetaAsync("Gcp", "orca", async (_bin, args) => {
      if (args[0] === "project" && args[1] === "setups") {
        return {
          ok: true,
          result: {
            setups: [
              { id: "s-git", projectId: "github:u/api", hostId: "local", path: "/repos/api", displayName: "api", kind: "git", setupState: "ready" },
              { id: "s-folder", projectId: "folder:/tmp/notes", hostId: "local", path: "/tmp/notes", displayName: "notes", kind: "folder", setupState: "ready" },
            ],
          },
        };
      }
      if (args[0] === "worktree" && args[1] === "list") {
        return {
          ok: true,
          result: {
            worktrees: [
              { id: "wt-m", path: "/repos/api", project: "api", projectId: "github:u/api", isMainWorktree: true },
              { id: "wt-c", path: "/worktrees/api/prior", project: "api", projectId: "github:u/api" },
            ],
          },
        };
      }
      throw new Error(`unexpected ${args.join(" ")}`);
    });
    expect(cliMeta.repos).toEqual([
      { path: "/repos/api", name: "api", aliasPaths: ["/worktrees/api/prior"] },
    ]);
    expect(cliMeta.hiddenPaths).toContain("/tmp/notes");

    const dir = mkdtempSync(join(tmpdir(), "owlgate-f4-folders-"));
    try {
      const outsideFolder = join(dir, "plain-notes");
      const gitRepo = join(dir, "real-git");
      const nestedFolder = join(gitRepo, "packages", "docs-folder");
      mkdirSync(outsideFolder, { recursive: true });
      mkdirSync(nestedFolder, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: gitRepo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: gitRepo });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: gitRepo });
      writeFileSync(join(gitRepo, "README.md"), "# real\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: gitRepo });
      execFileSync("git", ["commit", "-m", "init"], { cwd: gitRepo, stdio: "ignore" });
      const realGit = realpathSync.native(gitRepo);
      const realOutside = realpathSync.native(outsideFolder);
      const realNested = realpathSync.native(nestedFolder);

      const fakeLocal = createFakeOrca({
        workspaces: [
          { id: "ws-out", path: realOutside },
          { id: "ws-nest", path: realNested },
          { id: "ws-git", path: realGit },
        ],
        activeWorkspaceId: "ws-nest",
      });
      const origCall = fakeLocal.api.host.call;
      fakeLocal.api.host.call = async (method, params) => {
        if (method === "project.list") {
          return {
            projects: [
              { id: "folder:out", name: "plain-notes", kind: "folder", hostId: "local", path: realOutside },
              { id: "folder:nest", name: "docs-folder", kind: "folder", hostId: "local", path: realNested },
              { id: "github:u/real-git", name: "real-git", kind: "git", hostId: "local", path: realGit },
            ],
          };
        }
        return origCall(method, params);
      };
      const snapWithNestedActive = await buildV1PanelSnapshot(fakeLocal.api, {
        v1DbPath: join(dir, "owlgate.v1.sqlite"),
        repoRoot: realNested,
      });
      expect(snapWithNestedActive.repos.map((r) => r.path)).toEqual([realGit]);
      expect(snapWithNestedActive.hiddenRepoPaths).toEqual(expect.arrayContaining([realOutside, realNested]));

      const snapWithOutsideActive = await buildV1PanelSnapshot(fakeLocal.api, {
        v1DbPath: join(dir, "owlgate.v1.sqlite"),
        repoRoot: realOutside,
      });
      expect(snapWithOutsideActive.repos.map((r) => r.path)).toEqual([realGit]);
      expect(snapWithOutsideActive.hiddenRepoPaths).toEqual(expect.arrayContaining([realOutside, realNested]));

      clearOrcaEnvCaches();
      const pairedFolderApi: HostApiBridge = {
        has: (m) => m === "project.list" || m === "workspace.list",
        call: async (method) => {
          if (method === "project.list") {
            return {
              projects: [
                { id: "folder:tmp", name: "notes", kind: "folder", hostId: "runtime:rt-gcp", path: "/tmp/notes" },
                { id: "folder:sub", name: "subdir", kind: "folder", hostId: "runtime:rt-gcp", path: "/repos/git-app/subdir" },
                { id: "github:u/git-app", name: "git-app", kind: "git", hostId: "runtime:rt-gcp", path: "/repos/git-app" },
              ],
            };
          }
          if (method === "workspace.list") return { workspaces: [] };
          throw new Error(`unexpected ${method}`);
        },
      };
      const pairedOutsideSnap = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts,
        repoRoot: "/tmp/notes",
        ops: {
          hostApi: pairedFolderApi,
          resolveRuntimeId: () => "rt-gcp",
          runRemote: async () => mkStatus(baseOkPol, { repoRoot: null }),
        },
      });
      expect(pairedOutsideSnap.repos.map((r) => r.path)).toEqual(["/repos/git-app"]);
      expect(pairedOutsideSnap.hiddenRepoPaths).toEqual(expect.arrayContaining(["/tmp/notes", "/repos/git-app/subdir"]));

      const pairedNestedSnap = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts,
        repoRoot: "/repos/git-app/subdir",
        ops: {
          hostApi: pairedFolderApi,
          resolveRuntimeId: () => "rt-gcp",
          runRemote: async () => mkStatus(baseOkPol, { repoRoot: "/repos/git-app" }),
        },
      });
      expect(pairedNestedSnap.repos.map((r) => r.path)).toEqual(["/repos/git-app"]);
      expect(pairedNestedSnap.hiddenRepoPaths).toEqual(expect.arrayContaining(["/tmp/notes", "/repos/git-app/subdir"]));

      clearOrcaEnvCaches();
      const hiddenCliMeta = await listPairedEnvReposWithMetaAsync("Gcp", "orca", async (_bin, args) => {
        if (args[0] === "project" && args[1] === "setups") {
          return {
            ok: true,
            result: {
              setups: [
                { id: "s-hid", projectId: "github:u/secret", hostId: "local", path: "/repos/secret", displayName: "secret", kind: "git", hidden: true, setupState: "ready" },
              ],
            },
          };
        }
        if (args[0] === "worktree" && args[1] === "list") {
          return {
            ok: true,
            result: {
              worktrees: [
                { id: "wt-s1", path: "/worktrees/secret/fix", project: "secret", projectId: "github:u/secret" },
              ],
            },
          };
        }
        throw new Error(`unexpected ${args.join(" ")}`);
      });
      expect(hiddenCliMeta.repos).toEqual([]);
      expect(hiddenCliMeta.hiddenPaths).toEqual(expect.arrayContaining(["/repos/secret", "/worktrees/secret/fix"]));
      const hiddenCliReconciled = reconcileActiveRepoIntoProjects(hiddenCliMeta.repos, "/worktrees/secret/fix", {
        activePolicyRepoPath: "/worktrees/secret/fix/.owlgate/policy.yaml",
        activeRepoOverride: true,
        hiddenPaths: new Set(hiddenCliMeta.hiddenPaths),
      });
      expect(hiddenCliReconciled).toEqual([]);

      clearOrcaEnvCaches();
      const visibleHiddenDupApi: HostApiBridge = {
        has: (m) => m === "project.list" || m === "workspace.list",
        call: async (method) => {
          if (method === "project.list") {
            return {
              projects: [
                { id: "github:org-a/dup", name: "dup", kind: "git", hostId: "runtime:rt-gcp", path: "/repos/org-a/dup" },
                { id: "github:org-b/dup", name: "dup", kind: "git", hostId: "runtime:rt-gcp", path: "/repos/org-b/dup", hidden: true },
              ],
            };
          }
          if (method === "workspace.list") {
            return {
              workspaces: [{ id: "opaque-dup", hostId: "runtime:rt-gcp", path: "/worktrees/dup/fix" }],
            };
          }
          throw new Error(`unexpected ${method}`);
        },
      };
      const dupSnap = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts,
        repoRoot: "/worktrees/dup/fix",
        ops: {
          hostApi: visibleHiddenDupApi,
          resolveRuntimeId: () => "rt-gcp",
          runRemote: async () =>
            mkStatus({
              ...baseOkPol,
              source: "repo",
              path: "/worktrees/dup/fix/.owlgate/policy.yaml",
              layers: { ...baseOkPol.layers, repo: "/worktrees/dup/fix/.owlgate/policy.yaml" },
            }),
        },
      });
      expect(dupSnap.repos.find((r) => r.name === "dup")?.path).toBe("/repos/org-a/dup");

      clearOrcaEnvCaches();
      const wsOnlyApi: HostApiBridge = {
        has: (m) => m === "workspace.list",
        call: async () => ({
          workspaces: [
            { id: "w-git", hostId: "runtime:rt-gcp", path: realGit, name: "real-git" },
            { id: "w-nest", hostId: "runtime:rt-gcp", path: realNested, name: "docs-folder" },
            { id: "w-out", hostId: "runtime:rt-gcp", path: realOutside, name: "plain-notes" },
          ],
        }),
      };
      const cliEnv = {
        OWLGATE_GLOBAL_POLICY_PATH: join(dir, "global.yaml"),
        OWLGATE_V1_DB_PATH: join(dir, "cli.v1.sqlite"),
      };
      const runRealRemote = async (_env: string, args: readonly string[]) => {
        const res = await runCli([...args, "--json"], { cwd: dir, env: cliEnv });
        return { ok: res.exitCode === 0, output: res.output, ...(res.output.error ? { error: res.output.error.message } : {}) };
      };
      for (const activeCand of [realGit, realNested, realOutside]) {
        clearOrcaEnvCaches();
        const wsFallbackSnap = await buildPairedEnvSnapshot("Gcp", {
          hostId: "env:Gcp",
          hosts,
          repoRoot: activeCand,
          ops: {
            hostApi: wsOnlyApi,
            resolveRuntimeId: () => "rt-gcp",
            runRemote: runRealRemote,
          },
        });
        expect(wsFallbackSnap.repos.map((r) => r.path)).toEqual([realGit]);
        expect(wsFallbackSnap.hiddenRepoPaths).toEqual(expect.arrayContaining([realNested, realOutside]));
      }

      const ancestorPolicyPath = join(realGit, ".owlgate", "policy.yaml");
      mkdirSync(join(realGit, ".owlgate"), { recursive: true });
      writeFileSync(ancestorPolicyPath, "review:\n  max_rounds: 6\n", "utf8");
      const beforeAncestorRaw = readFileSync(ancestorPolicyPath, "utf8");

      for (const badDir of [realNested, realOutside]) {
        const setRes = await runCli(["config", "set", "--scope", "repo", "--repo-root", badDir, "review.max_rounds", "11", "--json"], { cwd: dir, env: cliEnv });
        expect(setRes.exitCode).toBe(2);
        const unsetRes = await runCli(["config", "unset", "--scope", "repo", "--repo-root", badDir, "review.max_rounds", "--json"], { cwd: dir, env: cliEnv });
        expect(unsetRes.exitCode).toBe(2);
        const promRes = await runCli(["config", "promote", "--repo-root", badDir, "review.max_rounds", "--json"], { cwd: dir, env: cliEnv });
        expect(promRes.exitCode).toBe(2);

        expect(saveLocalScopedPolicyPatch({ scope: "repo", repoRoot: badDir, patch: { review: { max_rounds: 11 } }, env: cliEnv }).ok).toBe(false);
        expect(unsetLocalPolicyKeys({ scope: "repo", repoRoot: badDir, keys: ["review.max_rounds"], env: cliEnv }).ok).toBe(false);
        expect(promoteLocalPolicyKeys({ repoRoot: badDir, keys: ["review.max_rounds"], env: cliEnv }).ok).toBe(false);
      }
      expect(readFileSync(ancestorPolicyPath, "utf8")).toBe(beforeAncestorRaw);

      const nestedWtPath = join(realGit, ".worktrees", "feature");
      mkdirSync(join(realGit, ".worktrees"), { recursive: true });
      execFileSync("git", ["worktree", "add", "-b", "feat/nested-wt", nestedWtPath], { cwd: realGit, stdio: "ignore" });
      const realNestedWt = realpathSync.native(nestedWtPath);
      const unrelatedGit = join(dir, "other-repo");
      mkdirSync(unrelatedGit, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: unrelatedGit, stdio: "ignore" });
      const realUnrelated = realpathSync.native(unrelatedGit);

      clearOrcaEnvCaches();
      clearRemoteRootProbeCache();
      let configPathProbes = 0;
      const nestedWtWsApi: HostApiBridge = {
        has: (m) => m === "workspace.list",
        call: async () => ({
          workspaces: [
            { id: "w-unrel", hostId: "runtime:rt-gcp", path: realUnrelated, name: "other-repo" },
            { id: "w-nested-wt", hostId: "runtime:rt-gcp", path: realNestedWt, name: "feature" },
          ],
        }),
      };
      const countedRemote = async (_env: string, args: readonly string[]) => {
        if (args[0] === "config" && args[1] === "path") configPathProbes += 1;
        return runRealRemote(_env, args);
      };
      const nestedWtSnap1 = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts,
        repoRoot: realUnrelated,
        ops: { hostApi: nestedWtWsApi, resolveRuntimeId: () => "rt-gcp", runRemote: countedRemote },
      });
      expect(nestedWtSnap1.repos.map((r) => r.path)).toEqual(expect.arrayContaining([realUnrelated, realNestedWt]));
      expect(configPathProbes).toBe(1);

      clearOrcaEnvCaches();
      const nestedWtSnap2 = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts,
        repoRoot: realUnrelated,
        ops: { hostApi: nestedWtWsApi, resolveRuntimeId: () => "rt-gcp", runRemote: countedRemote },
      });
      expect(nestedWtSnap2.repos.map((r) => r.path)).toEqual(expect.arrayContaining([realUnrelated, realNestedWt]));
      expect(configPathProbes).toBe(1);

      clearOrcaEnvCaches();
      clearRemoteRootProbeCache();
      const legacyV180WsApi: HostApiBridge = {
        has: (m) => m === "workspace.list",
        call: async () => ({
          workspaces: [
            { id: "w-a", hostId: "runtime:rt-gcp", path: "/projects/another", name: "another" },
            { id: "w-docs", hostId: "runtime:rt-gcp", path: "/projects/app/docs", name: "docs" },
            { id: "w-wt", hostId: "runtime:rt-gcp", path: "/projects/app/.worktrees/feature", name: "feature" },
          ],
        }),
      };
      const legacyV180Snap = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts,
        repoRoot: "/projects/another",
        ops: {
          hostApi: legacyV180WsApi,
          resolveRuntimeId: () => "rt-gcp",
          runRemote: async (_env, args) => {
            if (args[0] === "config" && args[1] === "path") {
              const reqIdx = args.indexOf("--repo-root");
              const reqPath = reqIdx >= 0 ? args[reqIdx + 1] : "";
              const reportedRoot = reqPath === "/projects/app/docs" ? "/projects/app" : reqPath;
              return {
                ok: true as const,
                output: {
                  schema_version: 1 as const,
                  ok: true,
                  command: "config",
                  protocol_version: 1 as const,
                  data: { scope: "repo", repoRoot: reportedRoot, path: "/projects/app/.owlgate/policy.yaml", exists: true },
                },
              };
            }
            return mkStatus(baseOkPol, { repoRoot: "/projects/another" });
          },
        },
      });
      expect(legacyV180Snap.repos.map((r) => r.path)).toEqual(["/projects/another", "/projects/app/.worktrees/feature"]);
      expect(legacyV180Snap.hiddenRepoPaths).toContain("/projects/app/docs");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("F4 (rev-a9f7d146): matches unassociated custom-path child by exact effective repo policy path without merging unrelated active repos", async () => {
    const hosts = [{ hostId: "env:Gcp", label: "Gcp", kind: "environment" as const, envName: "Gcp", reachable: true, stale: false }];
    const mkStatus = (repoLayer: string, repoRoot: string) => ({
      ok: true as const,
      output: {
        schema_version: 1 as const,
        ok: true,
        command: "status",
        protocol_version: 1 as const,
        data: {
          cliVersion: PLUGIN_VERSION,
          presence: "online",
          paused: false,
          repoRoot,
          reviewers: [],
          oracles: [],
          policy: {
            ok: true,
            source: "repo",
            path: repoLayer,
            layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: repoLayer },
            hashes: { global: "hg", repo: "hr" },
            policy: {
              version: 1,
              roles: {
                oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
                reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
              },
              cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
              rules: [{ default: null, then: { action: "review" } }],
            },
          },
        },
      },
    });

    const childSnap = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/branches/fix",
      ops: {
        listRepos: async () => [{ path: "/repos/app", name: "app" }],
        runRemote: async () => mkStatus("/repos/app/.owlgate/policy.yaml", "/branches/fix"),
      },
    });
    expect(childSnap.repos).toEqual([
      { path: "/repos/app", name: "app", aliasPaths: ["/branches/fix"], hasOverride: true },
    ]);

    const unrelatedSnap = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts,
      repoRoot: "/repos/other",
      ops: {
        listRepos: async () => [{ path: "/repos/app", name: "app" }],
        runRemote: async () => mkStatus("/repos/other/.owlgate/policy.yaml", "/repos/other"),
      },
    });
    expect(unrelatedSnap.repos.map((r) => r.path)).toEqual(["/repos/other", "/repos/app"]);
  });

  it("F1 & F2 (rev-a9f7d146): separates active Orca workspace from Settings scope on local & paired hosts and rejects target-drift save/unset/promote", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-two-proj-"));
    try {
      const mkGitRepo = (name: string) => {
        const p = join(dir, name);
        mkdirSync(p, { recursive: true });
        execFileSync("git", ["init", "-b", "main"], { cwd: p, stdio: "ignore" });
        execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: p });
        execFileSync("git", ["config", "user.name", "T"], { cwd: p });
        writeFileSync(join(p, "index.ts"), "export const x = 1;\n", "utf8");
        execFileSync("git", ["add", "."], { cwd: p });
        execFileSync("git", ["commit", "-m", "init"], { cwd: p, stdio: "ignore" });
        return realpathSync.native(p);
      };

      const projAPrimary = mkGitRepo("proj-a");
      const projAChildRaw = join(dir, "branches", "a-child");
      mkdirSync(join(dir, "branches"), { recursive: true });
      execFileSync("git", ["worktree", "add", "-b", "feat/a-child", projAChildRaw], { cwd: projAPrimary, stdio: "ignore" });
      const projAChild = realpathSync.native(projAChildRaw);
      const projB = mkGitRepo("proj-b");

      const aPrimaryPol = join(projAPrimary, ".owlgate", "policy.yaml");
      const aChildPol = join(projAChild, ".owlgate", "policy.yaml");
      const bPol = join(projB, ".owlgate", "policy.yaml");
      mkdirSync(join(projAPrimary, ".owlgate"), { recursive: true });
      mkdirSync(join(projAChild, ".owlgate"), { recursive: true });
      mkdirSync(join(projB, ".owlgate"), { recursive: true });
      const aPrimaryOrig = "version: 1\nreview:\n  max_rounds: 6\n";
      writeFileSync(aPrimaryPol, aPrimaryOrig, "utf8");
      writeFileSync(aChildPol, "version: 1\nreview:\n  max_rounds: 9\n", "utf8");
      writeFileSync(bPol, "version: 1\nreview:\n  max_rounds: 4\n", "utf8");

      const globalPath = join(dir, "global.yaml");
      const dbPath = join(dir, "v1.sqlite");
      const prevGlobal = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      process.env["OWLGATE_GLOBAL_POLICY_PATH"] = globalPath;
      try {
        const localFake = createFakeOrca({
          activeWorkspaceId: "ws-a-child",
          workspaces: [
            { id: "ws-a-primary", path: projAPrimary, hostId: "local" },
            { id: "ws-a-child", path: projAChild, hostId: "local" },
            { id: "ws-b", path: projB, hostId: "local" },
          ],
          projects: [
            { id: "p-a", name: "proj-a", kind: "git", hostId: "local", path: projAPrimary },
            { id: "p-b", name: "proj-b", kind: "git", hostId: "local", path: projB },
          ],
        });
        const localWorker = createPluginWorker({ v1DbPath: dbPath });
        localWorker(localFake.api);

        const initLocal = (await localFake.handlers.get("v1.snapshot")!({ hostId: "local" })) as V1PanelSnapshot;
        expect(initLocal.repos.filter((r) => r.name === "proj-a").map((r) => r.path)).toEqual([projAChild]);

        const afterRefreshWithB = (await localFake.handlers.get("v1.snapshot")!({ hostId: "local", repoRoot: projB, force: true })) as V1PanelSnapshot;
        expect(afterRefreshWithB.repos.filter((r) => r.name === "proj-a").map((r) => r.path)).toEqual([projAChild]);

        const saveBLocal = (await localFake.handlers.get("v1.config.save")!({
          hostId: "local",
          scope: "repo",
          repoRoot: projB,
          patch: { review: { max_rounds: 5 } },
        })) as V1ActionResult;
        expect(saveBLocal.ok).toBe(true);
        expect(saveBLocal.snapshot?.repos.filter((r) => r.name === "proj-a").map((r) => r.path)).toEqual([projAChild]);

        const aTargetAfterB = saveBLocal.snapshot!.repos.find((r) => r.name === "proj-a")!.path;
        expect(aTargetAfterB).toBe(projAChild);
        const saveALocal = (await localFake.handlers.get("v1.config.save")!({
          hostId: "local",
          scope: "repo",
          repoRoot: aTargetAfterB,
          patch: { review: { max_rounds: 10 } },
        })) as V1ActionResult;
        expect(saveALocal.ok).toBe(true);
        expect(readFileSync(aChildPol, "utf8")).toContain("max_rounds: 10");
        expect(readFileSync(aPrimaryPol, "utf8")).toBe(aPrimaryOrig);

        const cliEnv = { OWLGATE_GLOBAL_POLICY_PATH: globalPath, OWLGATE_V1_DB_PATH: dbPath };
        const runRealRemote: NonNullable<RemoteHostOps["runRemote"]> = async (_env, args) => {
          const res = await runCli([...args, "--json"], { cwd: dir, env: cliEnv });
          return {
            ok: res.exitCode === 0,
            output: res.output,
            ...(res.output.error?.message ? { error: res.output.error.message } : {}),
          };
        };
        const pairedFake = createFakeOrca({
          activeWorkspaceId: "ws-gcp-a-child",
          workspaces: [
            { id: "ws-gcp-a-child", path: projAChild, hostId: "runtime:rt-gcp" },
            { id: "ws-gcp-b", path: projB, hostId: "runtime:rt-gcp" },
          ],
          projects: [
            { id: "p-a", name: "proj-a", kind: "git", hostId: "runtime:rt-gcp", path: projAPrimary },
            { id: "p-b", name: "proj-b", kind: "git", hostId: "runtime:rt-gcp", path: projB },
          ],
        });
        const pairedWorker = createPluginWorker({
          v1DbPath: dbPath,
          discoverHosts: async () => ({
            hosts: [
              { hostId: "local", label: "本地", kind: "local", reachable: true, stale: false },
              { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", runtimeId: "rt-gcp", reachable: true, stale: false },
            ],
            errors: [],
          }),
          remoteOps: {
            runRemote: runRealRemote,
            listRepos: async () => [
              { path: projAPrimary, name: "proj-a", aliasPaths: [projAChild] },
              { path: projB, name: "proj-b" },
            ],
          },
        });
        pairedWorker(pairedFake.api);

        const initPaired = (await pairedFake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp" })) as V1PanelSnapshot;
        expect(initPaired.repos.filter((r) => r.name === "proj-a").map((r) => r.path)).toEqual([projAChild]);

        const refreshPairedWithB = (await pairedFake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: projB, force: true })) as V1PanelSnapshot;
        expect(refreshPairedWithB.repos.filter((r) => r.name === "proj-a").map((r) => r.path)).toEqual([projAChild]);

        const saveBPaired = (await pairedFake.handlers.get("v1.config.save")!({
          hostId: "env:Gcp",
          scope: "repo",
          repoRoot: projB,
          patch: { review: { max_rounds: 7 } },
        })) as V1ActionResult;
        expect(saveBPaired.ok).toBe(true);
        expect(saveBPaired.snapshot?.repos.filter((r) => r.name === "proj-a").map((r) => r.path)).toEqual([projAChild]);

        const saveAPaired = (await pairedFake.handlers.get("v1.config.save")!({
          hostId: "env:Gcp",
          scope: "repo",
          repoRoot: saveBPaired.snapshot!.repos.find((r) => r.name === "proj-a")!.path,
          patch: { review: { max_rounds: 11 } },
        })) as V1ActionResult;
        expect(saveAPaired.ok).toBe(true);
        expect(readFileSync(aChildPol, "utf8")).toContain("max_rounds: 11");
        expect(readFileSync(aPrimaryPol, "utf8")).toBe(aPrimaryOrig);

        writeFileSync(aChildPol, aPrimaryOrig, "utf8");
        const childShowLocal = (await localFake.handlers.get("v1.config.show")!({
          hostId: "local",
          scope: "repo",
          repoRoot: projAChild,
        })) as V1ConfigShowResponse;
        const sharedHash = childShowLocal.policy.hashes?.repo!;
        expect(childShowLocal.policy.layers?.repo).toBe(aChildPol);
        rmSync(aChildPol);

        for (const [label, fk, hostId] of [
          ["local", localFake, "local"],
          ["paired", pairedFake, "env:Gcp"],
        ] as const) {
          const confSave = (await fk.handlers.get("v1.config.save")!({
            hostId,
            scope: "repo",
            repoRoot: projAChild,
            expectHash: sharedHash,
            expectPath: aChildPol,
            patch: { review: { max_rounds: 15 } },
          })) as V1ActionResult;
          expect(confSave.ok, `${label} save`).toBe(false);
          expect(confSave.conflict, `${label} save conflict`).toBe(true);
          expect(confSave.snapshot?.repos.find((r) => r.name === "proj-a")?.path).toBe(projAPrimary);

          const confUnset = (await fk.handlers.get("v1.config.unset")!({
            hostId,
            scope: "repo",
            repoRoot: projAChild,
            keys: ["review.max_rounds"],
            expectHash: sharedHash,
            expectPath: aChildPol,
          })) as V1ActionResult;
          expect(confUnset.ok, `${label} unset`).toBe(false);
          expect(confUnset.conflict, `${label} unset conflict`).toBe(true);

          const confProm = (await fk.handlers.get("v1.config.promote")!({
            hostId,
            repoRoot: projAChild,
            keys: ["review.max_rounds"],
            expectRepoHash: sharedHash,
            expectGlobalHash: "absent",
            expectRepoPath: aChildPol,
          })) as V1ActionResult;
          expect(confProm.ok, `${label} promote`).toBe(false);
          expect(confProm.conflict, `${label} promote conflict`).toBe(true);
        }
        expect(readFileSync(aPrimaryPol, "utf8")).toBe(aPrimaryOrig);
        expect(existsSync(globalPath)).toBe(false);
      } finally {
        if (prevGlobal === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
        else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobal;
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("drops stale out-of-order workspace.changed events via monotonic sequence guard (Bug C)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-ws-seq-"));
    try {
      const storage = new Map<string, unknown>();
      const posted: Array<{ channel: string; payload: unknown }> = [];
      const eventHandlers = new Map<string, Array<() => Promise<void> | void>>();
      const wsListGates: Array<() => void> = [];
      let readCtxCall = 0;
      let activeWsId = "loc-repo::/tmp/local-old";

      createPluginWorker({
        v1DbPath: join(tmpDir, "v1.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", envId: "e-gcp", runtimeId: "rt-gcp" },
          ],
        }),
        existsSync: (p) => p === "/tmp/local-old",
        remoteOps: { listWorktrees: async () => [] },
      })({
        log: () => {},
        host: {
          call: async (method) => {
            if (method === "workspace.list") {
              await new Promise<void>((resolve) => {
                wsListGates.push(resolve);
              });
              return {
                workspaces: [
                  { id: "loc-repo::/tmp/local-old", path: "/tmp/local-old", hostId: "local" },
                  { id: "gcp-repo::/home/dev/wt-new", path: "/home/dev/wt-new", hostId: "runtime:rt-gcp" },
                ],
              };
            }
            if (method === "workspace.readContext") {
              readCtxCall += 1;
              return {
                workspaceId: activeWsId,
                displayName: activeWsId.includes("wt-new") ? "GCP New" : "Local Old",
              };
            }
            return null;
          },
        },
        panels: {
          handle: () => {},
          post: (channel, payload) => {
            posted.push({ channel, payload });
          },
        },
        hooks: { on: () => {} },
        events: {
          on: (event, fn) => {
            const list = eventHandlers.get(event) ?? [];
            list.push(fn as () => Promise<void> | void);
            eventHandlers.set(event, list);
            return { dispose: () => {} };
          },
        },
        storage: {
          get: async (k) => storage.get(k) ?? null,
          set: async (k, v) => {
            storage.set(k, v);
          },
        },
      });

      await new Promise((r) => setTimeout(r, 10));
      while (wsListGates.length > 0) wsListGates.shift()!();
      await new Promise((r) => setTimeout(r, 10));

      const wsChangedHandlers = eventHandlers.get("workspace.changed") ?? [];
      expect(wsChangedHandlers.length).toBe(1);
      const triggerWsChanged = wsChangedHandlers[0]!;

      activeWsId = "loc-repo::/tmp/local-old";
      const ev1 = Promise.resolve(triggerWsChanged());
      await new Promise((r) => setTimeout(r, 10));
      expect(wsListGates.length).toBe(1);
      const gate1 = wsListGates.shift()!;

      activeWsId = "gcp-repo::/home/dev/wt-new";
      const ev2 = Promise.resolve(triggerWsChanged());
      await new Promise((r) => setTimeout(r, 10));
      expect(wsListGates.length).toBe(1);
      const gate2 = wsListGates.shift()!;
      gate2();
      await ev2;

      const emittedAfterEv2 = posted.filter((p) => p.channel === "v1.workspaceHost.changed");
      expect(emittedAfterEv2).toHaveLength(1);
      expect(emittedAfterEv2[0]?.payload).toMatchObject({
        hostId: "env:Gcp",
        workspaceId: "gcp-repo::/home/dev/wt-new",
      });

      activeWsId = "loc-repo::/tmp/local-old";
      gate1();
      await ev1;

      const emittedAfterEv1 = posted.filter((p) => p.channel === "v1.workspaceHost.changed");
      expect(emittedAfterEv1).toHaveLength(1);
      expect(emittedAfterEv1[0]?.payload).toMatchObject({
        hostId: "env:Gcp",
        workspaceId: "gcp-repo::/home/dev/wt-new",
      });
      expect(readCtxCall).toBe(1);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("caches CLI project setups behind environmentsConfigFingerprint, short-circuits local-only project.list, forwards onWorktrees on project.list, and normalizes empty hashes + invalidates repo cache after global save", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-r2-review-fixes-"));
    const prevUserData = process.env["ORCA_USER_DATA_PATH"];
    try {
      clearOrcaEnvCaches();
      process.env["ORCA_USER_DATA_PATH"] = tmpDir;
      const envFile = join(tmpDir, "orca-environments.json");
      const writeEnvs = (lastUsedAt: string, endpoint = "https://gcp.example.com") => {
        writeFileSync(
          envFile,
          JSON.stringify({
            version: 1,
            environments: [
              {
                id: "env-gcp-1",
                name: "Gcp",
                runtimeId: "rt-gcp-1",
                preferredEndpointId: "ep-1",
                lastUsedAt,
                updatedAt: lastUsedAt,
                endpoints: [{ id: "ep-1", endpoint }],
              },
            ],
          }),
          "utf8",
        );
      };
      writeEnvs("2026-12-08T10:00:00.000Z");

      let setupCalls = 0;
      let wtCalls = 0;
      let onWorktreesCalls = 0;
      const runJson = async (_bin: string, args: readonly string[]) => {
        if (args[0] === "project" && args[1] === "setups") {
          setupCalls += 1;
          return {
            ok: true,
            result: {
              setups: [
                { id: "s1", projectId: "github:u/owlgate", hostId: "local", path: "/home/dev/owlgate", displayName: "owlgate", kind: "git", setupState: "ready" },
              ],
            },
          };
        }
        if (args[0] === "worktree" && args[1] === "list") {
          wtCalls += 1;
          return {
            ok: true,
            result: {
              worktrees: [
                { id: "gcp-uuid::/home/dev/owlgate", path: "/home/dev/owlgate", project: "owlgate", projectId: "github:u/owlgate", isMainWorktree: true },
                { id: "gcp-uuid::/home/dev/wt2", path: "/home/dev/wt2", project: "owlgate", projectId: "github:u/owlgate" },
              ],
            },
          };
        }
        throw new Error(`unexpected cli: ${args.join(" ")}`);
      };
      const meta1 = await listPairedEnvReposWithMetaAsync("Gcp", "orca", runJson, {
        onWorktrees: () => {
          onWorktreesCalls += 1;
        },
      });
      expect(meta1.repos).toEqual([{ path: "/home/dev/owlgate", name: "owlgate", aliasPaths: ["/home/dev/wt2"] }]);
      expect(setupCalls).toBe(1);
      expect(wtCalls).toBe(1);
      expect(onWorktreesCalls).toBe(1);

      writeEnvs("2026-12-08T10:05:00.000Z");
      const meta2 = await listPairedEnvReposWithMetaAsync("Gcp", "orca", runJson, {
        onWorktrees: () => {
          onWorktreesCalls += 1;
        },
      });
      expect(meta2.repos).toEqual(meta1.repos);
      expect(setupCalls).toBe(1);
      expect(wtCalls).toBe(1);
      expect(onWorktreesCalls).toBe(2);

      invalidatePairedEnvRepos("Gcp");
      await listPairedEnvReposWithMetaAsync("Gcp", "orca", runJson);
      expect(setupCalls).toBe(2);
      expect(wtCalls).toBe(2);

      writeEnvs("2026-12-08T10:06:00.000Z", "https://gcp-v2.example.com");
      await listPairedEnvReposWithMetaAsync("Gcp", "orca", runJson);
      expect(setupCalls).toBe(3);
      expect(wtCalls).toBe(3);

      clearOrcaEnvCaches();
      let localOnlyProjCalls = 0;
      const localOnlyHostApi: HostApiBridge = {
        has: (m) => m === "project.list" || m === "workspace.list",
        call: async (method) => {
          if (method === "project.list") {
            localOnlyProjCalls += 1;
            return { projects: [{ id: "p-loc", name: "loc", kind: "git", hostId: "local", path: "/local/repo" }] };
          }
          if (method === "workspace.list") {
            return { workspaces: [{ id: "w-loc", hostId: "local", path: "/local/repo" }] };
          }
          return null;
        },
      };
      await listPairedEnvReposWithMetaAsync("Gcp", "orca", runJson, { hostApi: localOnlyHostApi, runtimeId: "rt-gcp-1" });
      await listPairedEnvReposWithMetaAsync("Gcp", "orca", runJson, { hostApi: localOnlyHostApi, runtimeId: "rt-gcp-1" });
      expect(localOnlyProjCalls).toBe(1);

      let receivedHostApiWts = 0;
      const pairedHostApi: HostApiBridge = {
        has: (m) => m === "project.list" || m === "workspace.list",
        call: async (method) => {
          if (method === "project.list") {
            return { projects: [{ id: "p-gcp", name: "owlgate", kind: "git", hostId: "runtime:rt-gcp-1", path: "/home/dev/owlgate" }] };
          }
          if (method === "workspace.list") {
            return { workspaces: [{ id: "gcp-repo-id::/home/dev/owlgate", hostId: "runtime:rt-gcp-1", path: "/home/dev/owlgate", projectId: "p-gcp" }] };
          }
          return null;
        },
      };
      await listPairedEnvReposWithMetaAsync("Gcp", "orca", runJson, {
        hostApi: pairedHostApi,
        runtimeId: "rt-gcp-1",
        onWorktrees: (_env, wts) => {
          receivedHostApiWts = wts.length;
        },
      });
      expect(receivedHostApiWts).toBe(1);

      const basePolicyObj = {
        version: 1,
        roles: {
          oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
          reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        },
        cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        rules: [{ default: null, then: { action: "review" } }],
      };
      const fakeWorker = createFakeOrca({ workspaces: [{ id: "ws-loc", path: tmpDir, hostId: "local" }] });
      createPluginWorker({
        v1DbPath: join(tmpDir, "v1.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", runtimeId: "rt-gcp-1" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/home/dev/owlgate", name: "owlgate" }],
          runRemote: async (_env, args) => {
            if (args[0] === "status") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: PLUGIN_VERSION,
                    presence: "online",
                    paused: false,
                    repoRoot: "/home/dev/owlgate",
                    reviewers: [],
                    oracles: [],
                    policy: {
                      ok: true,
                      source: "repo",
                      path: "/home/dev/owlgate/.owlgate/policy.yaml",
                      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/home/dev/owlgate/.owlgate/policy.yaml" },
                      hashes: { global: "h-g1", repo: "h-r1" },
                      fieldSources: { "cross_family.reviewer": "global", "review.max_rounds": "repo" },
                      policy: basePolicyObj,
                    },
                    globalPolicy: {
                      ok: true,
                      scope: "global",
                      path: "/home/dev/.config/owlgate/policy.yaml",
                      exists: true,
                      hash: "h-g1",
                      hashes: { global: "h-g1", repo: null },
                      layer: { cross_family: { reviewer: "prefer_cross" } },
                    },
                  },
                },
              };
            }
            if (args[0] === "config" && args[1] === "unset") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: {
                    updated: true,
                    scope: "repo",
                    path: "/home/dev/owlgate/.owlgate/policy.yaml",
                    hash: "",
                    policy: basePolicyObj,
                  },
                },
              };
            }
            if (args[0] === "config" && args[1] === "set") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: {
                    updated: true,
                    scope: "global",
                    path: "/home/dev/.config/owlgate/policy.yaml",
                    hash: "h-g2",
                    policy: { ...basePolicyObj, cross_family: { reviewer: "require_cross", oracle: "prefer_cross" } },
                  },
                },
              };
            }
            throw new Error(`unexpected remote args: ${args.join(" ")}`);
          },
        },
      })(fakeWorker.api);

      await fakeWorker.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/home/dev/owlgate" });
      const unsetRes = (await fakeWorker.handlers.get("v1.config.unset")!({
        hostId: "env:Gcp",
        scope: "repo",
        repoRoot: "/home/dev/owlgate",
        keys: ["review.max_rounds"],
        expectHash: "h-r1",
      })) as V1ActionResult;
      expect(unsetRes.ok).toBe(true);
      expect(unsetRes.policy?.hashes?.repo).toBeNull();

      await fakeWorker.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/home/dev/owlgate", force: true });
      const globalSaveRes = (await fakeWorker.handlers.get("v1.config.save")!({
        hostId: "env:Gcp",
        scope: "global",
        expectHash: "h-g1",
        patch: { cross_family: { reviewer: "require_cross" } },
      })) as V1ActionResult;
      expect(globalSaveRes.ok).toBe(true);
      const cachedSnapAfterGlobal = (await fakeWorker.handlers.get("v1.snapshot")!({
        hostId: "env:Gcp",
        repoRoot: "/home/dev/owlgate",
        cachedOnly: true,
      })) as V1PanelSnapshot | null;
      expect(cachedSnapAfterGlobal?.globalPolicy?.crossFamily?.reviewer).toBe("require_cross");
    } finally {
      if (prevUserData === undefined) delete process.env["ORCA_USER_DATA_PATH"];
      else process.env["ORCA_USER_DATA_PATH"] = prevUserData;
      clearOrcaEnvCaches();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("F4 (rev-c6c4fc08): rejects incompatible expectHash (H1/H1/H0) and expectPath saves without discarding conflict checks across local and paired global/repo lanes", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f4-coalesce-"));
    const prevXdg = process.env["XDG_CONFIG_HOME"];
    const prevAppData = process.env["APPDATA"];
    const prevGlobalPolicyEnv = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    const xdgDir = join(tmpDir, "xdg");
    mkdirSync(xdgDir, { recursive: true });
    process.env["XDG_CONFIG_HOME"] = xdgDir;
    process.env["APPDATA"] = xdgDir;
    process.env["OWLGATE_GLOBAL_POLICY_PATH"] = join(xdgDir, "owlgate", "policy.yaml");

    try {
      const pairedHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const remoteSetLog: Array<{ scope: string; expectHash?: string; expectPath?: string; patch: Record<string, unknown> }> = [];
      let releaseFirstRemoteSave: (() => void) | null = null;
      let holdNextRemoteSave = false;
      let omitHashOnUnguardedSave = false;

      let gHash = "GH1";
      let gPolicy = {
        version: 1,
        cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        roles: { oracle: [], reviewer: [] },
        rules: [{ default: null, then: { action: "review" } }],
      };
      let rHash = "RH1";
      const rActualPath = "/home/dev/owlgate/.owlgate/policy.yaml";
      let rPolicy = structuredClone(gPolicy);
      let gSeq = 1;
      let rSeq = 1;

      createPluginWorker({
        v1DbPath: join(tmpDir, "paired-f4.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/home/dev/owlgate", name: "owlgate" }],
          runRemote: async (_env, args) => {
            if (args[0] === "status") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.9.1",
                    presence: "online",
                    paused: false,
                    pipelines: [],
                    policy: {
                      ok: true,
                      source: "repo",
                      path: rActualPath,
                      layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: rActualPath },
                      hashes: { global: gHash, repo: rHash },
                      policy: rPolicy,
                    },
                    globalPolicy: {
                      ok: true,
                      scope: "global",
                      path: "/home/dev/.config/owlgate/policy.yaml",
                      exists: true,
                      hash: gHash,
                      hashes: { global: gHash, repo: null },
                      layer: { cross_family: gPolicy.cross_family, review: gPolicy.review },
                    },
                  },
                },
              };
            }
            if (args[0] === "config" && args[1] === "set") {
              if (holdNextRemoteSave) {
                holdNextRemoteSave = false;
                await new Promise<void>((r) => {
                  releaseFirstRemoteSave = r;
                });
              }
              const scopeIdx = args.indexOf("--scope");
              const scope = scopeIdx >= 0 ? args[scopeIdx + 1]! : "repo";
              const ehIdx = args.indexOf("--expect-hash");
              const expectHash = ehIdx >= 0 ? args[ehIdx + 1] : undefined;
              const epIdx = args.indexOf("--expect-path");
              const expectPath = epIdx >= 0 ? args[epIdx + 1] : undefined;
              const patchIdx = args.indexOf("--patch");
              const patch = patchIdx >= 0 ? (JSON.parse(args[patchIdx + 1]!) as { cross_family?: { reviewer?: string; oracle?: string }; review?: Record<string, number> }) : {};
              remoteSetLog.push({ scope, ...(expectHash ? { expectHash } : {}), ...(expectPath ? { expectPath } : {}), patch });

              if (scope === "global") {
                if (expectHash && expectHash !== gHash) {
                  return {
                    ok: false,
                    output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: "hash mismatch" } },
                    error: "POLICY_CONFLICT",
                  };
                }
                gPolicy = {
                  ...gPolicy,
                  ...(patch.cross_family ? { cross_family: { ...gPolicy.cross_family, ...patch.cross_family } } : {}),
                  ...(patch.review ? { review: { ...gPolicy.review, ...patch.review } } : {}),
                };
                gSeq += 1;
                gHash = `GH${gSeq}`;
                const dropHash = !expectHash && omitHashOnUnguardedSave;
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "config",
                    protocol_version: 1,
                    data: dropHash
                      ? { updated: true, scope: "global", path: "/home/dev/.config/owlgate/policy.yaml" }
                      : { updated: true, scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", hash: gHash, policy: gPolicy },
                  },
                };
              }

              const normTestPath = (p: string) => p.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
              if (expectPath && normTestPath(expectPath) !== normTestPath(rActualPath)) {
                return {
                  ok: false,
                  output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: `Policy target changed (expected ${expectPath}, actual ${rActualPath}).` } },
                  error: `Policy target changed (expected ${expectPath}, actual ${rActualPath}).`,
                };
              }
              if (expectHash && expectHash !== rHash) {
                return {
                  ok: false,
                  output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: "hash mismatch" } },
                  error: "POLICY_CONFLICT",
                };
              }
              rPolicy = {
                ...rPolicy,
                ...(patch.cross_family ? { cross_family: { ...rPolicy.cross_family, ...patch.cross_family } } : {}),
                ...(patch.review ? { review: { ...rPolicy.review, ...patch.review } } : {}),
              };
              rSeq += 1;
              rHash = `RH${rSeq}`;
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: { updated: true, scope: "repo", path: rActualPath, hash: rHash, policy: rPolicy },
                },
              };
            }
            if (args[0] === "config" && args[1] === "show") {
              const scopeIdx = args.indexOf("--scope");
              const scope = scopeIdx >= 0 ? args[scopeIdx + 1] : "effective";
              if (scope === "global") {
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "config",
                    protocol_version: 1,
                    data: { scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", exists: true, hash: gHash, hashes: { global: gHash, repo: null }, layer: { cross_family: gPolicy.cross_family, review: gPolicy.review } },
                  },
                };
              }
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: { scope: "effective", source: "repo", path: rActualPath, layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: rActualPath }, hashes: { global: gHash, repo: rHash }, policy: rPolicy },
                },
              };
            }
            return { ok: false, output: null, error: `unexpected ${args.join(" ")}` };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { pairedHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/home/dev/owlgate" });

      remoteSetLog.length = 0;
      holdNextRemoteSave = true;
      const pg1 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "GH1", patch: { cross_family: { reviewer: "require_cross" } } });
      await new Promise((r) => setImmediate(r));
      const pg2 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "GH1", patch: { review: { max_rounds: 7 } } });
      const pg3 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "GH0", patch: { cross_family: { reviewer: "any" }, review: { max_rounds: 99 } } });
      releaseFirstRemoteSave!();
      const [pgRes1, pgRes2, pgRes3] = (await Promise.all([pg1, pg2, pg3])) as V1ActionResult[];
      expect([pgRes1?.ok, pgRes2?.ok, pgRes3?.ok, pgRes3?.conflict]).toEqual([true, true, false, true]);
      expect(gPolicy.cross_family.reviewer).toBe("require_cross");
      expect(gPolicy.review.max_rounds).toBe(7);
      expect(remoteSetLog.map((e) => e.expectHash)).toEqual(["GH1", "GH2", "GH0"]);

      remoteSetLog.length = 0;
      holdNextRemoteSave = true;
      const pr1 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: "RH1", expectPath: rActualPath, patch: { cross_family: { reviewer: "require_cross" } } });
      await new Promise((r) => setImmediate(r));
      const pr2 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: "RH1", expectPath: rActualPath, patch: { review: { max_rounds: 8 } } });
      const pr3 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: "RH0", expectPath: rActualPath, patch: { cross_family: { reviewer: "any" }, review: { max_rounds: 99 } } });
      releaseFirstRemoteSave!();
      const [prRes1, prRes2, prRes3] = (await Promise.all([pr1, pr2, pr3])) as V1ActionResult[];
      expect([prRes1?.ok, prRes2?.ok, prRes3?.ok, prRes3?.conflict]).toEqual([true, true, false, true]);
      expect(rPolicy.cross_family.reviewer).toBe("require_cross");
      expect(rPolicy.review.max_rounds).toBe(8);
      expect(remoteSetLog.map((e) => e.expectHash)).toEqual(["RH1", "RH2", "RH0"]);

      const stalePath = "/home/dev/other-primary/.owlgate/policy.yaml";
      const curRepoHash = rHash;
      remoteSetLog.length = 0;
      holdNextRemoteSave = true;
      const pp1 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: curRepoHash, expectPath: rActualPath, patch: { cross_family: { reviewer: "any" } } });
      await new Promise((r) => setImmediate(r));
      const pp2 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: curRepoHash, expectPath: rActualPath, patch: { review: { arbitrate_after: 2 } } });
      const pp3 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: "/home/dev/owlgate", expectHash: curRepoHash, expectPath: stalePath, patch: { cross_family: { reviewer: "prefer_cross" }, review: { arbitrate_after: 5 } } });
      releaseFirstRemoteSave!();
      const [ppRes1, ppRes2, ppRes3] = (await Promise.all([pp1, pp2, pp3])) as V1ActionResult[];
      expect([ppRes1?.ok, ppRes2?.ok, ppRes3?.ok, ppRes3?.conflict]).toEqual([true, true, false, true]);
      expect(rPolicy.cross_family.reviewer).toBe("any");
      expect(rPolicy.review.arbitrate_after).toBe(2);
      expect(remoteSetLog.map((e) => ({ expectHash: e.expectHash, expectPath: e.expectPath }))).toEqual([
        { expectHash: curRepoHash, expectPath: rActualPath },
        { expectHash: "RH4", expectPath: rActualPath },
        { expectHash: curRepoHash, expectPath: stalePath },
      ]);

      const h1Base = gHash;
      remoteSetLog.length = 0;
      holdNextRemoteSave = true;
      const ig1 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: h1Base, patch: { cross_family: { reviewer: "any" } } });
      await new Promise((r) => setImmediate(r));
      const ig2 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "GH0", patch: { cross_family: { reviewer: "prefer_cross" }, review: { max_rounds: 88 } } });
      const ig3 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: h1Base, patch: { review: { max_rounds: 5 } } });
      releaseFirstRemoteSave!();
      const [igRes1, igRes2, igRes3] = (await Promise.all([ig1, ig2, ig3])) as V1ActionResult[];
      expect([igRes1?.ok, igRes2?.ok, igRes2?.conflict, igRes3?.ok]).toEqual([true, false, true, true]);
      expect(gPolicy.cross_family.reviewer).toBe("any");
      expect(gPolicy.review.max_rounds).toBe(5);
      expect(remoteSetLog.map((e) => e.expectHash)).toEqual([h1Base, "GH0", "GH4"]);

      const curGHash = gHash;
      remoteSetLog.length = 0;
      holdNextRemoteSave = true;
      const fh1 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "GH0", patch: { cross_family: { reviewer: "require_cross" }, review: { max_rounds: 77 } } });
      await new Promise((r) => setImmediate(r));
      const fh2 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: curGHash, patch: { cross_family: { reviewer: "require_cross" } } });
      const fh3 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: curGHash, patch: { review: { max_rounds: 4 } } });
      releaseFirstRemoteSave!();
      const [fhRes1, fhRes2, fhRes3] = (await Promise.all([fh1, fh2, fh3])) as V1ActionResult[];
      expect([fhRes1?.ok, fhRes1?.conflict, fhRes2?.ok, fhRes3?.ok]).toEqual([false, true, true, true]);
      expect(gPolicy.cross_family.reviewer).toBe("require_cross");
      expect(gPolicy.review.max_rounds).toBe(4);
      expect(remoteSetLog.map((e) => e.expectHash)).toEqual(["GH0", curGHash]);

      const preUgHash = gHash;
      remoteSetLog.length = 0;
      omitHashOnUnguardedSave = true;
      holdNextRemoteSave = true;
      const ug1 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: preUgHash, patch: { cross_family: { reviewer: "any" } } });
      await new Promise((r) => setImmediate(r));
      const ug2 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", patch: { review: { max_rounds: 11 } } });
      const ug3 = pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: preUgHash, patch: { cross_family: { reviewer: "prefer_cross" }, review: { max_rounds: 4 } } });
      releaseFirstRemoteSave!();
      const [ugRes1, ugRes2, ugRes3] = (await Promise.all([ug1, ug2, ug3])) as V1ActionResult[];
      omitHashOnUnguardedSave = false;
      expect([ugRes1?.ok, ugRes2?.ok, ugRes3?.ok, ugRes3?.conflict]).toEqual([true, true, false, true]);
      expect(gPolicy.cross_family.reviewer).toBe("any");
      expect(gPolicy.review.max_rounds).toBe(11);
      expect(remoteSetLog.map((e) => e.expectHash)).toEqual([preUgHash, undefined, preUgHash]);

      const winRepoRoot = "C:\\Users\\Dev\\owlgate";
      const winExpectedA = "C:\\Users\\Dev\\owlgate\\.owlgate\\policy.yaml";
      const winExpectedB = "c:/users/dev/owlgate/.owlgate/policy.yaml";
      const prevRActual = rActualPath;
      void prevRActual;
      const winHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const winLog: Array<{ expectHash?: string; expectPath?: string; patch: Record<string, unknown> }> = [];
      let winHash = "WH1";
      let winSeq = 1;
      let holdWin = false;
      let releaseWin: (() => void) | null = null;
      createPluginWorker({
        v1DbPath: join(tmpDir, "win-f4.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:WinNas", label: "WinNas", kind: "environment", envName: "WinNas" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: winRepoRoot, name: "owlgate" }],
          runRemote: async (_env, args) => {
            if (args[0] === "config" && args[1] === "set") {
              if (holdWin) {
                holdWin = false;
                await new Promise<void>((r) => {
                  releaseWin = r;
                });
              }
              const ehIdx = args.indexOf("--expect-hash");
              const eh = ehIdx >= 0 ? args[ehIdx + 1] : undefined;
              const epIdx = args.indexOf("--expect-path");
              const ep = epIdx >= 0 ? args[epIdx + 1] : undefined;
              const pIdx = args.indexOf("--patch");
              const patch = pIdx >= 0 ? (JSON.parse(args[pIdx + 1]!) as Record<string, unknown>) : {};
              winLog.push({ ...(eh ? { expectHash: eh } : {}), ...(ep ? { expectPath: ep } : {}), patch });
              if (eh && eh !== winHash) {
                return { ok: false, output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: "hash mismatch" } }, error: "POLICY_CONFLICT" };
              }
              winSeq += 1;
              winHash = `WH${winSeq}`;
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: { updated: true, scope: "repo", path: winExpectedA, hash: winHash, policy: rPolicy },
                },
              };
            }
            return { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { path: winExpectedA } } };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { winHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });
      holdWin = true;
      const w1 = winHandlers.get("v1.config.save")!({ hostId: "env:WinNas", scope: "repo", repoRoot: winRepoRoot, expectHash: "WH1", expectPath: winExpectedA, patch: { cross_family: { reviewer: "require_cross" } } });
      await new Promise((r) => setImmediate(r));
      const w2 = winHandlers.get("v1.config.save")!({ hostId: "env:WinNas", scope: "repo", repoRoot: winRepoRoot, expectHash: "WH1", expectPath: winExpectedB, patch: { review: { max_rounds: 7 } } });
      const w3 = winHandlers.get("v1.config.save")!({ hostId: "env:WinNas", scope: "repo", repoRoot: winRepoRoot, expectHash: "WH1", expectPath: winExpectedA, patch: { review: { arbitrate_after: 2 } } });
      releaseWin!();
      const [wRes1, wRes2, wRes3] = (await Promise.all([w1, w2, w3])) as V1ActionResult[];
      expect([wRes1?.ok, wRes2?.ok, wRes3?.ok]).toEqual([true, true, true]);
      expect(winLog).toHaveLength(2);
      expect(winLog.map((e) => e.expectHash)).toEqual(["WH1", "WH2"]);

      const localRepoDir = join(tmpDir, "local-repo");
      mkdirSync(localRepoDir, { recursive: true });
      execFileSync("git", ["init", "-q"], { cwd: localRepoDir });

      const initGlobalSave = saveLocalScopedPolicyPatch({ scope: "global", repoRoot: null, patch: { cross_family: { reviewer: "prefer_cross" }, review: { max_rounds: 6 } } });
      expect(initGlobalSave.ok).toBe(true);
      const localGlobalH1 = loadLocalScopedPolicy("global", null).hashes?.global;
      expect(localGlobalH1).toBeTruthy();

      const initRepoSave = saveLocalScopedPolicyPatch({ scope: "repo", repoRoot: localRepoDir, patch: { cross_family: { reviewer: "prefer_cross" }, review: { max_rounds: 6 } } });
      expect(initRepoSave.ok).toBe(true);
      const initRepoPol = loadLocalScopedPolicy("repo", localRepoDir);
      const localRepoH1 = initRepoPol.hashes?.repo;
      const localRepoP1 = initRepoPol.layers?.repo;
      expect(localRepoH1).toBeTruthy();
      expect(localRepoP1).toBeTruthy();

      const localHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      let holdNextLocalFinish = false;
      let releaseLocalFinish: (() => void) | null = null;
      createPluginWorker({
        v1DbPath: join(tmpDir, "local-f4.sqlite"),
        discoverHosts: async () => {
          if (holdNextLocalFinish) {
            holdNextLocalFinish = false;
            await new Promise<void>((r) => {
              releaseLocalFinish = r;
            });
          }
          return { hosts: [{ hostId: "local", label: "本地", kind: "local" }] };
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { localHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      await new Promise((r) => setTimeout(r, 25));

      releaseLocalFinish = null;
      holdNextLocalFinish = true;
      const lg1 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "global", expectHash: localGlobalH1!, patch: { cross_family: { reviewer: "require_cross" } } });
      await new Promise((r) => setTimeout(r, 15));
      expect(releaseLocalFinish).not.toBeNull();
      const lg2 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "global", expectHash: localGlobalH1!, patch: { review: { max_rounds: 7 } } });
      const lg3 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "global", expectHash: "stale-h0", patch: { cross_family: { reviewer: "any" }, review: { max_rounds: 99 } } });
      releaseLocalFinish!();
      const [lgRes1, lgRes2, lgRes3] = (await Promise.all([lg1, lg2, lg3])) as V1ActionResult[];
      expect([lgRes1?.ok, lgRes2?.ok, lgRes3?.ok, lgRes3?.conflict]).toEqual([true, true, false, true]);
      const localGlobalAfter = loadLocalScopedPolicy("global", null);
      expect(localGlobalAfter.crossFamily.reviewer).toBe("require_cross");
      expect(localGlobalAfter.review.max_rounds).toBe(7);

      releaseLocalFinish = null;
      holdNextLocalFinish = true;
      const lr1 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: localRepoDir, expectHash: localRepoH1!, expectPath: localRepoP1!, patch: { cross_family: { reviewer: "require_cross" } } });
      await new Promise((r) => setTimeout(r, 15));
      expect(releaseLocalFinish).not.toBeNull();
      const lr2 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: localRepoDir, expectHash: localRepoH1!, expectPath: localRepoP1!, patch: { review: { max_rounds: 8 } } });
      const lr3 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: localRepoDir, expectHash: "stale-h0", expectPath: localRepoP1!, patch: { cross_family: { reviewer: "any" }, review: { max_rounds: 99 } } });
      releaseLocalFinish!();
      const [lrRes1, lrRes2, lrRes3] = (await Promise.all([lr1, lr2, lr3])) as V1ActionResult[];
      expect([lrRes1?.ok, lrRes2?.ok, lrRes3?.ok, lrRes3?.conflict, lrRes3?.conflictKind]).toEqual([
        true,
        true,
        false,
        true,
        "content_hash",
      ]);
      const localRepoAfterHash = loadLocalScopedPolicy("repo", localRepoDir);
      expect(localRepoAfterHash.crossFamily.reviewer).toBe("require_cross");
      expect(localRepoAfterHash.review.max_rounds).toBe(8);

      const localRepoH3 = localRepoAfterHash.hashes?.repo;
      expect(localRepoH3).toBeTruthy();
      const wrongLocalPath = join(tmpDir, "other-repo", ".owlgate", "policy.yaml");
      releaseLocalFinish = null;
      holdNextLocalFinish = true;
      const lp1 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: localRepoDir, expectHash: localRepoH3!, expectPath: localRepoP1!, patch: { cross_family: { reviewer: "any" } } });
      await new Promise((r) => setTimeout(r, 15));
      expect(releaseLocalFinish).not.toBeNull();
      const lp2 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: localRepoDir, expectHash: localRepoH3!, expectPath: localRepoP1!, patch: { review: { arbitrate_after: 2 } } });
      const lp3 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: localRepoDir, expectHash: localRepoH3!, expectPath: wrongLocalPath, patch: { cross_family: { reviewer: "prefer_cross" }, review: { arbitrate_after: 5 } } });
      releaseLocalFinish!();
      const [lpRes1, lpRes2, lpRes3] = (await Promise.all([lp1, lp2, lp3])) as V1ActionResult[];
      expect([lpRes1?.ok, lpRes2?.ok, lpRes3?.ok, lpRes3?.conflict, lpRes3?.conflictKind]).toEqual([
        true,
        true,
        false,
        true,
        "target_path",
      ]);
      expect(lpRes3?.error).toContain("Policy target file changed");
      const localRepoAfterPath = loadLocalScopedPolicy("repo", localRepoDir);
      expect(localRepoAfterPath.crossFamily.reviewer).toBe("any");
      expect(localRepoAfterPath.review.arbitrate_after).toBe(2);
    } finally {
      if (prevXdg === undefined) delete process.env["XDG_CONFIG_HOME"];
      else process.env["XDG_CONFIG_HOME"] = prevXdg;
      if (prevAppData === undefined) delete process.env["APPDATA"];
      else process.env["APPDATA"] = prevAppData;
      if (prevGlobalPolicyEnv === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobalPolicyEnv;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rev-6e5625b6 F1–F4: chains only write-returned hashes, propagates global edits to effective repo policy, syncs pause/presence across repo caches, and preserves inactive repo fieldSources", async () => {
    const tmpDir = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-rev6e56-")));
    const prevXdg = process.env["XDG_CONFIG_HOME"];
    const prevAppData = process.env["APPDATA"];
    const prevGlobalPolicyEnv = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    process.env["XDG_CONFIG_HOME"] = join(tmpDir, "xdg");
    process.env["APPDATA"] = join(tmpDir, "appdata");
    delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    try {
      const repoA = join(tmpDir, "repo-a");
      const repoB = join(tmpDir, "repo-b");
      mkdirSync(repoA, { recursive: true });
      mkdirSync(repoB, { recursive: true });
      execFileSync("git", ["init", "-q"], { cwd: repoA });
      execFileSync("git", ["init", "-q"], { cwd: repoB });

      expect(saveLocalScopedPolicyPatch({ scope: "global", repoRoot: null, patch: { cross_family: { reviewer: "prefer_cross" }, review: { max_rounds: 6 } } }).ok).toBe(true);
      const localGlobalH1 = loadLocalScopedPolicy("global", null).hashes?.global!;
      expect(localGlobalH1).toBeTruthy();

      expect(saveLocalScopedPolicyPatch({ scope: "repo", repoRoot: repoA, patch: { cross_family: { reviewer: "prefer_cross" }, review: { max_rounds: 6 } } }).ok).toBe(true);
      const localRepoInit = loadLocalScopedPolicy("repo", repoA);
      const localRepoH1 = localRepoInit.hashes?.repo!;
      const localRepoP1 = localRepoInit.layers?.repo!;
      expect(localRepoH1).toBeTruthy();
      expect(localRepoP1).toBeTruthy();

      const localHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      let holdLocalSnap = false;
      let releaseLocalSnap: (() => void) | null = null;
      let localNowMs = Date.parse("2026-12-08T14:00:00.000Z");
      createPluginWorker({
        v1DbPath: join(tmpDir, "local-f1-f3.sqlite"),
        now: () => localNowMs,
        discoverHosts: async () => {
          if (holdLocalSnap) {
            holdLocalSnap = false;
            await new Promise<void>((r) => {
              releaseLocalSnap = r;
            });
          }
          return { hosts: [{ hostId: "local", label: "本地", kind: "local" }] };
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { localHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });
      await new Promise((r) => setTimeout(r, 25));

      releaseLocalSnap = null;
      holdLocalSnap = true;
      const f1Global1 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "global", expectHash: localGlobalH1, patch: { review: { max_rounds: 7 } } });
      await new Promise((r) => setTimeout(r, 15));
      expect(releaseLocalSnap).not.toBeNull();
      const extGlobal = saveLocalScopedPolicyPatch({ scope: "global", repoRoot: null, patch: { review: { max_rounds: 11 } } });
      expect(extGlobal.ok).toBe(true);
      const f1Global2 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "global", expectHash: localGlobalH1, patch: { review: { max_rounds: 8 } } });
      releaseLocalSnap!();
      const [f1gRes1, f1gRes2] = (await Promise.all([f1Global1, f1Global2])) as V1ActionResult[];
      expect(f1gRes1?.ok).toBe(true);
      expect(f1gRes2?.ok).toBe(false);
      expect(f1gRes2?.conflict).toBe(true);
      expect(loadLocalScopedPolicy("global", null).review.max_rounds).toBe(11);

      releaseLocalSnap = null;
      holdLocalSnap = true;
      const f1Repo1 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: repoA, expectHash: localRepoH1, expectPath: localRepoP1, patch: { review: { max_rounds: 7 } } });
      await new Promise((r) => setTimeout(r, 15));
      expect(releaseLocalSnap).not.toBeNull();
      const extRepo = saveLocalScopedPolicyPatch({ scope: "repo", repoRoot: repoA, patch: { review: { max_rounds: 12 } } });
      expect(extRepo.ok).toBe(true);
      const f1Repo2 = localHandlers.get("v1.config.save")!({ hostId: "local", scope: "repo", repoRoot: repoA, expectHash: localRepoH1, expectPath: localRepoP1, patch: { review: { max_rounds: 9 } } });
      releaseLocalSnap!();
      const [f1rRes1, f1rRes2] = (await Promise.all([f1Repo1, f1Repo2])) as V1ActionResult[];
      expect(f1rRes1?.ok).toBe(true);
      expect(f1rRes2?.ok).toBe(false);
      expect(f1rRes2?.conflict).toBe(true);
      expect(loadLocalScopedPolicy("repo", repoA).review.max_rounds).toBe(12);

      const noHashHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      let nhRelease: (() => void) | null = null;
      let nhSaveCount = 0;
      const nhSeenExpectHashes: Array<string | undefined> = [];
      let nhServerHash = "NH1";
      createPluginWorker({
        v1DbPath: join(tmpDir, "nohash.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/home/dev/repo-a", name: "repo-a" }],
          runRemote: async (_env, args) => {
            if (args[0] === "status") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.9.1",
                    presence: "online",
                    paused: false,
                    pipelines: [],
                    policy: { ok: true, source: "global", path: "/home/dev/.config/owlgate/policy.yaml", hashes: { global: nhServerHash, repo: null }, policy: { version: 1, cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" }, review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 }, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] } },
                    globalPolicy: { ok: true, scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", exists: true, hash: nhServerHash, hashes: { global: nhServerHash, repo: null }, layer: { cross_family: { reviewer: "prefer_cross" } } },
                  },
                },
              };
            }
            if (args[0] === "config" && args[1] === "set") {
              nhSaveCount += 1;
              const ehIdx = args.indexOf("--expect-hash");
              const eh = ehIdx >= 0 ? args[ehIdx + 1] : undefined;
              nhSeenExpectHashes.push(eh);
              if (nhSaveCount === 1) {
                await new Promise<void>((r) => { nhRelease = r; });
                nhServerHash = "NH_EXT";
                return { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { updated: true, scope: "global", path: "/home/dev/.config/owlgate/policy.yaml" } } };
              }
              if (eh && eh !== nhServerHash) {
                return { ok: false, output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: "mismatch" } }, error: "POLICY_CONFLICT" };
              }
              return { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { updated: true, scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", hash: "NH_OVERWRITE" } } };
            }
            if (args[0] === "config" && args[1] === "show") {
              return { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { scope: "global", path: "/home/dev/.config/owlgate/policy.yaml", exists: true, hash: nhServerHash, hashes: { global: nhServerHash, repo: null }, layer: { cross_family: { reviewer: "prefer_cross" } } } } };
            }
            return { ok: false, output: null, error: "unexpected" };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: { handle: (m, fn) => { noHashHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); }, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });
      const nh1 = noHashHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "NH1", patch: { cross_family: { reviewer: "require_cross" } } });
      await new Promise((r) => setImmediate(r));
      const nh2 = noHashHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "NH1", patch: { review: { max_rounds: 9 } } });
      nhRelease!();
      const [nhRes1, nhRes2] = (await Promise.all([nh1, nh2])) as V1ActionResult[];
      expect(nhRes1?.ok).toBe(true);
      expect(nhRes2?.ok).toBe(false);
      expect(nhRes2?.conflict).toBe(true);
      expect(nhSeenExpectHashes).toEqual(["NH1", "NH1"]);

      await localHandlers.get("v1.snapshot")!({ hostId: "local", repoRoot: repoA });
      await localHandlers.get("v1.snapshot")!({ hostId: "local", repoRoot: repoB });
      localNowMs += 5_000;
      const lpPauseRes = (await localHandlers.get("v1.pause.set")!({ hostId: "local", repoRoot: repoB, paused: true })) as V1ActionResult;
      const lpPresRes = (await localHandlers.get("v1.delegation.grantLease")!({ hostId: "local", repoRoot: repoB, scopeType: "global" })) as V1ActionResult;
      expect(lpPauseRes.ok).toBe(true);
      expect(lpPresRes.ok).toBe(true);
      const localACached = (await localHandlers.get("v1.snapshot")!({ hostId: "local", repoRoot: repoA, cachedOnly: true })) as V1PanelSnapshot;
      const localAMaxAge = (await localHandlers.get("v1.snapshot")!({ hostId: "local", repoRoot: repoA, maxAgeMs: 45_000 })) as V1PanelSnapshot;
      expect(localACached.paused).toBe(true);
      expect(localACached.presence).toBe("resting");
      expect(localAMaxAge.paused).toBe(true);
      expect(localAMaxAge.presence).toBe("resting");
      expect(((await localHandlers.get("v1.pause.set")!({ hostId: "local", repoRoot: repoA, paused: false })) as V1ActionResult).ok).toBe(true);
      expect(((await localHandlers.get("v1.delegation.revokeLease")!({ hostId: "local", repoRoot: repoA })) as V1ActionResult).ok).toBe(true);
      const localBCached = (await localHandlers.get("v1.snapshot")!({ hostId: "local", repoRoot: repoB, cachedOnly: true })) as V1PanelSnapshot;
      const localBMaxAge = (await localHandlers.get("v1.snapshot")!({ hostId: "local", repoRoot: repoB, maxAgeMs: 45_000 })) as V1PanelSnapshot;
      expect(localBCached.paused).toBe(false);
      expect(localBCached.presence).toBe("online");
      expect(localBMaxAge.paused).toBe(false);
      expect(localBMaxAge.presence).toBe("online");

      let pairedNowMs = Date.parse("2026-12-08T15:00:00.000Z");
      const pairedHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const pairedPushes: Array<{ event: string; payload: unknown }> = [];
      let pairedGlobalRevFam: string | undefined = "prefer_cross";
      let pairedGlobalHash: string | null = "PG1";
      let pairedPaused = false;
      let pairedPresence: "online" | "resting" = "online";
      const pairedRepoA = "/home/dev/repo-a";
      const pairedRepoB = "/home/dev/repo-b";
      const pairedRepoC = "/home/dev/repo-c";
      const repoBReviewerRole = [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }];
      const repoCReviewerRole = [{ agent: "claude", model: "opus", effort: "high" }];

      const buildEffectivePairedPolicy = (repo: string) => {
        const effRevFam = pairedGlobalRevFam ?? "prefer_cross";
        if (repo === pairedRepoA) {
          return {
            ok: true,
            source: "repo",
            path: `${pairedRepoA}/.owlgate/policy.yaml`,
            layers: { global: pairedGlobalHash ? "/home/dev/.config/owlgate/policy.yaml" : null, repo: `${pairedRepoA}/.owlgate/policy.yaml` },
            hashes: { global: pairedGlobalHash, repo: "PRA1" },
            fieldSources: {
              "cross_family.reviewer": pairedGlobalRevFam !== undefined ? "global" : "default",
              "review.max_rounds": "repo",
              "roles.reviewer": "default",
            },
            policy: {
              version: 1,
              cross_family: { reviewer: effRevFam, oracle: "prefer_cross" },
              review: { arbitrate_after: 3, max_rounds: 9, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
              roles: { oracle: [], reviewer: [] },
              rules: [{ default: null, then: { action: "review" } }],
            },
          };
        }
        if (repo === pairedRepoB) {
          return {
            ok: true,
            source: "repo",
            path: `${pairedRepoB}/.owlgate/policy.yaml`,
            layers: { global: pairedGlobalHash ? "/home/dev/.config/owlgate/policy.yaml" : null, repo: `${pairedRepoB}/.owlgate/policy.yaml` },
            hashes: { global: pairedGlobalHash, repo: "PRB1" },
            fieldSources: {
              "cross_family.reviewer": pairedGlobalRevFam !== undefined ? "global" : "default",
              "review.max_rounds": "default",
              "roles.reviewer": "repo",
            },
            policy: {
              version: 1,
              cross_family: { reviewer: effRevFam, oracle: "prefer_cross" },
              review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
              roles: { oracle: [], reviewer: repoBReviewerRole },
              rules: [{ default: null, then: { action: "review" } }],
            },
          };
        }
        return {
          ok: true,
          source: "repo",
          path: `${pairedRepoC}/.owlgate/policy.yaml`,
          layers: { global: pairedGlobalHash ? "/home/dev/.config/owlgate/policy.yaml" : null, repo: `${pairedRepoC}/.owlgate/policy.yaml` },
          hashes: { global: pairedGlobalHash, repo: "PRC1" },
          fieldSources: {
            "cross_family.reviewer": pairedGlobalRevFam !== undefined ? "global" : "default",
            "roles.reviewer": "repo",
            "review.arbitrate_after": "repo",
          },
          policy: {
            version: 1,
            cross_family: { reviewer: effRevFam, oracle: "prefer_cross" },
            review: { arbitrate_after: 2, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
            roles: { oracle: [], reviewer: repoCReviewerRole },
            rules: [{ default: null, then: { action: "review" } }],
          },
        };
      };

      createPluginWorker({
        v1DbPath: join(tmpDir, "paired-f2-f4.sqlite"),
        now: () => pairedNowMs,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [
            { path: pairedRepoA, name: "repo-a" },
            { path: pairedRepoB, name: "repo-b" },
            { path: pairedRepoC, name: "repo-c" },
          ],
          runRemote: async (_env, args) => {
            const repoIdx = args.indexOf("--repo-root") >= 0 ? args.indexOf("--repo-root") : args.indexOf("--repo");
            const repoArg = repoIdx >= 0 ? args[repoIdx + 1]! : pairedRepoA;
            if (args[0] === "status") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: "1.9.1",
                    presence: pairedPresence,
                    paused: pairedPaused,
                    delegation: pairedPresence === "resting"
                      ? { presence: "resting", route: "lease", activeLease: { leaseId: "lease-p-1", scopeType: "global", repo: null, maxDecisions: 5, usedDecisions: 0, grantedAt: "2026-12-09T00:00:00.000Z", expiresAt: "2026-12-09T08:00:00.000Z" } }
                      : { presence: "online", route: "default_online" },
                    pipelines: [],
                    reviewers: [],
                    oracles: [],
                    policy: buildEffectivePairedPolicy(repoArg),
                    globalPolicy: {
                      ok: true,
                      scope: "global",
                      path: "/home/dev/.config/owlgate/policy.yaml",
                      exists: Boolean(pairedGlobalHash),
                      hash: pairedGlobalHash,
                      hashes: { global: pairedGlobalHash, repo: null },
                      layer: pairedGlobalRevFam !== undefined ? { cross_family: { reviewer: pairedGlobalRevFam } } : {},
                    },
                  },
                },
              };
            }
            if (args[0] === "config" && args[1] === "show") {
              if (args.includes("global")) {
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "config",
                    protocol_version: 1,
                    data: {
                      scope: "global",
                      path: "/home/dev/.config/owlgate/policy.yaml",
                      exists: Boolean(pairedGlobalHash),
                      hash: pairedGlobalHash,
                      hashes: { global: pairedGlobalHash, repo: null },
                      layer: pairedGlobalRevFam !== undefined ? { cross_family: { reviewer: pairedGlobalRevFam } } : {},
                    },
                  },
                };
              }
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: buildEffectivePairedPolicy(repoArg),
                },
              };
            }
            if (args[0] === "config" && args[1] === "set") {
              const patchIdx = args.indexOf("--patch");
              const patch = patchIdx >= 0 ? (JSON.parse(args[patchIdx + 1]!) as { cross_family?: { reviewer?: string; oracle?: string }; review?: Record<string, number> }) : {};
              if (args.includes("global")) {
                if (patch.cross_family?.reviewer !== undefined) pairedGlobalRevFam = patch.cross_family.reviewer;
                pairedGlobalHash = "PG2";
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "config",
                    protocol_version: 1,
                    data: {
                      updated: true,
                      scope: "global",
                      path: "/home/dev/.config/owlgate/policy.yaml",
                      hash: pairedGlobalHash,
                      policy: {
                        version: 1,
                        cross_family: { reviewer: pairedGlobalRevFam ?? "prefer_cross", oracle: "prefer_cross" },
                        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
                        roles: { oracle: [], reviewer: [] },
                        rules: [{ default: null, then: { action: "review" } }],
                      },
                    },
                  },
                };
              }
              const basePol = buildEffectivePairedPolicy(repoArg);
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: {
                    updated: true,
                    scope: "repo",
                    path: `${repoArg}/.owlgate/policy.yaml`,
                    hash: repoArg === pairedRepoB ? "PRB2" : "PRC2",
                    policy: {
                      ...basePol.policy,
                      review: { ...basePol.policy.review, ...(patch.review ?? {}) },
                    },
                  },
                },
              };
            }
            if (args[0] === "config" && args[1] === "unset") {
              pairedGlobalRevFam = undefined;
              pairedGlobalHash = null;
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: {
                    updated: true,
                    scope: "global",
                    path: "/home/dev/.config/owlgate/policy.yaml",
                    hash: "",
                    policy: {
                      version: 1,
                      cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
                      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
                      roles: { oracle: [], reviewer: [] },
                      rules: [{ default: null, then: { action: "review" } }],
                    },
                  },
                },
              };
            }
            if (args[0] === "pause" || args[0] === "resume") {
              pairedPaused = args[0] === "pause";
              return { ok: true, output: { schema_version: 1, ok: true, command: args[0], protocol_version: 1, data: { paused: pairedPaused } } };
            }
            if (args[0] === "presence") {
              pairedPresence = args[1] === "resting" ? "resting" : "online";
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "presence",
                  protocol_version: 1,
                  data: pairedPresence === "resting"
                    ? { presence: "resting", lease: { leaseId: "lease-p-1", scopeType: "global", repo: null, maxDecisions: 5, usedDecisions: 0, grantedAt: "2026-12-09T00:00:00.000Z", expiresAt: "2026-12-09T08:00:00.000Z" } }
                    : { presence: "online", revoked: 1 },
                },
              };
            }
            return { ok: false, output: null, error: "unexpected" };
          },
        },
      })({
        log: () => {},
        host: { call: async () => null },
        panels: {
          handle: (m, fn) => { pairedHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); },
          post: (event, payload) => { pairedPushes.push({ event, payload }); },
        },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      });

      await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: pairedRepoA });

      pairedPushes.length = 0;
      const gSaveRes = (await pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "global", expectHash: "PG1", patch: { cross_family: { reviewer: "require_cross" } } })) as V1ActionResult;
      expect(gSaveRes.ok).toBe(true);
      expect(gSaveRes.snapshot?.globalPolicy?.crossFamily?.reviewer).toBe("require_cross");
      expect(gSaveRes.snapshot?.policy.crossFamily?.reviewer).toBe("require_cross");
      expect(gSaveRes.snapshot?.policy.review.max_rounds).toBe(9);
      const gSavePush = pairedPushes.find((p) => p.event === "v1.snapshot.updated")?.payload as V1PanelSnapshot;
      expect(gSavePush?.policy.crossFamily?.reviewer).toBe("require_cross");
      expect(gSavePush?.policy.review.max_rounds).toBe(9);
      const aCachedAfterGSave = (await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: pairedRepoA, cachedOnly: true })) as V1PanelSnapshot;
      const aMaxAgeAfterGSave = (await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: pairedRepoA, maxAgeMs: 45_000 })) as V1PanelSnapshot;
      expect(aCachedAfterGSave.policy.crossFamily?.reviewer).toBe("require_cross");
      expect(aCachedAfterGSave.policy.review.max_rounds).toBe(9);
      expect(aMaxAgeAfterGSave.policy.crossFamily?.reviewer).toBe("require_cross");
      expect(aMaxAgeAfterGSave.policy.review.max_rounds).toBe(9);

      pairedPushes.length = 0;
      const gUnsetRes = (await pairedHandlers.get("v1.config.unset")!({ hostId: "env:Gcp", scope: "global", expectHash: "PG2", keys: ["cross_family.reviewer"] })) as V1ActionResult;
      expect(gUnsetRes.ok).toBe(true);
      expect(gUnsetRes.snapshot?.globalPolicy?.crossFamily?.reviewer).toBe("prefer_cross");
      expect(gUnsetRes.snapshot?.policy.crossFamily?.reviewer).toBe("prefer_cross");
      expect(gUnsetRes.snapshot?.policy.review.max_rounds).toBe(9);
      const aMaxAgeAfterGUnset = (await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: pairedRepoA, maxAgeMs: 45_000 })) as V1PanelSnapshot;
      expect(aMaxAgeAfterGUnset.policy.crossFamily?.reviewer).toBe("prefer_cross");
      expect(aMaxAgeAfterGUnset.policy.review.max_rounds).toBe(9);

      const showB = (await pairedHandlers.get("v1.config.show")!({ hostId: "env:Gcp", scope: "repo", repoRoot: pairedRepoB })) as V1ConfigShowResponse;
      expect(showB.ok).toBe(true);
      expect(showB.policy.fieldSources?.["roles.reviewer"]).toBe("repo");
      const saveB = (await pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: pairedRepoB, expectHash: "PRB1", patch: { review: { arbitrate_after: 2 } } })) as V1ActionResult;
      expect(saveB.ok).toBe(true);
      expect(saveB.policy?.fieldSources?.["roles.reviewer"]).toBe("repo");
      expect(saveB.policy?.fieldSources?.["review.arbitrate_after"]).toBe("repo");
      expect(saveB.policy?.fieldSources?.["review.max_rounds"]).not.toBe("repo");

      const saveC = (await pairedHandlers.get("v1.config.save")!({ hostId: "env:Gcp", scope: "repo", repoRoot: pairedRepoC, expectHash: "PRC1", patch: { review: { arbitrate_after: 2 } } })) as V1ActionResult;
      expect(saveC.ok).toBe(true);
      expect(saveC.policy?.fieldSources?.["roles.reviewer"]).toBe("repo");
      expect(saveC.policy?.fieldSources?.["review.max_rounds"]).not.toBe("repo");

      await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: pairedRepoB });
      pairedNowMs += 5_000;
      expect(((await pairedHandlers.get("v1.pause.set")!({ hostId: "env:Gcp", repoRoot: pairedRepoB, paused: true })) as V1ActionResult).ok).toBe(true);
      expect(((await pairedHandlers.get("v1.delegation.grantLease")!({ hostId: "env:Gcp", repoRoot: pairedRepoB, scopeType: "global" })) as V1ActionResult).ok).toBe(true);
      const pairedACached = (await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: pairedRepoA, cachedOnly: true })) as V1PanelSnapshot;
      const pairedAMaxAge = (await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: pairedRepoA, maxAgeMs: 45_000 })) as V1PanelSnapshot;
      expect(pairedACached.paused).toBe(true);
      expect(pairedACached.presence).toBe("resting");
      expect(pairedAMaxAge.paused).toBe(true);
      expect(pairedAMaxAge.presence).toBe("resting");
      expect(((await pairedHandlers.get("v1.pause.set")!({ hostId: "env:Gcp", repoRoot: pairedRepoA, paused: false })) as V1ActionResult).ok).toBe(true);
      expect(((await pairedHandlers.get("v1.delegation.revokeLease")!({ hostId: "env:Gcp", repoRoot: pairedRepoA })) as V1ActionResult).ok).toBe(true);
      const pairedBCached = (await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: pairedRepoB, cachedOnly: true })) as V1PanelSnapshot;
      const pairedBMaxAge = (await pairedHandlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: pairedRepoB, maxAgeMs: 45_000 })) as V1PanelSnapshot;
      expect(pairedBCached.paused).toBe(false);
      expect(pairedBCached.presence).toBe("online");
      expect(pairedBMaxAge.paused).toBe(false);
      expect(pairedBMaxAge.presence).toBe("online");
    } finally {
      if (prevXdg === undefined) delete process.env["XDG_CONFIG_HOME"];
      else process.env["XDG_CONFIG_HOME"] = prevXdg;
      if (prevAppData === undefined) delete process.env["APPDATA"];
      else process.env["APPDATA"] = prevAppData;
      if (prevGlobalPolicyEnv === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobalPolicyEnv;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("W1/W3/W4 worker: chains 3 rapid optimistic saves with 0 conflicts, persists & invalidates scopedPolicyCache:v1 across global saves/restarts, and caches/dedupes/invalidates v1.guidance.status", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-worker-w134-"));
    try {
      const storage = new Map<string, unknown>();
      let nowMs = 1_700_000_000_000;
      let globalOracleFam = "prefer_cross";
      let repoAOracleFam: string | undefined = undefined;
      let repoAMaxRounds = 6;
      let repoARevFam = "prefer_cross";
      let globalHash = "GH0";
      let repoAHash = "RH0";
      let guidanceEnabled = true;
      let guidanceStatusCliCalls = 0;
      let configShowCliCalls = 0;
      let configSaveCliCalls = 0;
      let releaseFirstSave: (() => void) | null = null;
      let holdFirstSave = false;
      let releaseGlobalSave: (() => void) | null = null;
      let holdGlobalSave = false;
      let holdGuidanceStatus = false;
      let releaseGuidanceStatus: (() => void) | null = null;
      let omitGuidanceStatusOnNextAction = false;

      const buildRemoteRepoPolicy = () => ({
        version: 1,
        review: {
          arbitrate_after: 3,
          max_rounds: repoAMaxRounds,
          rotate_after_rounds: 3,
          rotate_after_tokens: 400_000,
          timeout_minutes: 30,
        },
        cross_family: { reviewer: repoARevFam, oracle: repoAOracleFam ?? globalOracleFam },
        roles: { oracle: [], reviewer: [] },
        rules: [{ default: null, then: { action: "review" } }],
      });

      const buildRemoteGlobalPolicy = () => ({
        version: 1,
        review: {
          arbitrate_after: 3,
          max_rounds: 6,
          rotate_after_rounds: 3,
          rotate_after_tokens: 400_000,
          timeout_minutes: 30,
        },
        cross_family: { reviewer: "prefer_cross", oracle: globalOracleFam },
        roles: { oracle: [], reviewer: [] },
        rules: [{ default: null, then: { action: "review" } }],
      });

      const startWorker = () => {
        const fake = createFakeOrca({ storage });
        createPluginWorker({
          v1DbPath: join(tmpDir, "v1.sqlite"),
          now: () => nowMs,
          discoverHosts: async () => ({
            hosts: [
              { hostId: "local", label: "本地", kind: "local", platform: "linux" },
              { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", envId: "env-gcp", runtimeId: "rt-gcp", platform: "linux" },
            ],
          }),
          remoteOps: {
            listRepos: async () => [{ path: "/gcp/repoA", name: "repoA" }],
            runRemote: async (_env, args) => {
              if (args[0] === "status") {
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "status",
                    protocol_version: 1,
                    data: {
                      cliVersion: "1.10.1",
                      presence: "online",
                      paused: false,
                      reviewers: [],
                      oracles: [],
                      policy: {
                        ok: true,
                        source: "repo",
                        path: "/gcp/repoA/.owlgate/policy.yaml",
                        hashes: { global: globalHash, repo: repoAHash },
                        fieldSources: {
                          "cross_family.oracle": repoAOracleFam !== undefined ? "repo" : "global",
                          "review.max_rounds": "repo",
                          "cross_family.reviewer": "repo",
                        },
                        policy: buildRemoteRepoPolicy(),
                      },
                      globalPolicy: {
                        ok: true,
                        scope: "global",
                        path: "/home/dev/.config/owlgate/policy.yaml",
                        exists: true,
                        hash: globalHash,
                        hashes: { global: globalHash, repo: null },
                        layer: { cross_family: { oracle: globalOracleFam } },
                      },
                    },
                  },
                };
              }
              if (args[0] === "config" && args[1] === "show") {
                configShowCliCalls += 1;
                const isGlobal = args.includes("--scope") && args[args.indexOf("--scope") + 1] === "global";
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "config",
                    protocol_version: 1,
                    data: isGlobal
                      ? {
                          scope: "global",
                          path: "/home/dev/.config/owlgate/policy.yaml",
                          exists: true,
                          hash: globalHash,
                          hashes: { global: globalHash, repo: null },
                          layer: { cross_family: { oracle: globalOracleFam } },
                          policy: buildRemoteGlobalPolicy(),
                        }
                      : {
                          scope: "repo",
                          source: "repo",
                          path: "/gcp/repoA/.owlgate/policy.yaml",
                          hashes: { global: globalHash, repo: repoAHash },
                          fieldSources: {
                            "cross_family.oracle": repoAOracleFam !== undefined ? "repo" : "global",
                            "review.max_rounds": "repo",
                            "cross_family.reviewer": "repo",
                          },
                          policy: buildRemoteRepoPolicy(),
                        },
                  },
                };
              }
              if (args[0] === "config" && args[1] === "set") {
                configSaveCliCalls += 1;
                const isGlobal = args.includes("--scope") && args[args.indexOf("--scope") + 1] === "global";
                const expectIdx = args.indexOf("--expect-hash");
                const expectHash = expectIdx >= 0 ? args[expectIdx + 1] : undefined;
                const patchIdx = args.indexOf("--patch");
                const patch = JSON.parse(patchIdx >= 0 ? (args[patchIdx + 1] ?? "{}") : "{}") as Record<string, unknown>;
                if (isGlobal) {
                  if (holdGlobalSave) {
                    holdGlobalSave = false;
                    await new Promise<void>((r) => { releaseGlobalSave = r; });
                  }
                  if (expectHash && expectHash !== globalHash) {
                    return { ok: false, output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: "hash mismatch" } }, error: "hash mismatch" };
                  }
                  if (patch["cross_family"] && typeof (patch["cross_family"] as Record<string, unknown>)["oracle"] === "string") {
                    globalOracleFam = (patch["cross_family"] as Record<string, string>)["oracle"]!;
                  }
                  globalHash = `GH${configSaveCliCalls}`;
                  return {
                    ok: true,
                    output: {
                      schema_version: 1,
                      ok: true,
                      command: "config",
                      protocol_version: 1,
                      data: {
                        path: "/home/dev/.config/owlgate/policy.yaml",
                        hash: globalHash,
                        policy: buildRemoteGlobalPolicy(),
                      },
                    },
                  };
                }
                if (holdFirstSave) {
                  holdFirstSave = false;
                  await new Promise<void>((r) => { releaseFirstSave = r; });
                }
                if (expectHash && expectHash !== repoAHash) {
                  return { ok: false, output: { schema_version: 1, ok: false, command: "config", protocol_version: 1, error: { code: "POLICY_CONFLICT", message: `expected ${repoAHash} got ${expectHash}` } }, error: "conflict" };
                }
                if (patch["cross_family"] && typeof (patch["cross_family"] as Record<string, unknown>)["oracle"] === "string") {
                  repoAOracleFam = (patch["cross_family"] as Record<string, string>)["oracle"]!;
                }
                if (patch["review"] && typeof (patch["review"] as Record<string, unknown>)["max_rounds"] === "number") {
                  repoAMaxRounds = (patch["review"] as Record<string, number>)["max_rounds"]!;
                }
                if (patch["cross_family"] && typeof (patch["cross_family"] as Record<string, unknown>)["reviewer"] === "string") {
                  repoARevFam = (patch["cross_family"] as Record<string, string>)["reviewer"]!;
                }
                repoAHash = `RH${configSaveCliCalls}`;
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "config",
                    protocol_version: 1,
                    data: {
                      path: "/gcp/repoA/.owlgate/policy.yaml",
                      repoPath: "/gcp/repoA/.owlgate/policy.yaml",
                      hash: repoAHash,
                      repoHash: repoAHash,
                      globalHash,
                      policy: buildRemoteRepoPolicy(),
                    },
                  },
                };
              }
              if (args[0] === "guidance" && args[1] === "status") {
                guidanceStatusCliCalls += 1;
                if (holdGuidanceStatus) {
                  holdGuidanceStatus = false;
                  await new Promise<void>((r) => { releaseGuidanceStatus = r; });
                }
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "guidance",
                    protocol_version: 1,
                    data: { enabled: guidanceEnabled, agents: [] },
                  },
                };
              }
              if (args[0] === "guidance" && (args[1] === "off" || args[1] === "on")) {
                guidanceEnabled = args[1] === "on";
                const omit = omitGuidanceStatusOnNextAction;
                omitGuidanceStatusOnNextAction = false;
                return {
                  ok: true,
                  output: {
                    schema_version: 1,
                    ok: true,
                    command: "guidance",
                    protocol_version: 1,
                    data: omit ? {} : { enabled: guidanceEnabled, agents: [] },
                  },
                };
              }
              return { ok: false, output: null, error: `unexpected args: ${args.join(" ")}` };
            },
          },
        })(fake.api);
        return fake;
      };

      const w1 = startWorker();
      await w1.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/gcp/repoA" });

      holdFirstSave = true;
      const pSave1 = w1.handlers.get("v1.config.save")!({
        hostId: "env:Gcp",
        scope: "repo",
        repoRoot: "/gcp/repoA",
        expectHash: "RH0",
        patch: { cross_family: { oracle: "any" } },
      }) as Promise<V1ActionResult>;
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      const pSave2 = w1.handlers.get("v1.config.save")!({
        hostId: "env:Gcp",
        scope: "repo",
        repoRoot: "/gcp/repoA",
        expectHash: "RH0",
        patch: { review: { max_rounds: 9 } },
      }) as Promise<V1ActionResult>;
      const pSave3 = w1.handlers.get("v1.config.save")!({
        hostId: "env:Gcp",
        scope: "repo",
        repoRoot: "/gcp/repoA",
        expectHash: "RH0",
        patch: { cross_family: { reviewer: "require_cross" } },
      }) as Promise<V1ActionResult>;
      releaseFirstSave!();
      const [r1, r2, r3] = await Promise.all([pSave1, pSave2, pSave3]);
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(true);
      expect(r3.ok).toBe(true);
      expect(r1.conflict).toBeFalsy();
      expect(r2.conflict).toBeFalsy();
      expect(r3.conflict).toBeFalsy();
      expect(r3.policy?.crossFamily?.oracle).toBe("any");
      expect(r3.policy?.review.max_rounds).toBe(9);
      expect(r3.policy?.crossFamily?.reviewer).toBe("require_cross");
      expect(configSaveCliCalls).toBe(2);

      repoAOracleFam = undefined;
      configShowCliCalls = 0;
      const show1 = (await w1.handlers.get("v1.config.show")!({
        hostId: "env:Gcp",
        scope: "repo",
        repoRoot: "/gcp/repoA",
      })) as V1ConfigShowResponse;
      expect(show1.ok).toBe(true);
      expect(show1.policy.crossFamily.oracle).toBe("prefer_cross");
      expect(configShowCliCalls).toBe(1);

      const showCached = (await w1.handlers.get("v1.config.show")!({
        hostId: "env:Gcp",
        scope: "repo",
        repoRoot: "/gcp/repoA",
        maxAgeMs: 45_000,
      })) as V1ConfigShowResponse;
      expect(showCached.ok).toBe(true);
      expect(showCached.cached).toBe(true);
      expect(configShowCliCalls).toBe(1);

      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      const w2 = startWorker();
      const showAfterRestart = (await w2.handlers.get("v1.config.show")!({
        hostId: "env:Gcp",
        scope: "repo",
        repoRoot: "/gcp/repoA",
        cachedOnly: true,
      })) as V1ConfigShowResponse;
      expect(showAfterRestart.ok).toBe(true);
      expect(showAfterRestart.cached).toBe(true);
      expect(showAfterRestart.policy.crossFamily.oracle).toBe("prefer_cross");
      expect(configShowCliCalls).toBe(1);

      holdGlobalSave = true;
      const pGlobalSave = w2.handlers.get("v1.config.save")!({
        hostId: "env:Gcp",
        scope: "global",
        expectHash: globalHash,
        patch: { cross_family: { oracle: "any" } },
      }) as Promise<V1ActionResult>;
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      const pShowDuringGlobal = w2.handlers.get("v1.config.show")!({
        hostId: "env:Gcp",
        scope: "repo",
        repoRoot: "/gcp/repoA",
        maxAgeMs: 45_000,
      }) as Promise<V1ConfigShowResponse>;
      releaseGlobalSave!();
      const [gSaveRes, repoAfterGlobal] = await Promise.all([pGlobalSave, pShowDuringGlobal]);
      expect(gSaveRes.ok).toBe(true);
      expect(repoAfterGlobal.ok).toBe(true);
      expect(repoAfterGlobal.cached).not.toBe(true);
      expect(repoAfterGlobal.policy.crossFamily.oracle).toBe("any");

      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      const w3 = startWorker();
      const cachedAfterGlobalRestart = (await w3.handlers.get("v1.config.show")!({
        hostId: "env:Gcp",
        scope: "repo",
        repoRoot: "/gcp/repoA",
        cachedOnly: true,
      })) as V1ConfigShowResponse;
      expect(cachedAfterGlobalRestart.ok).toBe(true);
      expect(cachedAfterGlobalRestart.policy.crossFamily.oracle).toBe("any");

      guidanceStatusCliCalls = 0;
      holdGuidanceStatus = true;
      const [g1, g2] = await Promise.all([
        w3.handlers.get("v1.guidance.status")!({ hostId: "env:Gcp" }) as Promise<V1GuidanceStatusResponse>,
        (async () => {
          for (let i = 0; i < 4; i += 1) await Promise.resolve();
          const p = w3.handlers.get("v1.guidance.status")!({ hostId: "env:Gcp" }) as Promise<V1GuidanceStatusResponse>;
          releaseGuidanceStatus!();
          return p;
        })(),
      ]);
      expect(g1.ok).toBe(true);
      expect(g2.ok).toBe(true);
      expect(guidanceStatusCliCalls).toBe(1);

      nowMs += 5 * 60_000;
      const g3 = (await w3.handlers.get("v1.guidance.status")!({ hostId: "env:Gcp" })) as V1GuidanceStatusResponse;
      expect(g3.ok).toBe(true);
      expect(g3.cached).toBe(true);
      expect(guidanceStatusCliCalls).toBe(1);

      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      const w4 = startWorker();
      const gRestart = (await w4.handlers.get("v1.guidance.status")!({ hostId: "env:Gcp" })) as V1GuidanceStatusResponse;
      expect(gRestart.ok).toBe(true);
      expect(gRestart.cached).toBe(true);
      expect(gRestart.status?.enabled).toBe(true);
      expect(guidanceStatusCliCalls).toBe(1);

      await w4.handlers.get("v1.guidance.action")!({ hostId: "env:Gcp", action: "off" });
      const gAfterOff = (await w4.handlers.get("v1.guidance.status")!({ hostId: "env:Gcp" })) as V1GuidanceStatusResponse;
      expect(gAfterOff.ok).toBe(true);
      expect(gAfterOff.cached).toBe(true);
      expect(gAfterOff.status?.enabled).toBe(false);
      expect(guidanceStatusCliCalls).toBe(1);

      omitGuidanceStatusOnNextAction = true;
      await w4.handlers.get("v1.guidance.action")!({ hostId: "env:Gcp", action: "on" });
      const gAfterOn = (await w4.handlers.get("v1.guidance.status")!({ hostId: "env:Gcp" })) as V1GuidanceStatusResponse;
      expect(gAfterOn.ok).toBe(true);
      expect(gAfterOn.status?.enabled).toBe(true);
      expect(guidanceStatusCliCalls).toBe(2);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rev-429222a1 F4: promoting from repo B while snapshot is on repo A does not repopulate stale repo A policy in-memory or after worker restart (in-place & reload fallback)", async () => {
    for (const promotePath of ["in-place", "reload-fallback"] as const) {
      const tmpDir = mkdtempSync(join(tmpdir(), `owlgate-worker-f4-${promotePath}-`));
      try {
        const storage = new Map<string, unknown>();
        let nowMs = 1_700_000_000_000;
        let globalOracleFam = "prefer_cross";
        let repoBOracleFamOverride: string | undefined = "any";
        let globalHash = "GH1";
        let repoAHash = "RHA1";
        let repoBHash = "RHB1";

        const makeRepoPolObj = (isB: boolean) => ({
          version: 1,
          review: {
            arbitrate_after: 3,
            max_rounds: 6,
            rotate_after_rounds: 3,
            rotate_after_tokens: 400_000,
            timeout_minutes: 30,
          },
          cross_family: { reviewer: "prefer_cross", oracle: isB ? (repoBOracleFamOverride ?? globalOracleFam) : globalOracleFam },
          roles: { oracle: [], reviewer: [] },
          rules: [{ default: null, then: { action: "review" } }],
        });

        const startWorker = () => {
          const fake = createFakeOrca({ storage });
          createPluginWorker({
            v1DbPath: join(tmpDir, "v1.sqlite"),
            now: () => nowMs,
            discoverHosts: async () => ({
              hosts: [
                { hostId: "local", label: "本地", kind: "local", platform: "linux" },
                { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp", envId: "env-gcp", runtimeId: "rt-gcp", platform: "linux" },
              ],
            }),
            remoteOps: {
              listRepos: async () => [
                { path: "/gcp/repoA", name: "repoA" },
                { path: "/gcp/repoB", name: "repoB" },
              ],
              runRemote: async (_env, args) => {
                const rrIdx = args.indexOf("--repo-root");
                const repoRoot = rrIdx >= 0 ? (args[rrIdx + 1] ?? "/gcp/repoA") : "/gcp/repoA";
                const isB = repoRoot === "/gcp/repoB";
                if (args[0] === "status") {
                  return {
                    ok: true,
                    output: {
                      schema_version: 1,
                      ok: true,
                      command: "status",
                      protocol_version: 1,
                      data: {
                        cliVersion: "1.10.1",
                        presence: "online",
                        paused: false,
                        reviewers: [],
                        oracles: [],
                        policy: {
                          ok: true,
                          source: "repo",
                          path: `${repoRoot}/.owlgate/policy.yaml`,
                          hashes: { global: globalHash, repo: isB ? repoBHash : repoAHash },
                          fieldSources: { "cross_family.oracle": isB && repoBOracleFamOverride !== undefined ? "repo" : "global" },
                          policy: makeRepoPolObj(isB),
                        },
                        globalPolicy: {
                          ok: true,
                          scope: "global",
                          path: "/home/dev/.config/owlgate/policy.yaml",
                          exists: true,
                          hash: globalHash,
                          hashes: { global: globalHash, repo: null },
                          layer: { cross_family: { oracle: globalOracleFam } },
                        },
                      },
                    },
                  };
                }
                if (args[0] === "config" && args[1] === "show") {
                  return {
                    ok: true,
                    output: {
                      schema_version: 1,
                      ok: true,
                      command: "config",
                      protocol_version: 1,
                      data: {
                        scope: "repo",
                        source: "repo",
                        path: `${repoRoot}/.owlgate/policy.yaml`,
                        hashes: { global: globalHash, repo: isB ? repoBHash : repoAHash },
                        fieldSources: { "cross_family.oracle": isB && repoBOracleFamOverride !== undefined ? "repo" : "global" },
                        policy: makeRepoPolObj(isB),
                      },
                    },
                  };
                }
                if (args[0] === "config" && args[1] === "promote") {
                  globalOracleFam = "any";
                  repoBOracleFamOverride = undefined;
                  globalHash = "GH2";
                  repoBHash = "RHB2";
                  return {
                    ok: true,
                    output: {
                      schema_version: 1,
                      ok: true,
                      command: "config",
                      protocol_version: 1,
                      data: {
                        repoPath: "/gcp/repoB/.owlgate/policy.yaml",
                        globalPath: "/home/dev/.config/owlgate/policy.yaml",
                        repoHash: repoBHash,
                        globalHash,
                        ...(promotePath === "in-place" ? { policy: makeRepoPolObj(true) } : { policy: { invalid: true } }),
                      },
                    },
                  };
                }
                return { ok: false, output: null, error: `unexpected: ${args.join(" ")}` };
              },
            },
          })(fake.api);
          return fake;
        };

        const w1 = startWorker();
        await w1.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/gcp/repoA" });
        const showB = (await w1.handlers.get("v1.config.show")!({
          hostId: "env:Gcp",
          scope: "repo",
          repoRoot: "/gcp/repoB",
        })) as V1ConfigShowResponse;
        expect(showB.policy.crossFamily.oracle).toBe("any");

        const promRes = (await w1.handlers.get("v1.config.promote")!({
          hostId: "env:Gcp",
          repoRoot: "/gcp/repoB",
          keys: ["cross_family.oracle"],
          expectRepoHash: "RHB1",
          expectGlobalHash: "GH1",
        })) as V1ActionResult;
        expect(promRes.ok).toBe(true);

        const cachedShowA = (await w1.handlers.get("v1.config.show")!({
          hostId: "env:Gcp",
          scope: "repo",
          repoRoot: "/gcp/repoA",
          cachedOnly: true,
        })) as V1ConfigShowResponse;
        expect(cachedShowA.cached).toBe(false);
        expect(cachedShowA.ok).toBe(false);

        const cachedSnapA = (await w1.handlers.get("v1.snapshot")!({
          hostId: "env:Gcp",
          repoRoot: "/gcp/repoA",
          cachedOnly: true,
        })) as V1PanelSnapshot | null;
        expect(cachedSnapA).not.toBeNull();
        expect(cachedSnapA?.overlay).toBe(true);
        expect(cachedSnapA?.policyPlaceholder).toBe(true);
        expect(cachedSnapA?.policy.path).toBe("");

        for (let i = 0; i < 8; i += 1) await Promise.resolve();
        const wRestart = startWorker();
        const restartCachedShowA = (await wRestart.handlers.get("v1.config.show")!({
          hostId: "env:Gcp",
          scope: "repo",
          repoRoot: "/gcp/repoA",
          cachedOnly: true,
        })) as V1ConfigShowResponse;
        expect(restartCachedShowA.cached).toBe(false);
        const restartCachedSnapA = (await wRestart.handlers.get("v1.snapshot")!({
          hostId: "env:Gcp",
          repoRoot: "/gcp/repoA",
          cachedOnly: true,
        })) as V1PanelSnapshot | null;
        expect(restartCachedSnapA).not.toBeNull();
        expect(restartCachedSnapA?.overlay).toBe(true);
        expect(restartCachedSnapA?.policyPlaceholder).toBe(true);
        expect(restartCachedSnapA?.policy.path).toBe("");

        const freshShowA = (await wRestart.handlers.get("v1.config.show")!({
          hostId: "env:Gcp",
          scope: "repo",
          repoRoot: "/gcp/repoA",
          maxAgeMs: 45_000,
        })) as V1ConfigShowResponse;
        expect(freshShowA.ok).toBe(true);
        expect(freshShowA.policy.crossFamily.oracle).toBe("any");

        const freshSnapA = (await wRestart.handlers.get("v1.snapshot")!({
          hostId: "env:Gcp",
          repoRoot: "/gcp/repoA",
          maxAgeMs: 45_000,
        })) as V1PanelSnapshot;
        expect(freshSnapA.policy.crossFamily.oracle).toBe("any");
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  });

  it("v1.10.2 closing (#3/#4/#7/#8/#10/#11/#12): host-level overlay & concurrent cross-repo dedupe, local async guidance cache, subprocess single-probe models, event/diag debounce + legacy key cleanup, and stale shim auto-repair", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-closing-worker-"));
    try {
      const storage = new Map<string, unknown>([
        ["diagnostics:logs", [{ at: "old", level: "info", source: "worker", event: "old", detail: "old" }]],
        ["knownHosts", ["local", "env:Gcp"]],
        ["host", "env:Gcp"],
        ["snapshot:local", { stale: true }],
        ["snapshot:env:Gcp", { stale: true }],
        ["models:env:Gcp", { models: [] }],
        ["activeHost", "local"],
        ["panelTab", "reviewer"],
        ["settingsTab", "review"],
        ["settingsScope", "__global__"],
        ["followWorkspace", false],
        ["listScope", "worktree"],
        ["panel.snapshot", { hostId: "local" }],
      ]);
      const storageSetCounts = new Map<string, number>();
      const deletedKeys: string[] = [];
      let nowMs = 1_750_000_000_000;
      const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const events = new Map<string, () => Promise<void> | void>();
      const posted: Array<{ event: string; payload: unknown }> = [];

      const mkPolicyPayload = (repo: string, hash: string, maxRounds: number) => ({
        ok: true,
        source: "repo",
        path: `${repo}/.owlgate/policy.yaml`,
        layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: `${repo}/.owlgate/policy.yaml` },
        hashes: { global: "GH1", repo: hash },
        policy: {
          version: 1,
          cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
          review: { arbitrate_after: 3, max_rounds: maxRounds },
          roles: {
            oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
            reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
          },
          rules: [{ default: true, then: { action: "review" } }],
        },
      });

      let statusAllCalls = 0;
      let releaseStatusA: (() => void) | null = null;
      const remoteOps: RemoteHostOps = {
        runRemote: async (_env, args) => {
          if (args[0] === "status") {
            statusAllCalls += 1;
            const repoIdx = args.indexOf("--repo-root");
            const reqRepo = repoIdx >= 0 ? args[repoIdx + 1]! : "/gcp/repoA";
            if (statusAllCalls === 1) {
              await new Promise<void>((r) => { releaseStatusA = r; });
            }
            const isB = reqRepo === "/gcp/repoB";
            return {
              ok: true,
              output: {
                schema_version: 1,
                ok: true,
                command: "status",
                protocol_version: 1,
                data: {
                  cliVersion: "1.11.0",
                  presence: "online",
                  paused: false,
                  delegation: { presence: "online", route: "default_online" },
                  pipelines: [
                    {
                      worktreePath: "/gcp/repoA",
                      repo: "owner/repo",
                      branch: "main",
                      updatedAt: new Date(nowMs).toISOString(),
                      state: "pass",
                      totals: { durationMs: null, tokens: null, findings: 0, resolved: 0, open: 0 },
                      steps: [
                        {
                          key: "rev-host-1#1",
                          caseId: "rev-host-1",
                          role: "reviewer",
                          kind: "review",
                          label: "审查 R1",
                          round: 1,
                          agent: "codex",
                          model: "gpt-6.2-astra",
                          effort: "high",
                          family: "openai",
                          startedAt: new Date(nowMs).toISOString(),
                          endedAt: new Date(nowMs).toISOString(),
                          durationMs: null,
                          tokens: null,
                          verdict: "pass",
                          conclusion: "PASS",
                          summary: null,
                          trigger: { kind: "manual", ruleIndex: null, reason: "", headSha: null },
                          raised: [],
                          resolved: [],
                          sessionId: null,
                          terminalHandle: null,
                          sessionAlive: false,
                        },
                      ],
                      findings: [],
                    },
                  ],
                  policy: mkPolicyPayload(reqRepo, isB ? "HASH-B" : "HASH-A", isB ? 4 : 6),
                  globalPolicy: {
                    ok: true,
                    scope: "global",
                    path: "/home/dev/.config/owlgate/policy.yaml",
                    exists: true,
                    hash: "GH1",
                    layer: { review: { max_rounds: 6 } },
                  },
                },
              },
            };
          }
          if (args[0] === "config" && args[1] === "show") {
            const repoIdx = args.indexOf("--repo-root");
            const reqRepo = repoIdx >= 0 ? args[repoIdx + 1]! : "/gcp/repoA";
            const isB = reqRepo === "/gcp/repoB";
            return {
              ok: true,
              output: {
                schema_version: 1,
                ok: true,
                command: "config",
                protocol_version: 1,
                data: mkPolicyPayload(reqRepo, isB ? "HASH-B" : "HASH-A", isB ? 4 : 6),
              },
            };
          }
          return { ok: false, output: null, error: `unexpected ${args.join(" ")}` };
        },
        listRepos: async () => [
          { path: "/gcp/repoA", name: "repoA" },
          { path: "/gcp/repoB", name: "repoB" },
        ],
      };

      const orca: OrcaWorkerApi = {
        log: () => {},
        host: {
          call: async (method) => {
            if (method === "workspace.list") return { workspaces: [], projects: [], activeWorkspaceId: null };
            return null;
          },
        },
        panels: {
          handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => Promise<unknown>); },
          post: (event, payload) => { posted.push({ event, payload }); },
        },
        hooks: { on: () => {} },
        events: { on: (ev, fn) => { events.set(ev, fn as () => Promise<void> | void); } },
        storage: {
          get: async (k) => storage.get(k),
          set: async (k, v) => {
            storageSetCounts.set(k, (storageSetCounts.get(k) ?? 0) + 1);
            storage.set(k, v);
          },
          keys: async () => Array.from(storage.keys()),
          delete: async (k) => {
            deletedKeys.push(k);
            storage.delete(k);
          },
        },
      };

      let installedAgentProbeCalls = 0;
      let repairCalls = 0;
      const dbPath = join(tmpDir, "owlgate.v1.sqlite");
      const homeFake = join(tmpDir, "home");
      mkdirSync(homeFake, { recursive: true });
      const worker = createPluginWorker({
        v1DbPath: dbPath,
        agentDebounceMs: 10,
        now: () => nowMs,
        remoteOps,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local", platform: "linux" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", platform: "linux" },
          ],
        }),
        listInstalledAgents: async () => {
          installedAgentProbeCalls += 1;
          return [{ id: "claude", name: "Claude" }];
        },
        repairLocalCliShim: () => {
          repairCalls += 1;
          return { repaired: true, installedPath: join(homeFake, ".local", "bin", "owlgate"), reason: "repaired" };
        },
      });
      worker(orca);
      for (let i = 0; i < 24; i += 1) await Promise.resolve();

      expect(repairCalls).toBe(1);
      for (const keep of ["activeHost", "panelTab", "settingsTab", "settingsScope", "followWorkspace", "listScope", "panel.snapshot"]) {
        expect(storage.has(keep)).toBe(true);
      }

      const snapAPromise = handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/gcp/repoA" }) as Promise<V1PanelSnapshot>;
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      const snapBPromise = handlers.get("v1.snapshot")!({ hostId: "env:Gcp", repoRoot: "/gcp/repoB" }) as Promise<V1PanelSnapshot>;
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      releaseStatusA!();
      const [snapA, snapB] = await Promise.all([snapAPromise, snapBPromise]);
      expect(statusAllCalls).toBe(1);
      expect(snapA.repoRoot).toBe("/gcp/repoA");
      expect(snapA.policy.hashes?.repo).toBe("HASH-A");
      expect(snapB.repoRoot).toBe("/gcp/repoB");
      expect(snapB.policy.hashes?.repo).toBe("HASH-B");
      expect(snapB.policy.hashes?.repo).not.toBe("HASH-A");
      expect(snapB.pipelines).toHaveLength(1);

      const cachedRepoB = (await handlers.get("v1.snapshot")!({
        hostId: "env:Gcp",
        repoRoot: "/gcp/repoB",
        cachedOnly: true,
      })) as V1PanelSnapshot;
      expect(cachedRepoB.repoRoot).toBe("/gcp/repoB");
      expect(cachedRepoB.policy.hashes?.repo).toBe("HASH-B");
      expect(cachedRepoB.overlay).toBe(true);

      const cachedRepoC = (await handlers.get("v1.snapshot")!({
        hostId: "env:Gcp",
        repoRoot: "/gcp/repoC",
        cachedOnly: true,
      })) as V1PanelSnapshot;
      expect(cachedRepoC.repoRoot).toBe("/gcp/repoC");
      expect(cachedRepoC.policyPlaceholder).toBe(true);
      expect(cachedRepoC.policy.hashes).toBeUndefined();

      const maxAgeRepoB = (await handlers.get("v1.snapshot")!({
        hostId: "env:Gcp",
        repoRoot: "/gcp/repoB",
        maxAgeMs: 45_000,
      })) as V1PanelSnapshot;
      expect(statusAllCalls).toBe(1);
      expect(maxAgeRepoB.repoRoot).toBe("/gcp/repoB");
      expect(maxAgeRepoB.policy.hashes?.repo).toBe("HASH-B");

      const gLocal1 = (await handlers.get("v1.guidance.status")!({ hostId: "local" })) as V1GuidanceStatusResponse;
      expect(gLocal1.ok).toBe(true);
      expect(installedAgentProbeCalls).toBe(1);
      const gLocal2 = (await handlers.get("v1.guidance.status")!({ hostId: "local" })) as V1GuidanceStatusResponse;
      expect(gLocal2.ok).toBe(true);
      expect(gLocal2.cached).toBe(true);
      expect(installedAgentProbeCalls).toBe(1);

      const gOff = (await handlers.get("v1.guidance.action")!({ hostId: "local", action: "off" })) as {
        ok: boolean;
        status?: { enabled: boolean };
      };
      expect(gOff.ok).toBe(true);
      expect(gOff.status?.enabled).toBe(false);
      expect(installedAgentProbeCalls).toBe(1);

      const gForce = (await handlers.get("v1.guidance.status")!({ hostId: "local", force: true })) as V1GuidanceStatusResponse;
      expect(gForce.ok).toBe(true);
      expect(installedAgentProbeCalls).toBe(2);

      await handlers.get("v1.activeHost.set")!({ hostId: "local" });
      posted.length = 0;
      events.get("agent.status.changed")!();
      events.get("agent.status.changed")!();
      events.get("agent.status.changed")!();
      expect(posted.filter((p) => p.event === "v1.snapshot.updated")).toHaveLength(0);
      await new Promise((r) => setTimeout(r, 40));
      expect(posted.filter((p) => p.event === "v1.snapshot.updated")).toHaveLength(1);

      const diagSetsBefore = storageSetCounts.get("diagnosticLogs") ?? 0;
      await handlers.get("v1.ping")!({ hostId: "local" });
      await handlers.get("v1.ping")!({ hostId: "local" });
      await handlers.get("v1.ping")!({ hostId: "local" });
      expect(storageSetCounts.get("diagnosticLogs") ?? 0).toBe(diagSetsBefore);
      await deactivate();
      expect(storageSetCounts.get("diagnosticLogs") ?? 0).toBe(diagSetsBefore + 1);

      activateSyncTerminals();
      clearOrcaEnvCaches();
      const subCalls: string[] = [];
      let capturedNonce = "";
      const probePayloadB64 = Buffer.from(
        JSON.stringify({
          ok: true,
          agents: ["claude", "codex"],
          instErr: null,
          modelsByAgent: {
            claude: { ok: true, result: { models: [{ id: "claude-opus-5-5" }] } },
            codex: { ok: true, result: { models: [{ id: "gpt-6.2-astra" }] } },
          },
        }),
        "utf8",
      ).toString("base64");
      const subModelsRes = await listModelsViaOrca("ProbeBox", "orca", async (_bin, args) => {
        subCalls.push(args.join(" "));
        if (args[0] === "worktree" && args[1] === "list") {
          return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/home/dev/repo" }] } };
        }
        if (args[0] === "terminal" && args[1] === "create") {
          const cmdIdx = args.indexOf("--command");
          const cmd = cmdIdx >= 0 ? args[cmdIdx + 1]! : "";
          capturedNonce = /-BEGIN-B64:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
          return { ok: true, result: { terminal: { handle: "term-probe-1" } } };
        }
        if (args[0] === "terminal" && args[1] === "read") {
          return {
            ok: true,
            result: {
              terminal: {
                tail: [`@@OG-BEGIN-B64:${capturedNonce}`, probePayloadB64, `@@OG-END:${capturedNonce} 0`],
                nextCursor: 3,
                latestCursor: 3,
              },
            },
          };
        }
        return { ok: false, error: `unexpected ${args.join(" ")}` };
      });
      expect(subModelsRes.models.map((m) => m.id)).toEqual(["claude/claude-opus-5-5", "codex/gpt-6.2-astra"]);
      expect(subCalls.some((c) => c.startsWith("agent models"))).toBe(false);
      await clearSyncTerminals({ deactivate: false });

      if (process.platform !== "win32") {
        const shimHome = join(tmpDir, "shim-home");
        const shimBin = join(shimHome, ".local", "bin");
        const shimPath = join(shimBin, "owlgate");
        mkdirSync(shimBin, { recursive: true });
        expect(repairStaleManagedLocalCliShim(process.cwd(), shimHome, "linux", process.execPath).reason).toBe("absent");

        const oldPluginDir = join(shimHome, ".config", "orca", "plugins", "matrix7095.owlgate", "deadbeef", "bin");
        const oldEntry = join(oldPluginDir, "owlgate.mjs");
        writeFileSync(
          shimPath,
          `#!/bin/sh\n# owlgate-plugin-shim\nELECTRON_RUN_AS_NODE=1 exec '${process.execPath}' '${oldEntry}' "$@"\n`,
          { encoding: "utf8", mode: 0o755 },
        );
        const rep = repairStaleManagedLocalCliShim(process.cwd(), shimHome, "linux", process.execPath);
        expect(rep.repaired).toBe(true);
        expect(rep.reason).toBe("repaired");
        expect(readFileSync(shimPath, "utf8")).toContain(join(process.cwd(), "bin", "owlgate.mjs"));
        expect(repairStaleManagedLocalCliShim(process.cwd(), shimHome, "linux", process.execPath).reason).toBe("up_to_date");

        writeFileSync(shimPath, "#!/bin/sh\necho custom-user-cli\n", { encoding: "utf8", mode: 0o755 });
        const untouched = repairStaleManagedLocalCliShim(process.cwd(), shimHome, "linux", process.execPath);
        expect(untouched.repaired).toBe(false);
        expect(untouched.reason).toBe("unmanaged");
        expect(readFileSync(shimPath, "utf8")).toContain("custom-user-cli");

        const symTarget = join(tmpDir, "user-custom-owlgate.sh");
        writeFileSync(symTarget, "#!/bin/sh\necho symlink-cli\n", { encoding: "utf8", mode: 0o755 });
        rmSync(shimPath, { force: true });
        symlinkSync(symTarget, shimPath);
        const symRes = repairStaleManagedLocalCliShim(process.cwd(), shimHome, "linux", process.execPath);
        expect(symRes.repaired).toBe(false);
        expect(symRes.reason).toBe("unmanaged");
        expect(lstatSync(shimPath).isSymbolicLink()).toBe(true);
      }

      const winHome = join(tmpDir, "win-shim-home");
      const prevLocalAppData = process.env["LOCALAPPDATA"];
      process.env["LOCALAPPDATA"] = join(winHome, "AppData", "Local");
      try {
        const winBinDir = join(process.env["LOCALAPPDATA"], "owlgate");
        const winShimPath = join(winBinDir, "owlgate.cmd");
        mkdirSync(winBinDir, { recursive: true });
        const existingOldPluginEntry = join(
          winHome,
          "AppData",
          "Roaming",
          "orca",
          "plugins",
          "matrix7095.owlgate",
          "oldhash",
          "bin",
          "owlgate.mjs",
        );
        mkdirSync(join(existingOldPluginEntry, ".."), { recursive: true });
        writeFileSync(existingOldPluginEntry, "// existing old plugin\n", "utf8");
        const unmarkedLegacyWinShim =
          `@echo off\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"C:\\Program Files\\Orca\\Orca.exe" "${existingOldPluginEntry}" %*\r\n`;
        writeFileSync(winShimPath, unmarkedLegacyWinShim, "utf8");
        const legacyRes = repairStaleManagedLocalCliShim(process.cwd(), winHome, "win32", "C:\\Node\\node.exe");
        expect(legacyRes.repaired).toBe(false);
        expect(legacyRes.reason).toBe("unmanaged");
        expect(readFileSync(winShimPath, "utf8")).toBe(unmarkedLegacyWinShim);

        const markedStaleWinShim =
          `@echo off\r\nrem owlgate-plugin-shim\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"C:\\Node\\node.exe" "${existingOldPluginEntry}" %*\r\n`;
        writeFileSync(winShimPath, markedStaleWinShim, "utf8");
        const markedRes = repairStaleManagedLocalCliShim(process.cwd(), winHome, "win32", "C:\\Node\\node.exe");
        expect(markedRes.repaired).toBe(true);
        expect(markedRes.reason).toBe("repaired");
        expect(readFileSync(winShimPath, "utf8")).toContain(join(process.cwd(), "bin", "owlgate.mjs"));
      } finally {
        if (prevLocalAppData === undefined) delete process.env["LOCALAPPDATA"];
        else process.env["LOCALAPPDATA"] = prevLocalAppData;
      }

      if (process.platform !== "win32") {
        const isoHome = join(tmpDir, "iso-home");
        const isoBin = join(isoHome, ".local", "bin");
        const isoShim = join(isoBin, "owlgate");
        const installedEntry = join(isoHome, ".config", "orca", "plugins", "matrix7095.owlgate", "livehash", "bin", "owlgate.mjs");
        mkdirSync(isoBin, { recursive: true });
        mkdirSync(join(installedEntry, ".."), { recursive: true });
        writeFileSync(installedEntry, "// working installed plugin entry\n", "utf8");
        const workingInstalledShim =
          `#!/bin/sh\n# owlgate-plugin-shim\nELECTRON_RUN_AS_NODE=1 exec '${process.execPath}' '${installedEntry}' "$@"\n`;
        writeFileSync(isoShim, workingInstalledShim, { encoding: "utf8", mode: 0o755 });
        const isoEnvKeys = [
          "HOME",
          "USERPROFILE",
          "CLAUDE_CONFIG_DIR",
          "ORCA_USER_DATA",
          "ORCA_USER_DATA_PATH",
          "XDG_CONFIG_HOME",
          "CODEX_HOME",
          "OPENCODE_CONFIG_DIR",
          "APPDATA",
        ] as const;
        const prevIsoEnv = new Map<string, string | undefined>(isoEnvKeys.map((k) => [k, process.env[k]]));
        process.env["HOME"] = isoHome;
        process.env["USERPROFILE"] = isoHome;
        for (const k of isoEnvKeys) {
          if (k !== "HOME" && k !== "USERPROFILE") delete process.env[k];
        }
        try {
          const isoHandlers = new Map<string, (req?: unknown) => Promise<unknown>>();
          const isoOrca: OrcaWorkerApi = {
            log: () => {},
            host: { call: async () => ({ workspaces: [], projects: [], activeWorkspaceId: null }) },
            panels: {
              handle: (m, fn) => { isoHandlers.set(m, fn as (req?: unknown) => Promise<unknown>); },
              post: () => {},
            },
            hooks: { on: () => {} },
            storage: { get: async () => undefined, set: async () => {} },
          };
          createPluginWorker({
            v1DbPath: join(tmpDir, "iso.sqlite"),
            discoverHosts: async () => ({ hosts: [] }),
            listInstalledAgents: async () => [],
          })(isoOrca);
          for (let i = 0; i < 12; i += 1) await Promise.resolve();
          expect(readFileSync(isoShim, "utf8")).toBe(workingInstalledShim);

          const claudeDir = join(isoHome, ".claude");
          mkdirSync(claudeDir, { recursive: true });
          const claudeSettings = join(claudeDir, "settings.json");
          writeFileSync(claudeSettings, JSON.stringify({ model: "opus" }, null, 2), "utf8");
          const localBulkInst = (await isoHandlers.get("v1.guidance.action")!({
            hostId: "local",
            action: "install",
          })) as { ok: boolean; status?: { agents: readonly { id: string; state: string; configPaths: readonly { path: string }[] }[] } };
          expect(localBulkInst.ok).toBe(true);
          expect(readFileSync(claudeSettings, "utf8")).toContain("owlgate remind");
          expect(localBulkInst.status?.agents.find((a) => a.id === "claude")?.state).toBe("active");
          expect(localBulkInst.status?.agents.find((a) => a.id === "claude")?.configPaths.map((p) => p.path)).toEqual([claudeSettings]);
          const localBulkUninst = (await isoHandlers.get("v1.guidance.action")!({
            hostId: "local",
            action: "uninstall",
          })) as { ok: boolean; status?: { agents: readonly { id: string; state: string; configPaths: readonly { path: string }[] }[] } };
          expect(localBulkUninst.ok).toBe(true);
          expect(readFileSync(claudeSettings, "utf8")).not.toContain("owlgate remind");
          expect(localBulkUninst.status?.agents.find((a) => a.id === "claude")?.state).toBe("not_installed");
          expect(localBulkUninst.status?.agents.find((a) => a.id === "claude")?.configPaths.map((p) => p.path)).toEqual([claudeSettings]);
        } finally {
          for (const [k, v] of prevIsoEnv) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
          }
        }
      }
    } finally {
      await clearSyncTerminals({ deactivate: false }).catch(() => {});
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rev-9d6941dc F4: worker discards persisted v1.11 snapshotCache:v1 and scopedPolicyCache:v1 entries missing crossFamily (in policy or globalPolicy)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-worker-f4-"));
    try {
      const legacyPol = {
        source: "default",
        path: "",
        review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        oracleCandidates: [],
        reviewerCandidates: [],
        rules: [],
      };
      const validPol = { ...legacyPol, crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" } };
      const storage = new Map<string, unknown>([
        [
          "snapshotCache:v1",
          {
            "env:BadPol": {
              hostId: "env:BadPol",
              refreshedAt: new Date().toISOString(),
              hosts: [],
              repos: [],
              pipelines: [],
              policy: legacyPol,
            },
            "env:BadGlobal": {
              hostId: "env:BadGlobal",
              refreshedAt: new Date().toISOString(),
              hosts: [],
              repos: [],
              pipelines: [],
              policy: validPol,
              globalPolicy: legacyPol,
            },
          },
        ],
        [
          "scopedPolicyCache:v1",
          {
            "env:BadPol": { global: { policy: legacyPol, fetchedAtMs: Date.now() } },
          },
        ],
      ]);
      const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const orca: OrcaWorkerApi = {
        log: () => {},
        host: { call: async () => ({ workspaces: [], projects: [], activeWorkspaceId: null }) },
        panels: {
          handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => Promise<unknown>); },
          post: () => {},
        },
        hooks: { on: () => {} },
        storage: {
          get: async (k) => storage.get(k),
          set: async (k, v) => { storage.set(k, v); },
        },
      };
      createPluginWorker({
        v1DbPath: join(tmpDir, "v1.sqlite"),
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "本地", kind: "local", platform: "linux" }] }),
        listInstalledAgents: async () => [],
      })(orca);

      expect(await handlers.get("v1.snapshot")!({ hostId: "env:BadPol", cachedOnly: true })).toBeNull();
      expect(await handlers.get("v1.snapshot")!({ hostId: "env:BadGlobal", cachedOnly: true })).toBeNull();
      const badScoped = (await handlers.get("v1.config.show")!({ hostId: "env:BadPol", scope: "global", cachedOnly: true })) as { cached?: boolean; policy?: unknown } | null;
      expect(badScoped?.cached ?? false).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("keeps Windows Host API EncodedCommand under 3500 chars, supports gzip + paged @@OG-CHUNKED transport, bundled-only remote install, and never latches cliUpdateAvailable", async () => {
    clearOrcaEnvCaches();
    await clearSyncTerminals({ close: false });
    activateSyncTerminals();

    const longWinRepo = "C:\\Users\\Administrator\\orca\\workspaces\\my-org-long-repo-name\\very-long-feature-worktree-name-0123456789";
    const winStatusCmd = buildPairedEnvCommand(
      ["status", "--all", "--include-policy", "--compact", "--repo-root", longWinRepo],
      true,
      { nonce: "a1b2c3d4" },
    );
    const wrappedStatus = wrapWindowsHostApiCommand(winStatusCmd);
    expect(wrappedStatus).not.toBeNull();
    expect(wrappedStatus!.length).toBeLessThanOrEqual(3_500);
    expect(winStatusCmd).toContain("@@OG");
    expect(winStatusCmd).toContain("-CHUNKED:a1b2c3d4");
    expect(winStatusCmd).toContain('-match "^v(\\d+)"');

    const winSliceCmd = buildChunkSliceCommand("0123456789abcdef0123456789abcdef", 90_000, 90_000, true, {
      nonce: "11223344",
      cleanup: true,
    });
    const wrappedSlice = wrapWindowsHostApiCommand(winSliceCmd);
    expect(wrappedSlice).not.toBeNull();
    expect(wrappedSlice!.length).toBeLessThanOrEqual(3_500);
    expect(wrapWindowsHostApiCommand(buildChunkCleanupCommand("0123456789abcdef0123456789abcdef", true, { nonce: "55667788" }))).not.toBeNull();

    const hugeWinRepo = `C:\\Users\\Administrator\\${"a".repeat(260)}`;
    expect(
      wrapWindowsHostApiCommand(
        buildPairedEnvCommand(["status", "--all", "--include-policy", "--compact", "--repo-root", hugeWinRepo], true, { nonce: "deadbeef" }),
      ),
    ).toBeNull();

    let fellBackToSubprocess = false;
    let subNonce = "";
    const hostApiOnlyWin: HostApiBridge = {
      has: () => true,
      call: async (method) => {
        if (method === "workspace.list") {
          return { workspaces: [{ id: "win-ws-1", hostId: "env:WinCap", path: "C:\\Users\\Administrator\\repo" }] };
        }
        throw new Error(`unexpected host api call ${method}`);
      },
    };
    const overCapRes = await runCliOnPairedEnv(
      "WinCap",
      ["status", "--all", "--include-policy", "--compact", "--repo-root", hugeWinRepo],
      {
        hostApi: hostApiOnlyWin,
        runJson: async (_bin, args) => {
          if (args[0] === "worktree" && args[1] === "list") {
            return { ok: true, result: { worktrees: [{ id: "w::C:\\Users\\Administrator\\repo", path: "C:\\Users\\Administrator\\repo" }] } };
          }
          if (args[0] === "terminal" && args[1] === "create") {
            fellBackToSubprocess = true;
            const m = /-END:([0-9a-f]+)/.exec(args[args.indexOf("--command") + 1] ?? "");
            subNonce = m?.[1] ?? "";
            return { ok: true, result: { terminal: { handle: "t-overcap" } } };
          }
          if (args[0] === "terminal" && args[1] === "read") {
            const gzB64 = gzipSync(
              Buffer.from(JSON.stringify({ schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { cliVersion: "1.11.0" } }), "utf8"),
            ).toString("base64");
            return {
              ok: true,
              result: {
                terminal: {
                  tail: [`@@OG-BEGIN-GZB64:${subNonce}`, gzB64, `@@OG-END:${subNonce} 0`],
                  nextCursor: "3",
                  latestCursor: "3",
                },
              },
            };
          }
          return { ok: true };
        },
      },
    );
    expect(fellBackToSubprocess).toBe(true);
    expect(overCapRes.ok).toBe(true);
    expect(overCapRes.output?.data?.["cliVersion"]).toBe("1.11.0");

    const sampleJson = JSON.stringify({ schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { version: "1.11.0" } });
    const sampleGzB64 = gzipSync(Buffer.from(sampleJson, "utf8")).toString("base64");
    const gzExtracted = extractMarkedCliJson([`@@OG-BEGIN-GZB64:aa11bb22`, sampleGzB64, `@@OG-END:aa11bb22 0`], { nonce: "aa11bb22" });
    expect(gzExtracted.ok).toBe(true);
    if (gzExtracted.ok) expect(JSON.parse(gzExtracted.jsonText)).toEqual(JSON.parse(sampleJson));

    expect(
      extractChunkedManifest(["@@OG-CHUNKED:cc33dd44 123456 0 gzb64 0123456789abcdef", "@@OG-END:cc33dd44 0"], { nonce: "cc33dd44" }),
    ).toEqual({ totalChars: 123456, exitCode: 0, encoding: "gzb64", token: "0123456789abcdef" });
    const sliceRes = extractChunkSlice(["@@OG-SLICE:ee55ff66", sampleGzB64.slice(0, 10), sampleGzB64.slice(10), "@@OG-END:ee55ff66 0"], { nonce: "ee55ff66" });
    expect(sliceRes.ok).toBe(true);
    if (sliceRes.ok) expect(decodeEncodedCliJson(sliceRes.data, "gzb64", 0).ok).toBe(true);

    if (process.platform !== "win32") {
      const shDir = mkdtempSync(join(tmpdir(), "owlgate-chunk-e2e-"));
      try {
        const fakeHome = join(shDir, "home"), fakeTmp = join(shDir, "tmp"), fakeBin = join(fakeHome, ".local", "bin");
        mkdirSync(fakeBin, { recursive: true });
        mkdirSync(fakeTmp, { recursive: true });
        const { randomBytes: rb } = await import("node:crypto");
        const blob = rb(95_000).toString("base64");
        const payloadFile = join(shDir, "huge.json");
        writeFileSync(payloadFile, JSON.stringify({ schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { blob, count: blob.length } }), "utf8");
        const fakeOwlgate = join(fakeBin, "owlgate");
        writeFileSync(fakeOwlgate, `#!/bin/sh\ncat '${payloadFile}'\n`, { encoding: "utf8", mode: 0o755 });
        chmodSync(fakeOwlgate, 0o755);

        let lastLines: string[] = [];
        let cursor = 0;
        const observedCmds: string[] = [];
        const runRealSh = (cmd: string) => {
          observedCmds.push(cmd);
          const out = spawnSync("sh", ["-c", cmd], {
            env: { ...process.env, HOME: fakeHome, TMPDIR: fakeTmp, PATH: `${fakeBin}:${process.env["PATH"] ?? ""}` },
            encoding: "utf8",
            maxBuffer: 10 * 1024 * 1024,
          });
          expect(out.status).toBe(0);
          lastLines = out.stdout.split(/\r?\n/);
        };

        const chunkedRes = await runCliOnPairedEnv("PosixChunked", ["status", "--all"], {
          runJson: async (_bin, args) => {
            if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "r::/tmp/wt", path: "/tmp/wt" }] } };
            if (args[0] === "terminal" && args[1] === "create") { runRealSh(args[args.indexOf("--command") + 1]!); cursor = 0; return { ok: true, result: { terminal: { handle: "t-chunk-1" } } }; }
            if (args[0] === "terminal" && args[1] === "send") { runRealSh(args[args.indexOf("--text") + 1]!.replace(/\r$/, "")); return { ok: true }; }
            if (args[0] === "terminal" && args[1] === "read") { cursor += lastLines.length; return { ok: true, result: { terminal: { tail: lastLines, nextCursor: String(cursor), latestCursor: String(cursor) } } }; }
            return { ok: true };
          },
        });
        expect(chunkedRes.ok).toBe(true);
        expect(chunkedRes.output?.data?.["count"]).toBe(blob.length);
        expect(observedCmds.length).toBeGreaterThanOrEqual(3);
        expect(readdirSync(fakeTmp).filter((f) => f.startsWith("og-c-"))).toEqual([]);
      } finally {
        rmSync(shDir, { recursive: true, force: true });
      }
    }

    {
      const bundledCalls: string[] = [];
      const res = await installRemoteCli("GcpBundledOnly", {
        runRemote: async () => {
          throw new Error("installRemoteCli must not invoke remote owlgate upgrade");
        },
        installCli: async (envName) => {
          bundledCalls.push(envName);
          return { ok: true, message: `${envName} CLI 已同步为插件内置版本 v${PLUGIN_VERSION}` };
        },
      });
      expect(res.ok).toBe(true);
      expect(res.message).toContain(`v${PLUGIN_VERSION}`);
      expect(bundledCalls).toEqual(["GcpBundledOnly"]);
    }

    {
      const fake = createFakeOrca({ storage: new Map() });
      await fake.api.storage.set("snapshotCache:v1", {
        "env:Gcp": {
          hostId: "env:Gcp",
          hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
          pluginVersion: "1.10.3",
          cliVersion: PLUGIN_VERSION,
          cliMissing: false,
          cliUpdateAvailable: true,
          localCliPath: null,
          connection: "配对环境 Gcp",
          refreshedAt: "2026-12-09T00:00:00.000Z",
          lastSuccessAt: "2026-12-09T00:00:00.000Z",
          repos: [],
          repoRoot: "/remote/repo",
          presence: "online",
          paused: false,
          hostError: null,
          pipelines: [],
          policy: {
            source: "default",
            path: "policy/default.yaml",
            crossFamily: { reviewer: "prefer_cross", oracle: "any" },
            review: { arbitrateAfter: 3, maxRounds: 6, rotateAfterRounds: null, rotateAfterTokens: null },
            oracleCandidates: [],
            reviewerCandidates: [],
            rules: [],
            warnings: [],
          },
        },
      });
      createPluginWorker({
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [],
          runRemote: async () => ({ ok: false, output: null, error: "offline" }),
        },
      })(fake.api);
      await Promise.resolve();
      const cachedSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:Gcp", cachedOnly: true })) as {
        pluginVersion: string;
        cliVersion: string;
        cliUpdateAvailable: boolean;
      };
      expect(cachedSnap.pluginVersion).toBe(PLUGIN_VERSION);
      expect(cachedSnap.cliVersion).toBe(PLUGIN_VERSION);
      expect(cachedSnap.cliUpdateAvailable).toBe(false);
    }
  }, 30_000);

  it("posts debounced v1.agentStatus.changed without background remote RPCs when activeHost is paired", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-agent-signal-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const fake = createFakeOrca({ storage: new Map() });
      let remoteCalls = 0;
      createPluginWorker({
        v1DbPath: dbPath,
        agentDebounceMs: 10,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/home/dev/repo", name: "repo" }],
          runRemote: async () => {
            remoteCalls += 1;
            return { ok: false, output: null, error: "must not be invoked by agent.status.changed" };
          },
        },
      })(fake.api);

      await fake.handlers.get("v1.activeHost.set")!({ hostId: "env:Gcp" });
      fake.posted.length = 0;

      fake.events.get("agent.status.changed")!();
      fake.events.get("agent.status.changed")!();
      fake.events.get("agent.status.changed")!();
      expect(fake.posted).toHaveLength(0);

      await new Promise((r) => setTimeout(r, 40));
      expect(remoteCalls).toBe(0);
      expect(fake.posted.filter((p) => p.event === "v1.snapshot.updated")).toHaveLength(0);
      expect(fake.posted.filter((p) => p.event === "v1.agentStatus.changed")).toEqual([
        { event: "v1.agentStatus.changed", payload: { activeHostId: "env:Gcp" } },
      ]);

      await fake.handlers.get("v1.activeHost.set")!({ hostId: "local" });
      fake.posted.length = 0;
      fake.events.get("agent.status.changed")!();
      await new Promise((r) => setTimeout(r, 40));
      expect(fake.posted.filter((p) => p.event === "v1.agentStatus.changed")).toHaveLength(0);
      expect(fake.posted.filter((p) => p.event === "v1.snapshot.updated")).toHaveLength(1);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("compresses POSIX send commands, verifies chunked --og-eval-b64 SHA-256 fail-closed, and auto-recreates once on @@OG-REINIT", async () => {
    clearOrcaEnvCaches();
    await clearSyncTerminals({ close: false });
    activateSyncTerminals();

    const shortSend = buildPairedEnvSendCommands(
      ["status", "--all", "--include-policy", "--compact", "--repo-root", "/Users/dev/work/owlgate"],
      false,
      { nonce: "a1b2c3d4" },
    );
    expect(shortSend).toHaveLength(1);
    expect(shortSend[0]).not.toMatch(/[\r\n]/);
    expect(Buffer.byteLength(shortSend[0]!, "utf8")).toBeLessThan(512);
    expect(shortSend[0]).toContain("'-BEGIN-B64:a1b2c3d4'");
    expect(shortSend[0]).toContain("'-END:a1b2c3d4'");

    const createScript = buildPairedEnvCommand(["status"], false, { nonce: "a1b2c3d4" });
    expect(createScript).toContain('mktemp "${TMPDIR:-/tmp}/og-sync.XXXXXXXX"');

    const sliceCmd = buildChunkSliceCommand("0123456789abcdef", 0, 128, false, { nonce: "deadbeef", cleanup: true });
    expect(sliceCmd).not.toMatch(/[\r\n]/);

    const multilineSend = buildPairedEnvSendCommands(["config", "set", "--patch", '{"note":"line1\nline2"}'], false, { nonce: "11223344" });
    expect(multilineSend.length).toBeGreaterThanOrEqual(2);
    expect(multilineSend[multilineSend.length - 1]).toContain("--og-eval-b64");
    for (const line of multilineSend) {
      expect(line).not.toMatch(/[\r\n]/);
      expect(Buffer.byteLength(line, "utf8")).toBeLessThan(600);
    }

    const largePatch = JSON.stringify({
      roles: {
        reviewer: Array.from({ length: 12 }, (_, i) => ({ agent: "codex", model: `gpt-6.2-astra-${i}`, effort: "high" })),
        oracle: Array.from({ length: 8 }, (_, i) => ({ agent: "claude", model: `claude-opus-5-5-${i}`, effort: "xhigh" })),
      },
    });
    const largeSend = buildPairedEnvSendCommands(
      ["config", "set", "--repo-root", "/remote/repo", "--patch", largePatch],
      false,
      { nonce: "55667788" },
    );
    expect(largeSend.length).toBeGreaterThan(3);
    expect(largeSend[largeSend.length - 1]).toContain("--og-eval-b64");
    for (const line of largeSend) {
      expect(line).not.toMatch(/[\r\n]/);
      expect(Buffer.byteLength(line, "utf8")).toBeLessThan(600);
    }

    if (process.platform !== "win32") {
      const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-send-eval-"));
      try {
        const fakeHome = join(tmpDir, "home");
        const bundleDir = join(fakeHome, ".local", "share", "owlgate", "bin");
        const sentinelFile = join(tmpDir, "invoked.flag");
        mkdirSync(bundleDir, { recursive: true });
        writeFileSync(
          join(bundleDir, "owlgate.bundle.mjs"),
          [
            `import { writeFileSync } from "node:fs";`,
            `if (process.env.OG_SENTINEL) writeFileSync(process.env.OG_SENTINEL, "called", "utf8");`,
            `process.stdout.write(JSON.stringify({ schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { argv: process.argv.slice(2) } }) + "\\n");`,
          ].join("\n"),
          "utf8",
        );

        const initCmd = buildPairedEnvCommand(["version"], false, { nonce: "00001111" });
        const okRun = spawnSync("sh", ["-c", [initCmd, ...largeSend, ...multilineSend].join("\n")], {
          encoding: "utf8",
          env: { ...process.env, HOME: fakeHome, TMPDIR: tmpDir },
        });
        expect(okRun.status).toBe(0);
        const okLines = okRun.stdout.split(/\r?\n/);
        const largeExt = extractMarkedCliJson(okLines, { nonce: "55667788" });
        expect(largeExt.ok).toBe(true);
        if (largeExt.ok) {
          const parsed = JSON.parse(largeExt.jsonText) as { data: { argv: string[] } };
          expect(parsed.data.argv).toEqual(["config", "set", "--repo-root", "/remote/repo", "--patch", largePatch, "--json"]);
        }
        const multiExt = extractMarkedCliJson(okLines, { nonce: "11223344" });
        expect(multiExt.ok).toBe(true);
        if (multiExt.ok) {
          const parsed = JSON.parse(multiExt.jsonText) as { data: { argv: string[] } };
          expect(parsed.data.argv).toEqual(["config", "set", "--patch", '{"note":"line1\nline2"}', "--json"]);
        }

        const droppedLines = [largeSend[0]!, ...largeSend.slice(2)];
        const droppedRun = spawnSync("sh", ["-c", [initCmd, `export OG_SENTINEL='${sentinelFile}'`, ...droppedLines, 'echo "LEFT_OVER_A=${_OG_A:-}"'].join("\n")], {
          encoding: "utf8",
          env: { ...process.env, HOME: fakeHome, TMPDIR: tmpDir },
        });
        expect(droppedRun.status).toBe(0);
        const droppedExt = extractMarkedCliJson(droppedRun.stdout.split(/\r?\n/), { nonce: "55667788" });
        expect(droppedExt.ok).toBe(false);
        if (!droppedExt.ok) expect(droppedExt.reinitRequired).toBe(true);
        expect(existsSync(sentinelFile)).toBe(false);
        const leftoverPath = /LEFT_OVER_A=(.+)/.exec(droppedRun.stdout)?.[1]?.trim() ?? "";
        expect(leftoverPath).not.toBe("");
        expect(existsSync(leftoverPath)).toBe(false);

        const missingRunnerRun = spawnSync("sh", ["-c", ["unset _OG_S", ...shortSend].join("\n")], {
          encoding: "utf8",
          env: { ...process.env, HOME: fakeHome, TMPDIR: tmpDir },
        });
        expect(missingRunnerRun.status).toBe(0);
        const missingExt = extractMarkedCliJson(missingRunnerRun.stdout.split(/\r?\n/), { nonce: "a1b2c3d4" });
        expect(missingExt.ok).toBe(false);
        if (!missingExt.ok) expect(missingExt.reinitRequired).toBe(true);
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }

    let termSeq = 0;
    let curNonce = "";
    let emitReinitNext = false;
    let createCount = 0;
    let sendCount = 0;
    const makeRes = (nonce: string, okCmd: string) => {
      const json = JSON.stringify({ schema_version: 1, ok: true, command: okCmd, protocol_version: 1, data: { updated: true } });
      return [`@@OG-BEGIN-B64:${nonce}`, Buffer.from(json, "utf8").toString("base64"), `@@OG-END:${nonce} 0`];
    };
    const reinitRunJson = async (_bin: string, args: readonly string[]) => {
      if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/remote/repo" }] } };
      if (args[0] === "terminal" && args[1] === "create") {
        createCount += 1;
        termSeq += 1;
        const cmd = args[args.indexOf("--command") + 1] ?? "";
        curNonce = /-END:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
        return { ok: true, result: { terminal: { handle: `t-reinit-${termSeq}` } } };
      }
      if (args[0] === "terminal" && args[1] === "send") {
        sendCount += 1;
        const txt = args[args.indexOf("--text") + 1] ?? "";
        const m = /-END:([0-9a-f]+)/.exec(txt);
        if (m?.[1]) curNonce = m[1];
        return { ok: true };
      }
      if (args[0] === "terminal" && args[1] === "read") {
        if (emitReinitNext) {
          emitReinitNext = false;
          return { ok: true, result: { terminal: { tail: [`@@OG-REINIT:${curNonce}`, `@@OG-END:${curNonce} 97`], nextCursor: "2", latestCursor: "2" } } };
        }
        return { ok: true, result: { terminal: { tail: makeRes(curNonce, "config"), nextCursor: "5", latestCursor: "5" } } };
      }
      return { ok: true };
    };
    try {
      const prime = await runCliOnPairedEnv("ReinitBox", ["status"], { runJson: reinitRunJson, pollIntervalMs: 5 });
      expect(prime.ok).toBe(true);
      expect(createCount).toBe(1);

      emitReinitNext = true;
      const writeRes = await runCliOnPairedEnv("ReinitBox", ["config", "set", "--patch", "{}"], { runJson: reinitRunJson, pollIntervalMs: 5 });
      expect(writeRes.ok).toBe(true);
      expect(sendCount).toBe(1);
      expect(createCount).toBe(2);
    } finally {
      clearOrcaEnvCaches();
      await clearSyncTerminals({ close: false });
    }
  });

  it("prioritizes high commands over low commands and isolates parallel [owlgate · models] probing from [owlgate · sync]", async () => {
    clearOrcaEnvCaches();
    await clearSyncTerminals({ close: false });
    activateSyncTerminals();

    expect(classifyRemoteCommandPriority(["quotas"])).toBe("low");
    expect(classifyRemoteCommandPriority(["policy", "test"])).toBe("low");
    expect(classifyRemoteCommandPriority(["guidance"])).toBe("low");
    expect(classifyRemoteCommandPriority(["guidance", "status"])).toBe("low");
    expect(classifyRemoteCommandPriority(["config", "path"])).toBe("low");
    expect(classifyRemoteCommandPriority(["status"])).toBe("high");
    expect(classifyRemoteCommandPriority(["version"])).toBe("high");
    expect(classifyRemoteCommandPriority(["config", "show"])).toBe("high");
    expect(classifyRemoteCommandPriority(["config", "set"])).toBe("high");
    expect(classifyRemoteCommandPriority(["guidance", "enable"])).toBe("high");

    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => { releaseFirst = r; });
    const pFirst = enqueueEnvCommand("PrioEnv", async () => {
      order.push("first");
      await firstGate;
    }, "high");
    const pLow1 = enqueueEnvCommand("PrioEnv", async () => { order.push("quotas"); }, "low");
    const pLow2 = enqueueEnvCommand("PrioEnv", async () => { order.push("policy-test"); }, "low");
    const pHigh1 = enqueueEnvCommand("PrioEnv", async () => { order.push("status"); }, "high");
    const pHigh2 = enqueueEnvCommand("PrioEnv", async () => { order.push("version"); }, "high");
    releaseFirst();
    await Promise.all([pFirst, pLow1, pLow2, pHigh1, pHigh2]);
    expect(order).toEqual(["first", "status", "version", "quotas", "policy-test"]);

    const events: string[] = [];
    const createdTitles: string[] = [];
    const closedHandles: string[] = [];
    let modelsProbeCmd = "";
    let modelsNonce = "";
    let syncNonce = "";
    let releaseModelsRead!: () => void;
    const modelsReadGate = new Promise<void>((r) => { releaseModelsRead = r; });
    const probePayload = Buffer.from(
      JSON.stringify({ ok: true, agents: ["claude"], instErr: null, modelsByAgent: { claude: { ok: true, result: { models: [{ id: "claude-opus-5-5" }] } } } }),
      "utf8",
    ).toString("base64");
    const statusPayload = Buffer.from(
      JSON.stringify({ schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { paused: false, pipelines: [] } }),
      "utf8",
    ).toString("base64");

    const concurrentRunJson = async (_bin: string, args: readonly string[]) => {
      if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/remote/repo" }] } };
      if (args[0] === "terminal" && args[1] === "create") {
        const title = args[args.indexOf("--title") + 1] ?? "";
        const cmd = args[args.indexOf("--command") + 1] ?? "";
        createdTitles.push(title);
        if (title === "[owlgate · models]") {
          modelsProbeCmd = cmd;
          modelsNonce = /-BEGIN-B64:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
          return { ok: true, result: { terminal: { handle: "t-models-1" } } };
        }
        syncNonce = /-END:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
        return { ok: true, result: { terminal: { handle: "t-sync-1" } } };
      }
      if (args[0] === "terminal" && args[1] === "read") {
        const handle = args[args.indexOf("--terminal") + 1] ?? "";
        if (handle === "t-models-1") {
          await modelsReadGate;
          return { ok: true, result: { terminal: { tail: [`@@OG-BEGIN-B64:${modelsNonce}`, probePayload, `@@OG-END:${modelsNonce} 0`], nextCursor: "3", latestCursor: "3" } } };
        }
        return { ok: true, result: { terminal: { tail: [`@@OG-BEGIN-B64:${syncNonce}`, statusPayload, `@@OG-END:${syncNonce} 0`], nextCursor: "3", latestCursor: "3" } } };
      }
      if (args[0] === "terminal" && args[1] === "close") {
        closedHandles.push(args[args.indexOf("--terminal") + 1] ?? "");
        return { ok: true };
      }
      return { ok: true };
    };

    try {
      const modelsP = listModelsViaOrca("IsoBox", "orca", concurrentRunJson).then((r) => {
        events.push("models-done");
        return r;
      });
      await new Promise((r) => setTimeout(r, 20));
      const statusRes = await runCliOnPairedEnv("IsoBox", ["status"], { runJson: concurrentRunJson, pollIntervalMs: 5 });
      events.push("status-done");
      expect(statusRes.ok).toBe(true);
      expect(events).toEqual(["status-done"]);
      releaseModelsRead();
      const modelsRes = await modelsP;
      expect(modelsRes.models.map((m) => m.id)).toEqual(["claude/claude-opus-5-5"]);
      expect(events).toEqual(["status-done", "models-done"]);
      expect(createdTitles).toContain("[owlgate · models]");
      expect(createdTitles).toContain("[owlgate · sync]");
      expect(closedHandles).toContain("t-models-1");
      expect(closedHandles).not.toContain("t-sync-1");
      expect(modelsProbeCmd).toContain("Promise.all");
      expect(modelsProbeCmd).toContain("execFile");
      expect(modelsProbeCmd).not.toContain("execFileSync");
    } finally {
      clearOrcaEnvCaches();
      await clearSyncTerminals({ close: false });
    }
  });

  it("shares scoped policy cache across alias worktrees, reuses cachedActiveWorkspacePolicy, and propagates repo mutation overrides", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-alias-cache-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const fake = createFakeOrca({
        storage: new Map(),
        workspaces: [{ id: "wt-feat", path: "/remote/wt/repo-feat", hostId: "env-alias-id" }],
        activeWorkspaceId: "wt-feat",
      });
      const configShowCalls: string[] = [];
      let repoHasSavedOverride = false;
      const makeRawPolicyObj = (maxRounds: number) => ({
        version: 1,
        cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        review: { arbitrate_after: 3, max_rounds: maxRounds, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        roles: { reviewer: [], oracle: [] },
        rules: [{ default: null, then: { action: "review" } }],
      });
      const makePol = (opts: { hasRepo: boolean; maxRounds: number; repoPath?: string }) => ({
        ok: true,
        source: opts.hasRepo ? "repo" : "global",
        path: opts.hasRepo ? (opts.repoPath ?? "/remote/repo/.owlgate/policy.yaml") : "/home/dev/.config/owlgate/policy.yaml",
        layers: {
          global: "/home/dev/.config/owlgate/policy.yaml",
          repo: opts.hasRepo ? (opts.repoPath ?? "/remote/repo/.owlgate/policy.yaml") : null,
        },
        hashes: { global: "g-hash-1", repo: opts.hasRepo ? "r-hash-2" : null },
        fieldSources: { "review.max_rounds": opts.hasRepo ? "repo" : "global" },
        policy: makeRawPolicyObj(opts.maxRounds),
      });
      const makeGlobalPol = () => ({
        ok: true,
        scope: "global",
        path: "/home/dev/.config/owlgate/policy.yaml",
        exists: true,
        hash: "g-hash-1",
        hashes: { global: "g-hash-1", repo: null },
        layer: { review: { max_rounds: 3 } },
      });

      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:AliasBox", label: "AliasBox", kind: "environment", envName: "AliasBox", envId: "env-alias-id" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [
            { path: "/remote/repo", name: "repo", aliasPaths: ["/remote/wt/repo-feat"] },
            { path: "/remote/other", name: "other" },
          ],
          runRemote: async (_env, args) => {
            if (args[0] === "status") {
              const rrIdx = args.indexOf("--repo-root");
              const rr = rrIdx >= 0 ? args[rrIdx + 1]! : "/remote/wt/repo-feat";
              const isOther = rr === "/remote/other";
              const pol = isOther
                ? makePol({ hasRepo: false, maxRounds: 3 })
                : makePol({ hasRepo: repoHasSavedOverride, maxRounds: repoHasSavedOverride ? 5 : 3 });
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: {
                    cliVersion: PLUGIN_VERSION,
                    repoRoot: rr,
                    presence: "online",
                    paused: false,
                    pipelines: [],
                    policy: pol,
                    globalPolicy: makeGlobalPol(),
                  },
                },
              };
            }
            if (args[0] === "config" && args[1] === "show") {
              const rrIdx = args.indexOf("--repo-root");
              const rr = rrIdx >= 0 ? args[rrIdx + 1]! : "global";
              configShowCalls.push(rr);
              const pol = makePol({ hasRepo: repoHasSavedOverride && rr !== "/remote/other", maxRounds: repoHasSavedOverride ? 5 : 3 });
              return { ok: true, output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: pol } };
            }
            if (args[0] === "config" && args[1] === "set") {
              repoHasSavedOverride = true;
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: {
                    scope: "repo",
                    path: "/remote/repo/.owlgate/policy.yaml",
                    repoPath: "/remote/repo/.owlgate/policy.yaml",
                    globalPath: "/home/dev/.config/owlgate/policy.yaml",
                    hash: "r-hash-2",
                    repoHash: "r-hash-2",
                    globalHash: "g-hash-1",
                    policy: makeRawPolicyObj(5),
                  },
                },
              };
            }
            return { ok: false, output: null, error: `unexpected ${args.join(" ")}` };
          },
        },
      })(fake.api);

      const snap1 = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:AliasBox", repoRoot: "/remote/wt/repo-feat", force: true })) as {
        repos: readonly { path: string; hasOverride?: boolean }[];
      };
      expect(snap1.repos.find((r) => r.path === "/remote/repo")?.hasOverride).toBe(false);
      expect(configShowCalls).toEqual([]);

      const ownerShow = (await fake.handlers.get("v1.config.show")!({
        hostId: "env:AliasBox",
        scope: "repo",
        repoRoot: "/remote/repo",
        maxAgeMs: 15_000,
      })) as { ok: boolean; cached?: boolean; policy: { source: string } };
      expect(ownerShow.ok).toBe(true);
      expect(ownerShow.cached).toBe(true);
      expect(configShowCalls).toEqual([]);

      const otherSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:AliasBox", repoRoot: "/remote/other", force: true })) as {
        repoRoot: string | null;
      };
      expect(otherSnap.repoRoot).toBe("/remote/other");
      expect(configShowCalls).toEqual([]);

      await fake.handlers.get("v1.snapshot")!({ hostId: "env:AliasBox", repoRoot: "/remote/wt/repo-feat", force: true });
      const saved = (await fake.handlers.get("v1.config.save")!({
        hostId: "env:AliasBox",
        scope: "repo",
        repoRoot: "/remote/repo",
        patch: { review: { max_rounds: 5 } },
      })) as { ok: boolean; snapshot?: { repos: readonly { path: string; hasOverride?: boolean }[] } };
      expect(saved.ok).toBe(true);
      expect(saved.snapshot?.repos.find((r) => r.path === "/remote/repo")?.hasOverride).toBe(true);

      const afterSaveOtherSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:AliasBox", repoRoot: "/remote/other", force: true })) as {
        repos: readonly { path: string; hasOverride?: boolean }[];
      };
      expect(afterSaveOtherSnap.repos.find((r) => r.path === "/remote/repo")?.hasOverride).toBe(true);
      expect(configShowCalls).toEqual([]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("sweeps only non-active managed [owlgate · sync] and [owlgate · models] orphans once per epoch while preserving in-flight, install, and user terminals", async () => {
    clearOrcaEnvCaches();
    await clearSyncTerminals({ close: false });
    activateSyncTerminals();

    const closedHandles: string[] = [];
    let listCalls = 0;
    let syncCursor = 0;
    let syncNonce = "";
    let modelsNonce = "";
    let releaseModelsCreate!: () => void;
    const modelsCreateGate = new Promise<void>((r) => { releaseModelsCreate = r; });
    const okStatusB64 = Buffer.from(
      JSON.stringify({ schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { paused: false, pipelines: [] } }),
      "utf8",
    ).toString("base64");
    const okModelsB64 = Buffer.from(
      JSON.stringify({ ok: true, agents: ["claude"], instErr: null, modelsByAgent: { claude: { ok: true, result: { models: [{ id: "claude-opus-5-5" }] } } } }),
      "utf8",
    ).toString("base64");

    const sweepRunJson = async (_bin: string, args: readonly string[]) => {
      if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/remote/repo" }] } };
      if (args[0] === "terminal" && args[1] === "create") {
        const title = args[args.indexOf("--title") + 1] ?? "";
        const cmd = args[args.indexOf("--command") + 1] ?? "";
        if (title === "[owlgate · models]") {
          modelsNonce = /-BEGIN-B64:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
          await modelsCreateGate;
          return { ok: true, result: { terminal: { handle: "t-inflight-models" } } };
        }
        syncNonce = /-END:([0-9a-f]+)/.exec(cmd)?.[1] ?? "";
        return { ok: true, result: { terminal: { handle: "t-active-sync" } } };
      }
      if (args[0] === "terminal" && args[1] === "send") {
        const txt = args[args.indexOf("--text") + 1] ?? "";
        const m = /-END:([0-9a-f]+)/.exec(txt);
        if (m?.[1]) syncNonce = m[1];
        return { ok: true };
      }
      if (args[0] === "terminal" && args[1] === "read") {
        const handle = args[args.indexOf("--terminal") + 1] ?? "";
        if (handle === "t-inflight-models") {
          return { ok: true, result: { terminal: { tail: [`@@OG-BEGIN-B64:${modelsNonce}`, okModelsB64, `@@OG-END:${modelsNonce} 0`], nextCursor: "3", latestCursor: "3" } } };
        }
        syncCursor += 3;
        return { ok: true, result: { terminal: { tail: [`@@OG-BEGIN-B64:${syncNonce}`, okStatusB64, `@@OG-END:${syncNonce} 0`], nextCursor: String(syncCursor), latestCursor: String(syncCursor) } } };
      }
      if (args[0] === "terminal" && args[1] === "list") {
        listCalls += 1;
        return {
          ok: true,
          result: {
            terminals: [
              { handle: "t-active-sync", title: "[owlgate · sync]" },
              { handle: "t-stale-sync", title: "[owlgate · sync]" },
              { handle: "t-stale-models", title: "[owlgate · models]" },
              { handle: "t-inflight-models", title: "[owlgate · models]" },
              { handle: "t-install", title: "[owlgate · install]" },
              { handle: "t-user", title: "zsh" },
            ],
          },
        };
      }
      if (args[0] === "terminal" && args[1] === "close") {
        closedHandles.push(args[args.indexOf("--terminal") + 1] ?? "");
        return { ok: true };
      }
      return { ok: true };
    };

    try {
      const modelsP = listModelsViaOrca("SweepBox", "orca", sweepRunJson);
      await new Promise((r) => setTimeout(r, 15));

      const status1 = await runCliOnPairedEnv("SweepBox", ["status"], { runJson: sweepRunJson, pollIntervalMs: 5 });
      expect(status1.ok).toBe(true);

      await new Promise((r) => setTimeout(r, 20));
      expect(closedHandles).toEqual([]);

      releaseModelsCreate();
      await modelsP;
      await new Promise((r) => setTimeout(r, 30));

      expect(listCalls).toBe(1);
      expect(closedHandles.filter((h) => h === "t-stale-sync")).toHaveLength(1);
      expect(closedHandles.filter((h) => h === "t-stale-models")).toHaveLength(1);
      expect(closedHandles).not.toContain("t-active-sync");
      expect(closedHandles).not.toContain("t-install");
      expect(closedHandles).not.toContain("t-user");

      const status2 = await runCliOnPairedEnv("SweepBox", ["status"], { runJson: sweepRunJson, pollIntervalMs: 5 });
      expect(status2.ok).toBe(true);
      await new Promise((r) => setTimeout(r, 20));
      expect(listCalls).toBe(1);

      await clearSyncTerminals({ close: false });
      activateSyncTerminals();
      syncCursor = 0;
      const status3 = await runCliOnPairedEnv("SweepBox", ["status"], { runJson: sweepRunJson, pollIntervalMs: 5 });
      expect(status3.ok).toBe(true);
      await new Promise((r) => setTimeout(r, 30));
      expect(listCalls).toBe(2);

      const directClosed: string[] = [];
      const count = await sweepOrphanSyncTerminals("SweepBox", {
        activeHandle: "t-active-sync",
        runJson: async (_bin, args) => {
          if (args[1] === "list") {
            return {
              ok: true,
              result: {
                terminals: [
                  { handle: "t-active-sync", title: "[owlgate · sync]" },
                  { handle: "t-old-1", title: "[owlgate · sync]" },
                  { handle: "t-old-2", title: "[owlgate · models]" },
                  { handle: "t-install", title: "[owlgate · install]" },
                ],
              },
            };
          }
          if (args[1] === "close") directClosed.push(args[args.indexOf("--terminal") + 1] ?? "");
          return { ok: true };
        },
      });
      expect(count).toBe(2);
      expect(directClosed.sort()).toEqual(["t-old-1", "t-old-2"]);
    } finally {
      clearOrcaEnvCaches();
      await clearSyncTerminals({ close: false });
    }
  });

  it("rev-a0ba86a0 F2: preserves primary policy when mutating an independent child override and propagates inheriting-child mutations back to primary", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f2-inheritance-"));
    try {
      const makeRawPolicy = (maxRounds: number) => ({
        version: 1,
        cross_family: { reviewer: "prefer_cross", oracle: "prefer_cross" },
        review: { arbitrate_after: 3, max_rounds: maxRounds, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
        roles: { reviewer: [], oracle: [] },
        rules: [{ default: null, then: { action: "review" } }],
      });
      const makeGlobalPol = (maxRounds = 3) => ({
        ok: true,
        scope: "global",
        path: "/home/dev/.config/owlgate/policy.yaml",
        exists: true,
        hash: "g-hash-1",
        hashes: { global: "g-hash-1", repo: null },
        layer: { review: { max_rounds: maxRounds } },
      });

      for (const pathMode of ["in-place", "reload"] as const) {
        const dbPath = join(tmpDir, `case-a-${pathMode}.sqlite`);
        const fake = createFakeOrca({
          storage: new Map(),
          workspaces: [{ id: "wt-primary", path: "/remote/repo", hostId: "env-f2-id" }],
          activeWorkspaceId: "wt-primary",
        });
        let childMaxRounds = 7;
        let childHash = "child-h1";
        const primaryPolPayload = () => ({
          ok: true,
          source: "global",
          path: "/home/dev/.config/owlgate/policy.yaml",
          layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null },
          hashes: { global: "g-hash-1", repo: null },
          fieldSources: { "review.max_rounds": "global" },
          policy: makeRawPolicy(3),
        });
        const childPolPayload = () => ({
          ok: true,
          source: "repo",
          path: "/remote/wt/child/.owlgate/policy.yaml",
          layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: "/remote/wt/child/.owlgate/policy.yaml" },
          hashes: { global: "g-hash-1", repo: childHash },
          fieldSources: { "review.max_rounds": "repo" },
          policy: makeRawPolicy(childMaxRounds),
        });

        createPluginWorker({
          v1DbPath: dbPath,
          discoverHosts: async () => ({
            hosts: [
              { hostId: "local", label: "本地", kind: "local" },
              { hostId: "env:F2Box", label: "F2Box", kind: "environment", envName: "F2Box", envId: "env-f2-id" },
            ],
          }),
          remoteOps: {
            listRepos: async () => [{ path: "/remote/repo", name: "repo", aliasPaths: ["/remote/wt/child"] }],
            runRemote: async (_env, args) => {
              const rrIdx = args.indexOf("--repo-root");
              const rr = rrIdx >= 0 ? args[rrIdx + 1]! : "/remote/repo";
              if (args[0] === "status") {
                return {
                  ok: true,
                  output: {
                    schema_version: 1, ok: true, command: "status", protocol_version: 1,
                    data: {
                      cliVersion: PLUGIN_VERSION, repoRoot: rr, presence: "online", paused: false, pipelines: [],
                      policy: rr === "/remote/wt/child" ? childPolPayload() : primaryPolPayload(),
                      globalPolicy: makeGlobalPol(3),
                    },
                  },
                };
              }
              if (args[0] === "config" && args[1] === "show") {
                return {
                  ok: true,
                  output: {
                    schema_version: 1, ok: true, command: "config", protocol_version: 1,
                    data: rr === "/remote/wt/child" ? childPolPayload() : primaryPolPayload(),
                  },
                };
              }
              if (args[0] === "config" && args[1] === "set") {
                childMaxRounds = 9;
                childHash = "child-h2";
                return {
                  ok: true,
                  output: {
                    schema_version: 1, ok: true, command: "config", protocol_version: 1,
                    data: {
                      scope: "repo",
                      path: "/remote/wt/child/.owlgate/policy.yaml",
                      repoPath: "/remote/wt/child/.owlgate/policy.yaml",
                      globalPath: "/home/dev/.config/owlgate/policy.yaml",
                      hash: childHash,
                      repoHash: childHash,
                      globalHash: "g-hash-1",
                      policy: makeRawPolicy(childMaxRounds),
                    },
                  },
                };
              }
              return { ok: false, output: null, error: `unexpected ${args.join(" ")}` };
            },
          },
        })(fake.api);

        const initSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:F2Box", repoRoot: "/remote/repo", force: true })) as {
          repoRoot: string; policy: { source: string; layers?: { repo?: string | null }; review: { max_rounds: number } };
          repos: readonly { path: string; hasOverride?: boolean }[];
        };
        expect(initSnap.repoRoot).toBe("/remote/repo");
        expect(initSnap.policy.source).toBe("global");
        expect(initSnap.repos.find((r) => r.path === "/remote/repo")?.hasOverride).toBe(false);

        if (pathMode === "in-place") {
          const childShow = (await fake.handlers.get("v1.config.show")!({ hostId: "env:F2Box", scope: "repo", repoRoot: "/remote/wt/child" })) as { ok: boolean };
          expect(childShow.ok).toBe(true);
        }

        const saveRes = (await fake.handlers.get("v1.config.save")!({
          hostId: "env:F2Box",
          scope: "repo",
          repoRoot: "/remote/wt/child",
          patch: { review: { max_rounds: 9 } },
        })) as {
          ok: boolean;
          snapshot?: {
            repoRoot: string;
            policy: { source: string; path: string; layers?: { repo?: string | null }; review: { max_rounds: number } };
            repos: readonly { path: string; hasOverride?: boolean }[];
          };
        };
        expect(saveRes.ok).toBe(true);
        expect(saveRes.snapshot?.repoRoot).toBe("/remote/repo");
        expect(saveRes.snapshot?.policy.source).toBe("global");
        expect(saveRes.snapshot?.policy.layers?.repo ?? null).toBeNull();
        expect(saveRes.snapshot?.policy.review.max_rounds).toBe(3);
        expect(saveRes.snapshot?.repos.find((r) => r.path === "/remote/repo")?.hasOverride).toBe(false);

        const primaryCachedShow = (await fake.handlers.get("v1.config.show")!({
          hostId: "env:F2Box",
          scope: "repo",
          repoRoot: "/remote/repo",
          maxAgeMs: 15_000,
        })) as { ok: boolean; policy: { source: string; path: string; layers?: { repo?: string | null }; review: { max_rounds: number } } };
        expect(primaryCachedShow.ok).toBe(true);
        expect(primaryCachedShow.policy.source).toBe("global");
        expect(primaryCachedShow.policy.layers?.repo ?? null).toBeNull();
        expect(primaryCachedShow.policy.review.max_rounds).toBe(3);
      }

      for (const pathMode of ["in-place", "reload"] as const) {
        const dbPath = join(tmpDir, `case-b-${pathMode}.sqlite`);
        const fake = createFakeOrca({
          storage: new Map(),
          workspaces: [{ id: "wt-primary", path: "/remote/repo", hostId: "env-f2b-id" }],
          activeWorkspaceId: "wt-primary",
        });
        let primaryHasOverride = true;
        let primaryMaxRounds = 5;
        let primaryHash: string | null = "prim-h1";
        const sharedPolicyPayload = () => ({
          ok: true,
          source: primaryHasOverride ? "repo" : "global",
          path: primaryHasOverride ? "/remote/repo/.owlgate/policy.yaml" : "/home/dev/.config/owlgate/policy.yaml",
          layers: {
            global: "/home/dev/.config/owlgate/policy.yaml",
            repo: primaryHasOverride ? "/remote/repo/.owlgate/policy.yaml" : null,
          },
          hashes: { global: "g-hash-1", repo: primaryHash },
          fieldSources: { "review.max_rounds": primaryHasOverride ? "repo" : "global" },
          policy: makeRawPolicy(primaryMaxRounds),
        });

        createPluginWorker({
          v1DbPath: dbPath,
          discoverHosts: async () => ({
            hosts: [
              { hostId: "local", label: "本地", kind: "local" },
              { hostId: "env:F2InheritBox", label: "F2InheritBox", kind: "environment", envName: "F2InheritBox", envId: "env-f2b-id" },
            ],
          }),
          remoteOps: {
            listRepos: async () => [{ path: "/remote/repo", name: "repo", aliasPaths: ["/remote/wt/child"] }],
            runRemote: async (_env, args) => {
              const rrIdx = args.indexOf("--repo-root");
              const rr = rrIdx >= 0 ? args[rrIdx + 1]! : "/remote/repo";
              if (args[0] === "status") {
                return {
                  ok: true,
                  output: {
                    schema_version: 1, ok: true, command: "status", protocol_version: 1,
                    data: {
                      cliVersion: PLUGIN_VERSION, repoRoot: rr, presence: "online", paused: false, pipelines: [],
                      policy: sharedPolicyPayload(),
                      globalPolicy: makeGlobalPol(3),
                    },
                  },
                };
              }
              if (args[0] === "config" && args[1] === "show") {
                return {
                  ok: true,
                  output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: sharedPolicyPayload() },
                };
              }
              if (args[0] === "config" && args[1] === "set") {
                primaryHasOverride = true;
                primaryMaxRounds = 11;
                primaryHash = "prim-h2";
                return {
                  ok: true,
                  output: {
                    schema_version: 1, ok: true, command: "config", protocol_version: 1,
                    data: {
                      scope: "repo",
                      path: "/remote/repo/.owlgate/policy.yaml",
                      repoPath: "/remote/repo/.owlgate/policy.yaml",
                      globalPath: "/home/dev/.config/owlgate/policy.yaml",
                      hash: primaryHash,
                      repoHash: primaryHash,
                      globalHash: "g-hash-1",
                      policy: makeRawPolicy(primaryMaxRounds),
                    },
                  },
                };
              }
              if (args[0] === "config" && args[1] === "unset") {
                primaryHasOverride = false;
                primaryMaxRounds = 3;
                primaryHash = null;
                return {
                  ok: true,
                  output: {
                    schema_version: 1, ok: true, command: "config", protocol_version: 1,
                    data: {
                      scope: "repo",
                      path: "/remote/repo/.owlgate/policy.yaml",
                      repoPath: "/remote/repo/.owlgate/policy.yaml",
                      globalPath: "/home/dev/.config/owlgate/policy.yaml",
                      repoHash: null,
                      globalHash: "g-hash-1",
                      policy: makeRawPolicy(primaryMaxRounds),
                    },
                  },
                };
              }
              return { ok: false, output: null, error: `unexpected ${args.join(" ")}` };
            },
          },
        })(fake.api);

        const initSnap = (await fake.handlers.get("v1.snapshot")!({ hostId: "env:F2InheritBox", repoRoot: "/remote/repo", force: true })) as {
          policy: { review: { max_rounds: number } };
          repos: readonly { path: string; hasOverride?: boolean }[];
        };
        expect(initSnap.policy.review.max_rounds).toBe(5);
        expect(initSnap.repos.find((r) => r.path === "/remote/repo")?.hasOverride).toBe(true);

        if (pathMode === "in-place") {
          const childShow = (await fake.handlers.get("v1.config.show")!({ hostId: "env:F2InheritBox", scope: "repo", repoRoot: "/remote/wt/child" })) as { ok: boolean };
          expect(childShow.ok).toBe(true);
        }

        const saveViaChild = (await fake.handlers.get("v1.config.save")!({
          hostId: "env:F2InheritBox",
          scope: "repo",
          repoRoot: "/remote/wt/child",
          patch: { review: { max_rounds: 11 } },
        })) as {
          ok: boolean;
          snapshot?: {
            repoRoot: string;
            policy: { source: string; review: { max_rounds: number } };
            repos: readonly { path: string; hasOverride?: boolean }[];
          };
        };
        expect(saveViaChild.ok).toBe(true);
        expect(saveViaChild.snapshot?.repoRoot).toBe("/remote/repo");
        expect(saveViaChild.snapshot?.policy.review.max_rounds).toBe(11);
        expect(saveViaChild.snapshot?.repos.find((r) => r.path === "/remote/repo")?.hasOverride).toBe(true);

        const primaryAfterSave = (await fake.handlers.get("v1.config.show")!({
          hostId: "env:F2InheritBox",
          scope: "repo",
          repoRoot: "/remote/repo",
          maxAgeMs: 15_000,
        })) as { ok: boolean; policy: { review: { max_rounds: number } } };
        expect(primaryAfterSave.ok).toBe(true);
        expect(primaryAfterSave.policy.review.max_rounds).toBe(11);

        const unsetViaChild = (await fake.handlers.get("v1.config.unset")!({
          hostId: "env:F2InheritBox",
          scope: "repo",
          repoRoot: "/remote/wt/child",
          keys: ["review.max_rounds"],
        })) as {
          ok: boolean;
          snapshot?: {
            repoRoot: string;
            policy: { source: string; review: { max_rounds: number } };
            repos: readonly { path: string; hasOverride?: boolean }[];
          };
        };
        expect(unsetViaChild.ok).toBe(true);
        expect(unsetViaChild.snapshot?.repoRoot).toBe("/remote/repo");
        expect(unsetViaChild.snapshot?.policy.source).toBe("global");
        expect(unsetViaChild.snapshot?.policy.review.max_rounds).toBe(3);
        expect(unsetViaChild.snapshot?.repos.find((r) => r.path === "/remote/repo")?.hasOverride).toBe(false);

        const primaryAfterUnset = (await fake.handlers.get("v1.config.show")!({
          hostId: "env:F2InheritBox",
          scope: "repo",
          repoRoot: "/remote/repo",
          maxAgeMs: 15_000,
        })) as { ok: boolean; policy: { source: string; review: { max_rounds: number } } };
        expect(primaryAfterUnset.ok).toBe(true);
        expect(primaryAfterUnset.policy.source).toBe("global");
        expect(primaryAfterUnset.policy.review.max_rounds).toBe(3);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("retries transient terminal read timeouts without destroying sync terminal, sanitizes exhausted timeout errors, and fast-fails exited terminals", async () => {
    clearOrcaEnvCaches();
    await clearSyncTerminals({ close: false });
    activateSyncTerminals();

    const makeGzPayload = (nonce: string, n: number) => {
      const sfx = nonce ? `:${nonce}` : "";
      const json = JSON.stringify({ schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { n, pipelines: [] } });
      const b64 = gzipSync(Buffer.from(json, "utf8")).toString("base64");
      return [`@@OG-BEGIN-GZB64${sfx}`, b64, `@@OG-END${sfx} 0`];
    };
    const makeExecTimeoutErr = () =>
      Object.assign(
        new Error("Command failed: /Applications/Orca.app/Contents/Helpers/Orca Agents.app/Contents/MacOS/Orca Agents terminal read --environment Gcp --terminal term-1 --cursor 0 --limit 2000 --json"),
        { killed: true, signal: "SIGTERM", stdout: "", stderr: "" },
      );

    try {
      const readTimeoutsPassed: number[] = [];
      let creates = 0, sends = 0, closes = 0, readAttempt = 0, cursor = 0, lastNonce = "";
      let failRemainingReads = 1;
      const runTransient: RunOrcaJsonFn = async (_bin, args, timeoutMs) => {
        if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-1", path: "/remote/repo" }] } };
        if (args[0] === "terminal" && args[1] === "create") {
          creates += 1;
          cursor = 0;
          const raw = args[args.indexOf("--command") + 1] ?? "";
          lastNonce = /-END:([0-9a-f]+)/.exec(raw)?.[1] ?? "";
          return { ok: true, result: { terminal: { handle: `term-retry-${creates}` } } };
        }
        if (args[0] === "terminal" && args[1] === "send") {
          sends += 1;
          const raw = args[args.indexOf("--text") + 1] ?? "";
          lastNonce = /-END:([0-9a-f]+)/.exec(raw)?.[1] ?? "";
          return { ok: true };
        }
        if (args[0] === "terminal" && args[1] === "close") {
          closes += 1;
          return { ok: true };
        }
        if (args[0] === "terminal" && args[1] === "read") {
          readAttempt += 1;
          readTimeoutsPassed.push(timeoutMs);
          if (failRemainingReads > 0) {
            failRemainingReads -= 1;
            throw makeExecTimeoutErr();
          }
          cursor += 3;
          return { ok: true, result: { terminal: { tail: makeGzPayload(lastNonce, readAttempt), nextCursor: cursor, latestCursor: cursor, oldestCursor: 0 } } };
        }
        return { ok: true };
      };

      const recovered = await runCliOnPairedEnv("GcpRetry", ["status"], { runJson: runTransient, pollIntervalMs: 5, timeoutMs: 20_000, sweepOrphans: false });
      expect(recovered.ok).toBe(true);
      expect(creates).toBe(1);
      expect(closes).toBe(0);
      expect(readAttempt).toBe(2);
      expect(readTimeoutsPassed[0]).toBe(12_000);

      const reused = await runCliOnPairedEnv("GcpRetry", ["status"], { runJson: runTransient, pollIntervalMs: 5, timeoutMs: 20_000, sweepOrphans: false });
      expect(reused.ok).toBe(true);
      expect(creates).toBe(1);
      expect(sends).toBe(1);
      expect(closes).toBe(0);

      failRemainingReads = 5;
      const exhausted = await runCliOnPairedEnv("GcpRetry", ["status"], { runJson: runTransient, pollIntervalMs: 5, timeoutMs: 20_000, sweepOrphans: false });
      expect(exhausted.ok).toBe(false);
      expect(exhausted.error).toContain("Command timed out");
      expect(exhausted.error).not.toContain("Command failed: /Applications/Orca.app/");
      expect(closes).toBe(1);

      let exitedReads = 0;
      const runExited: RunOrcaJsonFn = async (_bin, args) => {
        if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-e", path: "/remote/repo" }] } };
        if (args[0] === "terminal" && args[1] === "create") return { ok: true, result: { terminal: { handle: "term-exited-1" } } };
        if (args[0] === "terminal" && args[1] === "read") {
          exitedReads += 1;
          return { ok: true, result: { terminal: { status: "exited", tail: [], limited: false, nextCursor: 0, latestCursor: 0, oldestCursor: 0 } } };
        }
        return { ok: true };
      };
      const t0 = Date.now();
      const exitedRes = await runCliOnPairedEnv("GcpExited", ["status"], { runJson: runExited, pollIntervalMs: 50, timeoutMs: 10_000, sweepOrphans: false });
      const elapsedMs = Date.now() - t0;
      expect(exitedRes.ok).toBe(false);
      expect(exitedRes.error).toContain("Remote sync terminal exited");
      expect(exitedReads).toBe(1);
      expect(elapsedMs).toBeLessThan(2_000);

      let exitedDiagCursorReads = 0;
      const runExitedDiagCursor: RunOrcaJsonFn = async (_bin, args) => {
        if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-edc", path: "/remote/repo" }] } };
        if (args[0] === "terminal" && args[1] === "create") return { ok: true, result: { terminal: { handle: "term-exited-dc" } } };
        if (args[0] === "terminal" && args[1] === "read") {
          exitedDiagCursorReads += 1;
          return { ok: true, result: { terminal: { status: "exited", tail: ["zsh: command not found: owlgate"], limited: false, nextCursor: 1, latestCursor: 1, oldestCursor: 0 } } };
        }
        return { ok: true };
      };
      const exitedDiagCursorRes = await runCliOnPairedEnv("GcpExitedDiagCursor", ["status"], { runJson: runExitedDiagCursor, pollIntervalMs: 50, timeoutMs: 10_000, sweepOrphans: false });
      expect(exitedDiagCursorRes.ok).toBe(false);
      expect(exitedDiagCursorRes.error).toContain("Remote sync terminal exited");
      expect(exitedDiagCursorReads).toBe(1);

      let exitedDiagNoCursorReads = 0;
      const runExitedDiagNoCursor: RunOrcaJsonFn = async (_bin, args) => {
        if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-ednc", path: "/remote/repo" }] } };
        if (args[0] === "terminal" && args[1] === "create") return { ok: true, result: { terminal: { handle: "term-exited-dnc" } } };
        if (args[0] === "terminal" && args[1] === "read") {
          exitedDiagNoCursorReads += 1;
          return { ok: true, result: { terminal: { status: "exited", tail: ["fatal: remote shell crashed"], limited: false } } };
        }
        return { ok: true };
      };
      const exitedDiagNoCursorRes = await runCliOnPairedEnv("GcpExitedDiagNoCursor", ["status"], { runJson: runExitedDiagNoCursor, pollIntervalMs: 50, timeoutMs: 10_000, sweepOrphans: false });
      expect(exitedDiagNoCursorRes.ok).toBe(false);
      expect(exitedDiagNoCursorRes.error).toContain("Remote sync terminal exited");
      expect(exitedDiagNoCursorReads).toBe(1);

      let exitedCompleteNonce = "";
      let exitedCompleteReads = 0;
      const runExitedComplete: RunOrcaJsonFn = async (_bin, args) => {
        if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-ec", path: "/remote/repo" }] } };
        if (args[0] === "terminal" && args[1] === "create") {
          const raw = args[args.indexOf("--command") + 1] ?? "";
          exitedCompleteNonce = /-END:([0-9a-f]+)/.exec(raw)?.[1] ?? "";
          return { ok: true, result: { terminal: { handle: "term-exited-ok" } } };
        }
        if (args[0] === "terminal" && args[1] === "read") {
          exitedCompleteReads += 1;
          return { ok: true, result: { terminal: { status: "exited", tail: makeGzPayload(exitedCompleteNonce, 1), limited: false, nextCursor: 3, latestCursor: 3, oldestCursor: 0 } } };
        }
        return { ok: true };
      };
      const exitedCompleteRes = await runCliOnPairedEnv("GcpExitedComplete", ["status"], { runJson: runExitedComplete, pollIntervalMs: 50, timeoutMs: 10_000, sweepOrphans: false });
      expect(exitedCompleteRes.ok).toBe(true);
      expect(exitedCompleteReads).toBe(1);

      let exitedLimitedNonce = "";
      let exitedLimitedReads = 0;
      const runExitedLimited: RunOrcaJsonFn = async (_bin, args) => {
        if (args[0] === "worktree" && args[1] === "list") return { ok: true, result: { worktrees: [{ id: "wt-el", path: "/remote/repo" }] } };
        if (args[0] === "terminal" && args[1] === "create") {
          const raw = args[args.indexOf("--command") + 1] ?? "";
          exitedLimitedNonce = /-END:([0-9a-f]+)/.exec(raw)?.[1] ?? "";
          return { ok: true, result: { terminal: { handle: "term-exited-lim" } } };
        }
        if (args[0] === "terminal" && args[1] === "read") {
          exitedLimitedReads += 1;
          if (exitedLimitedReads === 1) {
            return { ok: true, result: { terminal: { status: "exited", tail: ["banner line"], limited: true, nextCursor: 1, latestCursor: 4, oldestCursor: 0 } } };
          }
          return { ok: true, result: { terminal: { status: "exited", tail: makeGzPayload(exitedLimitedNonce, 2), limited: false, nextCursor: 4, latestCursor: 4, oldestCursor: 0 } } };
        }
        return { ok: true };
      };
      const exitedLimitedRes = await runCliOnPairedEnv("GcpExitedLimited", ["status"], { runJson: runExitedLimited, pollIntervalMs: 50, timeoutMs: 10_000, sweepOrphans: false });
      expect(exitedLimitedRes.ok).toBe(true);
      expect(exitedLimitedReads).toBe(2);

      let hostCreates = 0, hostReads = 0, hostNonce = "";
      const hostApiRetry: HostApiBridge = {
        has: () => true,
        call: async (method, params) => {
          if (method === "workspace.list") return { workspaces: [{ id: "ws-hr", path: "/remote/repo", hostId: "env:HostApiRetry" }] };
          if (method === "terminal.create") {
            hostCreates += 1;
            return { terminalId: `ht-${hostCreates}` };
          }
          if (method === "terminal.sendText") {
            const raw = String(params?.["text"] ?? "");
            hostNonce = /-END:([0-9a-f]+)/.exec(raw)?.[1] ?? "";
            return { accepted: true };
          }
          if (method === "terminal.read") {
            hostReads += 1;
            if (hostReads === 1) throw new Error("terminal.read timed out after 12000ms");
            return { lines: makeGzPayload(hostNonce, hostReads), truncated: false };
          }
          if (method === "terminal.close") return { closed: true };
          return null;
        },
      };
      const hostRecovered = await runCliOnPairedEnv("HostApiRetry", ["status"], { hostApi: hostApiRetry, pollIntervalMs: 5, timeoutMs: 20_000 });
      expect(hostRecovered.ok).toBe(true);
      expect(hostCreates).toBe(1);
      expect(hostReads).toBe(2);
    } finally {
      clearOrcaEnvCaches();
      await clearSyncTerminals({ close: false });
    }
  });

  it("dedupes concurrent v1.policyTest, caches successful results for 30s, skips caching failures, and invalidates on mutations and force refreshes", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-policy-test-cache-"));
    try {
      let nowMs = Date.parse("2026-12-10T10:00:00.000Z");
      let policyTestCalls = 0;
      let nextPolicyTestOk = true;
      let releaseFirstPolicyTest: (() => void) | null = null;
      const fake = createFakeOrca({});

      createPluginWorker({
        v1DbPath: join(tmpDir, "state.sqlite"),
        now: () => nowMs,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "本地", kind: "local" },
            { hostId: "env:GcpCache", label: "GcpCache", kind: "environment", envName: "GcpCache" },
          ],
        }),
        remoteOps: {
          listRepos: async () => [{ path: "/remote/repo", name: "repo", aliasPaths: ["/remote/wt/child"] }],
          runRemote: async (_env, args) => {
            if (args[0] === "policy" && args[1] === "test") {
              policyTestCalls += 1;
              const callNo = policyTestCalls;
              if (callNo === 1 && releaseFirstPolicyTest === null) {
                await new Promise<void>((r) => { releaseFirstPolicyTest = r; });
              }
              if (!nextPolicyTestOk) {
                return { ok: false, output: null, error: "policy test transient error" };
              }
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "policy",
                  protocol_version: 1,
                  data: { action: "review", reason: `call-${callNo}`, agent: "codex", model: "gpt-6.2-astra", effort: "high" },
                },
              };
            }
            if (args[0] === "status") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "status",
                  protocol_version: 1,
                  data: { cliVersion: "1.11.0", pipelines: [] },
                },
              };
            }
            if (args[0] === "config" && args[1] === "show") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: {
                    source: "repo",
                    path: "/remote/repo/.owlgate/policy.yaml",
                    policy: { version: 1, roles: { reviewer: [], oracle: [] }, cross_family: { reviewer: "any", oracle: "any" }, rules: [] },
                  },
                },
              };
            }
            if (args[0] === "config" && (args[1] === "set" || args[1] === "unset")) {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "config",
                  protocol_version: 1,
                  data: { ok: true, hash: `h-${nowMs}`, path: "/remote/repo/.owlgate/policy.yaml" },
                },
              };
            }
            if (args[0] === "quotas") {
              return {
                ok: true,
                output: {
                  schema_version: 1,
                  ok: true,
                  command: "quotas",
                  protocol_version: 1,
                  data: { agents: [], installedAgents: ["codex"], fetchedAt: new Date(nowMs).toISOString() },
                },
              };
            }
            return { ok: false, output: null, error: `unexpected ${args.join(" ")}` };
          },
        },
      })(fake.api);

      await fake.handlers.get("v1.snapshot")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo" });

      const p1 = fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo" });
      const p2 = fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo" });
      await new Promise((r) => setTimeout(r, 10));
      releaseFirstPolicyTest!();
      const [r1, r2] = (await Promise.all([p1, p2])) as [{ ok: boolean; reason?: string }, { ok: boolean; reason?: string }];
      expect(r1.ok && r2.ok).toBe(true);
      expect(r1.reason).toBe("call-1");
      expect(r2.reason).toBe("call-1");
      expect(policyTestCalls).toBe(1);

      nowMs += 20_000;
      const rCached = (await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo/" })) as { ok: boolean; reason?: string };
      expect(rCached.ok).toBe(true);
      expect(rCached.reason).toBe("call-1");
      expect(policyTestCalls).toBe(1);

      nowMs += 11_000;
      const rExpired = (await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo" })) as { ok: boolean; reason?: string };
      expect(rExpired.ok).toBe(true);
      expect(rExpired.reason).toBe("call-2");
      expect(policyTestCalls).toBe(2);

      await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/wt/child" });
      expect(policyTestCalls).toBe(3);
      await fake.handlers.get("v1.config.save")!({ hostId: "env:GcpCache", scope: "repo", repoRoot: "/remote/repo", patch: { review: { max_rounds: 6 } } });
      const rAfterSavePrimary = (await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo" })) as { ok: boolean; reason?: string };
      const rAfterSaveAlias = (await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/wt/child" })) as { ok: boolean; reason?: string };
      expect(rAfterSavePrimary.ok && rAfterSaveAlias.ok).toBe(true);
      expect(policyTestCalls).toBe(5);

      await fake.handlers.get("v1.config.unset")!({ hostId: "env:GcpCache", scope: "repo", repoRoot: "/remote/repo", keys: ["review.max_rounds"] });
      await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo" });
      expect(policyTestCalls).toBe(6);

      await fake.handlers.get("v1.snapshot")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo", force: true });
      await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo" });
      expect(policyTestCalls).toBe(7);

      await fake.handlers.get("v1.quotas.list")!({ hostId: "env:GcpCache", force: true });
      await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo" });
      expect(policyTestCalls).toBe(8);

      await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo", force: true });
      expect(policyTestCalls).toBe(9);

      nextPolicyTestOk = false;
      const rColdFail = (await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/cold-fail" })) as { ok: boolean };
      expect(rColdFail.ok).toBe(false);
      expect(policyTestCalls).toBe(10);

      nextPolicyTestOk = true;
      const rColdRecover = (await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/cold-fail" })) as { ok: boolean; reason?: string };
      expect(rColdRecover.ok).toBe(true);
      expect(rColdRecover.reason).toBe("call-11");
      expect(policyTestCalls).toBe(11);

      nextPolicyTestOk = false;
      const rFail = (await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo", force: true })) as { ok: boolean };
      expect(rFail.ok).toBe(false);
      expect(policyTestCalls).toBe(12);

      nextPolicyTestOk = true;
      const rRetryAfterFail = (await fake.handlers.get("v1.policyTest")!({ hostId: "env:GcpCache", repoRoot: "/remote/repo" })) as { ok: boolean; reason?: string };
      expect(rRetryAfterFail.ok).toBe(true);
      expect(rRetryAfterFail.reason).toBe("call-13");
      expect(policyTestCalls).toBe(13);
    } finally {
      await deactivate();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("preserves cached per-agent models on transient/partial catalog warnings while dropping uninstalled or CLI-missing agents and keeping policyTest on fresh probes", async () => {
    const claudeOpus = { id: "claude/opus", agent: "claude", model: "opus", family: "claude", label: "Opus", efforts: ["high" as const] };
    const codexAstra = { id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai", label: "GPT-6.2-Astra", efforts: ["high" as const] };

    const partial = mergeModelCatalogWithCache([claudeOpus, codexAstra], {
      models: [codexAstra],
      warnings: ["claude: The provider did not return a model listing for this host and workspace."],
      error: "claude: The provider did not return a model listing for this host and workspace.",
    });
    expect(partial.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra", "claude/opus"]);
    expect(partial.warnings).toEqual(["claude: The provider did not return a model listing for this host and workspace."]);

    const modelNotFound = mergeModelCatalogWithCache([claudeOpus, codexAstra], {
      models: [codexAstra],
      warnings: ["claude: model not found"],
      error: "claude: model not found",
    });
    expect(modelNotFound.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra", "claude/opus"]);

    for (const cliMsg of [
      "claude: The agent CLI is missing.",
      "claude: The agent CLI is not installed.",
      "claude: Agent CLI not found.",
    ]) {
      const cliMissing = mergeModelCatalogWithCache([claudeOpus, codexAstra], {
        models: [codexAstra],
        warnings: [cliMsg],
        error: cliMsg,
      });
      expect(cliMissing.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra"]);
    }

    const uninstalled = mergeModelCatalogWithCache([claudeOpus, codexAstra], { models: [codexAstra] });
    expect(uninstalled.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra"]);

    const orcaFail = mergeModelCatalogWithCache([claudeOpus, codexAstra], {
      models: [],
      warnings: ["orca: agent_installed_failed"],
      error: "orca: agent_installed_failed",
    });
    expect(orcaFail.models.map((m) => m.id)).toEqual(["claude/opus", "codex/gpt-6.2-astra"]);

    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-model-cache-merge-"));
    const repoDir = join(tmpDir, "repo");
    mkdirSync(repoDir, { recursive: true });
    execFileSync("git", ["init"], { cwd: repoDir, stdio: "pipe" });
    execFileSync("git", ["config", "user.email", "t@example.com"], { cwd: repoDir, stdio: "pipe" });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir, stdio: "pipe" });
    writeFileSync(join(repoDir, "a.ts"), "export const x = 1;\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: repoDir, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "pipe" });
    mkdirSync(join(repoDir, ".owlgate"), { recursive: true });
    writeFileSync(
      join(repoDir, ".owlgate", "policy.yaml"),
      [
        "version: 1",
        "roles:",
        "  reviewer:",
        "    - agent: claude",
        "      model: opus",
        "      effort: high",
        "    - agent: codex",
        "      model: gpt-6.2-astra",
        "      effort: high",
      ].join("\n"),
      "utf8",
    );

    try {
      const storage = new Map<string, unknown>();
      let nowMs = 1_000_000;
      let listCalls = 0;
      let nextModelsRes: { readonly models: readonly (typeof claudeOpus)[]; readonly warnings?: readonly string[]; readonly error?: string } = {
        models: [claudeOpus, codexAstra],
      };

      const startWorker = () => {
        const fake = createFakeOrca({ workspaces: [{ id: "ws1", path: repoDir, hostId: "local" }] });
        const orcaWithStorage: OrcaWorkerApi = {
          ...fake.api,
          storage: {
            get: async <T = unknown>(key: string) => storage.get(key) as T | undefined,
            set: async (key: string, val: unknown) => { storage.set(key, val); },
            delete: async (key: string) => { storage.delete(key); },
          },
        };
        createPluginWorker({
          v1DbPath: join(tmpDir, "state.sqlite"),
          now: () => nowMs,
          discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "本地", kind: "local" }] }),
          listModels: async () => { listCalls += 1; return nextModelsRes; },
          listRateLimits: async () => [],
          listInstalledAgents: async () => [{ id: "claude", name: "Claude" }, { id: "codex", name: "Codex" }],
        })(orcaWithStorage);
        return fake.handlers;
      };

      const h1 = startWorker();
      const mWarm = (await h1.get("v1.models.list")!({ hostId: "local" })) as { ok: boolean; models: readonly { id: string }[]; warnings?: readonly string[] };
      expect(mWarm.models.map((m) => m.id)).toEqual(["claude/opus", "codex/gpt-6.2-astra"]);
      expect(listCalls).toBe(1);

      nextModelsRes = {
        models: [codexAstra],
        warnings: ["claude: The provider did not return a model listing for this host and workspace."],
        error: "claude: The provider did not return a model listing for this host and workspace.",
      };
      const mPartial = (await h1.get("v1.models.list")!({ hostId: "local", force: true })) as { ok: boolean; models: readonly { id: string }[]; warnings?: readonly string[]; error?: string };
      expect(mPartial.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra", "claude/opus"]);
      expect(mPartial.warnings).toEqual(["claude: The provider did not return a model listing for this host and workspace."]);
      expect(mPartial.error).toContain("claude:");
      expect(listCalls).toBe(2);

      const ptRes = (await h1.get("v1.policyTest")!({ hostId: "local", repoRoot: repoDir })) as { ok: boolean; agent?: string };
      expect(ptRes.ok).toBe(true);
      expect(ptRes.agent).toBe("codex");
      expect(listCalls).toBe(3);

      nextModelsRes = {
        models: [],
        warnings: ["orca: agent_installed_failed"],
        error: "orca: agent_installed_failed",
      };
      const mAllFail = (await h1.get("v1.models.list")!({ hostId: "local", force: true })) as { models: readonly { id: string }[]; warnings?: readonly string[] };
      expect(mAllFail.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra", "claude/opus"]);
      expect(listCalls).toBe(4);
      nowMs += 30_000;
      const mAllFailCached = (await h1.get("v1.models.list")!({ hostId: "local" })) as { cached?: boolean; models: readonly { id: string }[] };
      expect(mAllFailCached.cached).toBe(true);
      expect(mAllFailCached.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra", "claude/opus"]);
      expect(listCalls).toBe(4);
      nowMs += 31_000;
      await h1.get("v1.models.list")!({ hostId: "local" });
      expect(listCalls).toBe(5);
      await deactivate();

      const h2 = startWorker();
      const hydrated = (await h2.get("v1.models.list")!({ hostId: "local", cachedOnly: true })) as { cached?: boolean; models: readonly { id: string }[] };
      expect(hydrated.cached).toBe(true);
      expect(hydrated.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra", "claude/opus"]);

      let hCur = h2;
      for (const cliMsg of ["claude: The agent CLI is not installed.", "claude: Agent CLI not found."]) {
        nextModelsRes = { models: [claudeOpus, codexAstra] };
        const rewarmed = (await hCur.get("v1.models.list")!({ hostId: "local", force: true })) as { models: readonly { id: string }[] };
        expect(rewarmed.models.map((m) => m.id)).toEqual(["claude/opus", "codex/gpt-6.2-astra"]);

        nextModelsRes = { models: [codexAstra], warnings: [cliMsg], error: cliMsg };
        const refreshed = (await hCur.get("v1.models.list")!({ hostId: "local", force: true })) as { models: readonly { id: string }[]; warnings?: readonly string[] };
        expect(refreshed.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra"]);
        expect(refreshed.warnings).toEqual([cliMsg]);
        await deactivate();

        hCur = startWorker();
        const persistedAfterMissing = (await hCur.get("v1.models.list")!({ hostId: "local", cachedOnly: true })) as { cached?: boolean; models: readonly { id: string }[] };
        expect(persistedAfterMissing.cached).toBe(true);
        expect(persistedAfterMissing.models.map((m) => m.id)).toEqual(["codex/gpt-6.2-astra"]);
      }
    } finally {
      await deactivate();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("tracks delegation and rubrics keys in patchedPolicyKeys, subtractPolicySavePatch, and mergeGlobalIntoRepoPolicy", () => {
    expect(
      patchedPolicyKeys({
        delegation: { enabled: false, default_lease_ttl: "4h" },
        rubrics: { max_tokens_per_stage: 1200, items: { "owlgate/reviewer-lean-diff": { enforcement: "blocking" } } },
      }),
    ).toEqual([
      "delegation.enabled",
      "delegation.default_lease_ttl",
      "rubrics.max_tokens_per_stage",
      "rubrics.items.owlgate/reviewer-lean-diff",
    ]);

    const rem = subtractPolicySavePatch(
      {
        review: { max_rounds: 8 },
        rubrics: {
          max_tokens_per_stage: 1200,
          items: { "owlgate/reviewer-lean-diff": { enforcement: "blocking" }, "repo/custom": { enforcement: "off" } },
        },
      },
      {
        review: { max_rounds: 9 },
        rubrics: { items: { "repo/custom": { enforcement: "advisory" } } },
      },
    );
    expect(rem).toEqual({
      rubrics: { max_tokens_per_stage: 1200, items: { "owlgate/reviewer-lean-diff": { enforcement: "blocking" } } },
    });

    const baseCommon = {
      path: "/repo/.owlgate/policy.yaml",
      crossFamily: { reviewer: "prefer_cross" as const, oracle: "prefer_cross" as const },
      review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
      quota: { agents: {} },
      oracleCandidates: [],
      reviewerCandidates: [],
      rules: [],
    };
    const merged = mergeGlobalIntoRepoPolicy(
      {
        ...baseCommon,
        source: "repo",
        hashes: { global: "g1", repo: "r1" },
        fieldSources: {
          "delegation.enabled": "repo",
          "delegation.default_lease_ttl": "global",
          "rubrics.max_tokens_per_stage": "global",
          "rubrics.items.owlgate/reviewer-lean-diff": "repo",
          "rubrics.items.owlgate/oracle-plan-sharpen": "global",
        },
        delegation: { enabled: false, quiet_window: null, script: null, default_lease_ttl: "8h", max_decisions_per_lease: 5, allowed_paths: null },
        rubrics: {
          max_tokens_per_stage: 800,
          items: {
            "owlgate/reviewer-lean-diff": { enforcement: "blocking" },
            "owlgate/oracle-plan-sharpen": { enforcement: "advisory" },
          },
        },
      },
      {
        ...baseCommon,
        source: "global",
        hashes: { global: "g2", repo: null },
        fieldSources: {
          "delegation.enabled": "global",
          "delegation.default_lease_ttl": "global",
          "rubrics.max_tokens_per_stage": "global",
          "rubrics.items.owlgate/oracle-plan-sharpen": "global",
        },
        delegation: { enabled: true, quiet_window: null, script: "~/probe.mjs", default_lease_ttl: "4h", max_decisions_per_lease: 10, allowed_paths: null },
        rubrics: {
          max_tokens_per_stage: 1500,
          items: { "owlgate/oracle-plan-sharpen": { enforcement: "off" } },
        },
      },
    );
    expect(merged?.delegation?.enabled).toBe(false);
    expect(merged?.delegation?.default_lease_ttl).toBe("4h");
    expect(merged?.delegation?.script).toBe("~/probe.mjs");
    expect(merged?.rubrics?.max_tokens_per_stage).toBe(1500);
    expect(merged?.rubrics?.items["owlgate/reviewer-lean-diff"]).toEqual({ enforcement: "blocking" });
    expect(merged?.rubrics?.items["owlgate/oracle-plan-sharpen"]).toEqual({ enforcement: "off" });
  });
});
