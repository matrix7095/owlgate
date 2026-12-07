import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transformSync } from "esbuild";
import type { OrcaProjectInfo, OrcaWorkerApi, OrcaWorkspaceContext, OrcaWorkspaceInfo } from "orca/worker";
import { describe, expect, it, vi } from "vitest";
import { encodeFrame } from "../../src/adapters/frame/codec.js";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import { runCli } from "../../src/apps/cli/index.js";
import {
  clearEnvWorktreeCache,
  compareSemver,
  DEFAULT_RELEASE_TAG,
  ensureLocalCliAutoInstalled,
  extractExecErrorDetail,
  fetchLatestReleaseTag,
  isValidReleaseTag,
  listModelsViaOrca,
  orcaEnvironmentsFile,
  parseOrcaHostListJson,
  parseOrcaModelList,
  parsePairedEnvironments,
  PLUGIN_VERSION,
  runCliOnPairedEnv,
} from "../../src/apps/plugin/orca-env.js";
import { redactSecrets } from "../../src/apps/plugin/diagnostics.js";
import type {
  CockpitSnapshot,
  DiagnosticsListResponse,
  HostCheckUpdateResponse,
  SnapshotCachedResponse,
  VerdictGetResponse,
  WorkspaceHostChangedEvent,
  WorkspaceHostResponse,
} from "../../src/apps/plugin/protocol.js";
import {
  discoverOrcaHosts,
  evaluateToolBeforeHook,
  formatRemoteCliCommand,
  isProtocolVersionCompatible,
  isSshCliMissingError,
  isValidSshTarget,
  runLocalCliAsync,
  runRemoteCliViaOrca,
} from "../../src/apps/plugin/transport.js";
import {
  buildVerdictEditorViewModel,
  renderVerdictEditorHtml,
} from "../../src/apps/plugin/verdict-editor.js";
import { createPluginWorker, presentL2Escalation } from "../../src/apps/plugin/worker.js";

function createFakeOrca(opts: {
  readonly remoteHostOutput?: string;
  readonly remotePollOutputs?: readonly string[];
  readonly workspaces?: readonly OrcaWorkspaceInfo[];
  readonly projects?: readonly OrcaProjectInfo[];
  readonly activeContext?: OrcaWorkspaceContext | null | (() => OrcaWorkspaceContext | null);
  readonly settings?: Record<string, unknown>;
  readonly storage?: Map<string, unknown>;
}) {
  const handlers = new Map<string, (payload: unknown) => Promise<unknown> | unknown>();
  const posted: Array<{ event: string; payload: unknown }> = [];
  const notifications: Array<{ title: string; body?: string }> = [];
  const focusedTerminals: string[] = [];
  const openedEditors: Array<{ workspaceId: string; path: string }> = [];
  const closedTerminals: string[] = [];
  const createdCommands: string[] = [];
  const statusBar: Array<Record<string, unknown>> = [];
  const storage = opts.storage ?? new Map<string, unknown>();
  let readAttempt = 0;
  let hookHandler: ((ev: { agent?: string; tool?: string; input?: Record<string, unknown> }) => unknown) | null = null;

  const workspaces: readonly OrcaWorkspaceInfo[] = opts.workspaces ?? [
    { id: "ws-local-1", hostId: "local", path: "/repo" },
    { id: "ws-gcp-1", hostId: "ssh:gcp-dev-box", path: "/srv/repo" },
  ];
  const projects: readonly OrcaProjectInfo[] = opts.projects ?? [];

  const api: OrcaWorkerApi = {
    log: () => {},
    host: {
      call: async (method, params = {}) => {
        switch (method) {
          case "workspace.list":
            return { workspaces, truncated: false };
          case "workspace.readContext":
            return typeof opts.activeContext === "function" ? opts.activeContext() : (opts.activeContext ?? null);
          case "project.list":
            return { projects, truncated: false };
          case "workspace.open":
            return { opened: true };
          case "terminal.create":
            createdCommands.push(String(params["command"] ?? ""));
            return { terminalId: "term-sync-1" };
          case "terminal.read": {
            const raw = opts.remotePollOutputs
              ? (opts.remotePollOutputs[Math.min(readAttempt++, opts.remotePollOutputs.length - 1)] ?? "")
              : (opts.remoteHostOutput ?? "");
            return { lines: raw.split("\n"), truncated: false };
          }
          case "terminal.close":
            closedTerminals.push(String(params["terminalId"] ?? ""));
            return { closed: true };
          case "terminal.focus":
            focusedTerminals.push(String(params["terminalId"] ?? ""));
            return { focused: true };
          case "editor.open":
            openedEditors.push({
              workspaceId: String(params["workspaceId"] ?? ""),
              path: String(params["path"] ?? ""),
            });
            return { opened: true };
          case "notifications.show": {
            for (const key of Object.keys(params)) {
              if (key !== "title" && key !== "body") {
                throw new Error(`invalid_params: unknown field "${key}"`);
              }
            }
            notifications.push({
              title: String(params["title"] ?? ""),
              ...(typeof params["body"] === "string" ? { body: params["body"] } : {}),
            });
            return { delivered: true };
          }
          case "statusBar.update":
            statusBar.push(params);
            return { ok: true };
          default:
            throw new Error(`unknown_method: ${method}`);
        }
      },
    },
    panels: {
      handle: (method, fn) => {
        handlers.set(method, fn as (payload: unknown) => Promise<unknown> | unknown);
      },
      post: (event, payload) => {
        posted.push({ event, payload });
      },
    },
    hooks: {
      on: (_event, fn) => {
        hookHandler = fn as (ev: { agent?: string; tool?: string; input?: Record<string, unknown> }) => unknown;
      },
    },
    storage: {
      get: async (k) => storage.get(k),
      set: async (k, v) => {
        storage.set(k, v);
      },
    },
    settings: { get: async (k) => opts.settings?.[k] },
  };

  return {
    api,
    handlers,
    posted,
    notifications,
    focusedTerminals,
    openedEditors,
    closedTerminals,
    createdCommands,
    statusBar,
    storage,
    getHook: () => hookHandler,
  };
}

describe("M2 Plugin: worker, remote framed channel, hooks, L2 presentation, and verdict editor", () => {
  it("blocks dangerous commands in agent.tool.before (real Orca tool/input shape) and allows safe git commands", () => {
    expect(
      evaluateToolBeforeHook({
        agent: "claude",
        tool: "Bash",
        input: { command: "git push --no-verify origin main" },
      })?.deny,
    ).toContain("owlgate submit");
    expect(
      evaluateToolBeforeHook({
        agent: "claude",
        tool: "Bash",
        input: { command: "git push --force origin main" },
      })?.deny,
    ).toContain("L2");
    expect(
      evaluateToolBeforeHook({
        agent: "claude",
        tool: "Bash",
        input: { command: "git config core.hooksPath /tmp/empty" },
      })?.deny,
    ).toContain("core.hooksPath");
    expect(
      evaluateToolBeforeHook({
        agent: "claude",
        tool: "Bash",
        input: { command: "git push origin feat/clean" },
      }),
    ).toBeUndefined();
  });

  it("discovers remote runtime hosts via project.list fallback and validates SSH targets safely", async () => {
    const fake = createFakeOrca({
      workspaces: [{ id: "ws-1", projectId: "proj-gcp", hostId: null, path: "/home/Administrator/workspace/owlgate" }],
      projects: [{ id: "proj-gcp", name: "owlgate", hostId: "runtime:95767bec-502e", path: "/home/Administrator/workspace/owlgate" }],
    });
    const discovered = await discoverOrcaHosts(fake.api);
    expect(discovered.hostIds).toContain("runtime:95767bec-502e");
    expect(discovered.workspaces[0]?.effectiveHostId).toBe("runtime:95767bec-502e");

    expect(isValidSshTarget("Administrator@100.122.70.39")).toBe(true);
    expect(isValidSshTarget("gcp-dev-box")).toBe(true);
    expect(isValidSshTarget("-oProxyCommand=id")).toBe(false);
    expect(isValidSshTarget("host; rm -rf /")).toBe(false);
    expect(formatRemoteCliCommand(["version"])).toContain('PATH="$HOME/.local/bin:$PATH" owlgate');

    const cliHosts = parseOrcaHostListJson(
      JSON.stringify({
        ok: true,
        result: {
          hosts: [
            { kind: "local", name: "this machine", id: "local", machineName: "MacBook", platform: "darwin" },
            { kind: "environment", name: "Gcp", id: "env-1", selector: "--environment Gcp" },
            { kind: "environment", name: "Mini", id: "env-2", selector: "--environment Mini" },
            { kind: "environment", name: "WinNas", id: "env-3", selector: "--environment WinNas" },
          ],
        },
      }),
    );
    expect(cliHosts.map((h) => [h.hostId, h.label])).toEqual([
      ["local", "本地 (MacBook)"],
      ["env:Gcp", "Gcp"],
      ["env:Mini", "Mini"],
      ["env:WinNas", "WinNas"],
    ]);

    const tmpHome = mkdtempSync(join(tmpdir(), "owlgate-autoinstall-"));
    const prevLocalAppData = process.env["LOCALAPPDATA"];
    process.env["LOCALAPPDATA"] = join(tmpHome, "AppData", "Local");
    try {
      const installed = ensureLocalCliAutoInstalled(process.cwd(), tmpHome, "linux", "/usr/bin/node");
      expect(installed.installedPath).toBe(join(tmpHome, ".local", "bin", "owlgate"));
      expect(installed.created).toBe(true);
      const unixShim = readFileSync(installed.installedPath!, "utf8");
      expect(unixShim).toContain("# owlgate-plugin-shim");
      expect(unixShim).toContain("ELECTRON_RUN_AS_NODE=1 exec ");

      const winInstalled = ensureLocalCliAutoInstalled(process.cwd(), tmpHome, "win32", "C:\\Program Files\\orca\\Orca.exe");
      expect(winInstalled.installedPath).toBe(join(tmpHome, "AppData", "Local", "owlgate", "owlgate.cmd"));
      expect(winInstalled.created).toBe(true);
      const winShim = readFileSync(winInstalled.installedPath!, "utf8");
      expect(winShim).toContain('set "ELECTRON_RUN_AS_NODE=1"');
      expect(winShim).toContain("setlocal");
    } finally {
      if (prevLocalAppData === undefined) delete process.env["LOCALAPPDATA"];
      else process.env["LOCALAPPDATA"] = prevLocalAppData;
      rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("auto-switches from local ENOENT to reachable remote host and manages custom SSH hosts", async () => {
    const fake = createFakeOrca({
      workspaces: [{ id: "ws-gcp", hostId: "runtime:gcp123456", path: "/home/Administrator/workspace/owlgate" }],
    });
    let gcpVersion = "0.1.0-canary.6";
    const activate = createPluginWorker({
      skipAutoInstallLocal: true,
      discoverCliHosts: () => ({
        hosts: [
          { kind: "local", hostId: "local", label: "本地 (Mac)" },
          { kind: "environment", hostId: "env:Gcp", label: "Gcp", envName: "Gcp" },
        ],
      }),
      installPairedEnvCli: async (envName, tag) => {
        if (tag) gcpVersion = tag.replace(/^v/, "");
        return { ok: true, message: `installed on ${envName}` };
      },
      runLocal: () => ({ ok: false, output: null, error: "spawnSync owlgate ENOENT" }),
      runRemote: async (_orca, _hostId, args) => ({
        ok: true,
        output: {
          schema_version: 1,
          ok: true,
          command: args[0] ?? "version",
          protocol_version: 1,
          data:
            args[0] === "version"
              ? { version: gcpVersion, protocolRange: ">=1 <2" }
              : { cliVersion: gcpVersion, protocolRange: ">=1 <2", runs: [] },
        },
      }),
    });
    activate(fake.api);

    const snap = (await fake.handlers.get("snapshot.get")!({ hostId: "local" })) as {
      hostId: string;
      protocolCompatible: boolean;
      hosts: Array<{ hostId: string; label: string }>;
    };
    expect(snap.hostId).toBe("env:Gcp");
    expect(snap.protocolCompatible).toBe(true);
    expect(snap.hosts.some((h) => h.hostId === "env:Gcp" && h.label === "Gcp")).toBe(true);

    const installRes = (await fake.handlers.get("hosts.installCli")!({ hostId: "env:Gcp" })) as {
      ok: boolean;
      message: string;
    };
    expect(installRes.ok).toBe(true);
    expect(installRes.message).toContain("Gcp");

    const upd = (await fake.handlers.get("config.update")!({
      hostId: "env:Gcp",
      repoPath: "/home/Administrator/workspace/owlgate",
      roles: {
        reviewer: { crossFamily: true, chain: [{ agent: "codex", model: "gpt-6.2-sol", effort: "xhigh" }] },
      },
    })) as { ok: boolean };
    expect(upd.ok).toBe(true);

    const badAdd = (await fake.handlers.get("hosts.addSsh")!({ target: "-oBad=1" })) as { ok: boolean };
    expect(badAdd.ok).toBe(false);

    const goodAdd = (await fake.handlers.get("hosts.addSsh")!({ target: "Administrator@100.122.70.39" })) as {
      ok: boolean;
      hostId: string;
    };
    expect(goodAdd.ok).toBe(true);
    expect(goodAdd.hostId).toBe("direct-ssh:Administrator@100.122.70.39");
  });

  it("persists user-wide settings and ordered role chains via `owlgate config show|set`", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-cfg-cmd-"));
    const prevCfgDir = process.env["OWLGATE_CONFIG_DIR"];
    process.env["OWLGATE_CONFIG_DIR"] = join(dir, "user-config");
    try {
      runGit(dir, ["init", "-b", "main"]);
      runGit(dir, ["config", "user.email", "t@example.com"]);
      runGit(dir, ["config", "user.name", "Tester"]);
      writeFileSync(join(dir, "README.md"), "# demo\n", "utf8");
      runGit(dir, ["add", "."]);
      runGit(dir, ["commit", "-m", "init"]);

      const ledgerPath = join(dir, "ledger.v1.sqlite");
      const setRes = await runCli(
        [
          "config",
          "set",
          "--repo-root",
          dir,
          "--preset",
          "strict-guard",
          "--overnight-start",
          "22:30",
          "--overnight-end",
          "08:30",
          "--models-mode",
          "detailed",
          "--budget",
          "large",
          "--roles-json",
          JSON.stringify({
            reviewer: {
              agent: "codex",
              model: "gpt-6.2-sol",
              effort: "xhigh",
              crossFamily: true,
              fallbacks: [{ agent: "claude", model: "claude-opus-5-5", effort: "high" }],
            },
          }),
          "--oracle",
          "claude/claude-opus-5-5",
          "--json",
        ],
        { cwd: dir, ledgerPath },
      );
      expect(setRes.exitCode).toBe(0);
      expect(setRes.output.data?.["saved"]).toBe(true);

      const showRes = await runCli(["config", "show", "--repo-root", dir, "--json"], { cwd: dir, ledgerPath });
      expect(showRes.exitCode).toBe(0);
      expect(showRes.output.data?.["initialized"]).toBe(true);
      const globalFile = JSON.parse(readFileSync(join(dir, "user-config", "settings.json"), "utf8")) as Record<string, unknown>;
      expect(globalFile["preset"]).toBeUndefined();

      const modelOnly = await runCli(["config", "set", "--reviewer", "claude/claude-sonnet-5-5", "--json"], { cwd: tmpdir(), ledgerPath });
      expect(modelOnly.exitCode).toBe(0);
      const bad = await runCli(["config", "set", "--roles-json", JSON.stringify({ reviewer: { agent: "codex", model: "", effort: "bad" } }), "--json"], { cwd: tmpdir(), ledgerPath });
      expect(bad.exitCode).not.toBe(0);
      const cfg = showRes.output.data?.["config"] as {
        preset: string;
        overnightWindow: { start: string; end: string };
        models: {
          mode: string;
          budget: string;
          roles?: Record<string, { agent: string; model: string; crossFamily?: boolean; fallbacks?: { model: string }[] }>;
        };
      };
      expect(cfg.preset).toBe("strict-guard");
      expect(cfg.overnightWindow).toEqual({ start: "22:30", end: "08:30" });
      expect(cfg.models.mode).toBe("detailed");
      expect(cfg.models.budget).toBe("large");
      expect(cfg.models.roles?.["reviewer"]?.model).toBe("gpt-6.2-sol");
      expect(cfg.models.roles?.["reviewer"]?.crossFamily).toBe(true);
      expect(cfg.models.roles?.["reviewer"]?.fallbacks?.map((f) => f.model)).toEqual(["claude-opus-5-5"]);
      const after = await runCli(["config", "show", "--repo-root", dir, "--json"], { cwd: dir, ledgerPath });
      const afterCfg = after.output.data?.["config"] as { preset: string; models: { roles?: Record<string, { model: string }> } };
      expect(afterCfg.preset).toBe("strict-guard");
      expect(afterCfg.models.roles?.["reviewer"]?.model).toBe("claude-sonnet-5-5");
      expect(cfg.models.roles?.["oracle"]?.model).toBe("claude-opus-5-5");
    } finally {
      if (prevCfgDir === undefined) delete process.env["OWLGATE_CONFIG_DIR"];
      else process.env["OWLGATE_CONFIG_DIR"] = prevCfgDir;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads framed JSON over Orca 1.4.290 host.call terminal channel (with polling) and closes terminal afterward (3.6)", async () => {
    const cliJson = JSON.stringify({
      schema_version: 1,
      ok: true,
      command: "version",
      protocol_version: 1,
      data: { version: "0.1.0-canary.2", protocolRange: ">=1 <2" },
    });
    const fake = createFakeOrca({
      remotePollOutputs: [
        "starting...",
        `\u001b[36m[sync]\u001b[0m\n${encodeFrame(cliJson, "sync0001")}`,
      ],
    });

    const res = await runRemoteCliViaOrca(fake.api, "ssh:gcp-dev-box", ["version"], "req-1", {
      pollIntervalMs: 1,
      timeoutMs: 1000,
    });
    expect(res.ok).toBe(true);
    expect(res.output?.data?.["protocolRange"]).toBe(">=1 <2");
    expect(fake.closedTerminals).toEqual(["term-sync-1"]);
    expect(fake.createdCommands[0]).toContain('PATH="$HOME/.local/bin:$PATH" owlgate');

    const missing = await runRemoteCliViaOrca(fake.api, "ssh:offline-box", ["version"], undefined, {
      pollIntervalMs: 0,
      timeoutMs: 100,
    });
    expect(missing.ok).toBe(false);
    expect(missing.stale).toBe(true);
    expect(missing.error).toContain("无工作区");

    const corruptFake = createFakeOrca({
      remoteHostOutput: `@@OG-BEGIN bad00001 ${"0".repeat(64)}\nAAAA\n@@OG-END bad00001\n`,
    });
    const corrupt = await runRemoteCliViaOrca(corruptFake.api, "ssh:gcp-dev-box", ["version"], undefined, {
      pollIntervalMs: 0,
      timeoutMs: 100,
    });
    expect(corrupt.ok).toBe(false);
    expect(corrupt.stale).toBe(true);
  });

  it("enforces protocolRange handshake and serves snapshot, jump, and verdict.open via host.call", async () => {
    expect(isProtocolVersionCompatible(">=1 <2", 1)).toBe(true);
    expect(isProtocolVersionCompatible(">=2 <3", 1)).toBe(false);

    const fake = createFakeOrca({});
    const activate = createPluginWorker({
      skipAutoInstallLocal: true,
      discoverCliHosts: () => ({ hosts: [] }),
      runLocal: (args) => {
        if (args[0] === "version") {
          return {
            ok: true,
            output: {
              schema_version: 1,
              ok: true,
              command: "version",
              protocol_version: 1,
              data: { version: "0.1.0-canary.2", protocolRange: ">=2 <3" },
            },
          };
        }
        if (args[0] === "show") {
          return {
            ok: true,
            output: {
              schema_version: 1,
              ok: true,
              command: "show",
              protocol_version: 1,
              data: { run: { repo: "repo" }, exportedPath: "/repo/.owlgate/review/r1.owlgate" },
            },
          };
        }
        return {
          ok: true,
          output: { schema_version: 1, ok: true, command: args[0] ?? "ok", protocol_version: 1, data: args[0] === "config" ? { repoSlug: "repo", repoRoot: "/repo" } : {} },
        };
      },
    });
    activate(fake.api);

    const snap = (await fake.handlers.get("snapshot.get")!({ hostId: "local" })) as {
      protocolCompatible: boolean;
      protocolNotice: string;
    };
    expect(snap.protocolCompatible).toBe(false);
    expect(snap.protocolNotice).toContain("请升级 CLI");

    await fake.handlers.get("jump.open")!({ terminalId: "term-oracle-1" });
    expect(fake.focusedTerminals).toEqual(["term-oracle-1"]);

    await fake.handlers.get("verdict.open")!({ hostId: "local", runId: "r1" });
    expect(fake.openedEditors).toEqual([
      { workspaceId: "ws-local-1", path: "/repo/.owlgate/review/r1.owlgate" },
    ]);
  });

  it("shows Needs You and running counts in the status bar and notifies only escalations that are new since the first snapshot", async () => {
    const run = (id: string, status: string) => ({ run_id: id, repo: "matrix7095/owlgate", gate: "release-qa", status, updated_at: "2026-12-06T00:00:00Z" });
    let runs: unknown[] = [run("old", "escalated"), run("r-run", "running")];
    const worker = (settings: Record<string, unknown>) => {
      const fake = createFakeOrca({ settings });
      createPluginWorker({
        skipAutoInstallLocal: true,
        discoverCliHosts: () => ({ hosts: [] }),
        runLocal: (args) => ({
          ok: true,
          output: {
            schema_version: 1, ok: true, command: args[0] ?? "ok", protocol_version: 1,
            data: args[0] === "version"
              ? { version: "0.1.1", protocolRange: ">=1 <2" }
              : args[0] === "config"
                ? { cliVersion: "0.1.1", protocolRange: ">=1 <2", repoSlug: "repo", repoRoot: "/repo", runs }
                : {},
          },
        }),
      })(fake.api);
      return { fake, refresh: () => fake.handlers.get("snapshot.get")!({ hostId: "local", force: true }) };
    };

    const a = worker({});
    await a.refresh();
    await vi.waitFor(() => expect(a.fake.statusBar.at(-1)).toMatchObject({ id: "owlgate", text: "Needs You 1", tone: "warning" }));
    expect(a.fake.notifications).toEqual([]); // the backlog at startup is not replayed

    runs = [run("old", "escalated"), run("new", "escalated")];
    await a.refresh();
    await vi.waitFor(() => expect(a.fake.notifications.map((n) => n.title)).toEqual(["Needs You · matrix7095/owlgate"]));
    expect(a.fake.statusBar.at(-1)).toMatchObject({ text: "Needs You 2" });

    runs = [run("r-run", "running")];
    await a.refresh();
    await vi.waitFor(() => expect(a.fake.statusBar.at(-1)).toMatchObject({ text: "OwlGate · 1 running", tone: "accent" }));

    runs = [];
    const b = worker({ notifyNeedsYou: false });
    await b.refresh();
    runs = [run("x", "escalated")];
    await b.refresh();
    await vi.waitFor(() => expect(b.fake.statusBar.at(-1)).toMatchObject({ text: "Needs You 1" }));
    expect(b.fake.notifications).toEqual([]);
  });

  it("routes L2 presentation by orchestration task availability (2.1) with strict notifications.show params and renders .owlgate editor", async () => {
    const fake = createFakeOrca({});
    const withTask = await presentL2Escalation(fake.api, {
      id: "e1",
      repo: "matrix7095/owlgate",
      tier: "L2",
      summary: "migrations/** touched",
      runId: "r1",
      orchestrationTaskId: "task-99",
    });
    expect(withTask.channel).toBe("orchestration_gate");

    const withoutTask = await presentL2Escalation(fake.api, {
      id: "e2",
      repo: "matrix7095/owlgate",
      tier: "L2",
      summary: "auth/** touched",
      runId: "r2",
      orchestrationTaskId: null,
    });
    expect(withoutTask.channel).toBe("cockpit_and_notification");
    expect(fake.notifications.length).toBe(1);

    const vm = buildVerdictEditorViewModel(
      JSON.stringify({
        run: { run_id: "r1", repo: "matrix7095/owlgate", gate: "release-qa", decision: "APPROVED", head_sha: "a".repeat(40) },
        events: [{ seq: 1, reason: "Clean diff", evidence_ref: "src/index.ts:10", rollback_plan: "git revert aaaa" }],
      }),
    );
    const html = renderVerdictEditorHtml(vm);
    expect(html).toContain("F1");
    expect(html).toContain("src/index.ts:10");
    expect(html).toContain("git revert aaaa");
  });

  it("lists models from Orca's catalog with labels, gate-supported efforts and routing groups", async () => {
    const parsed = parseOrcaModelList("codex", {
      ok: true,
      result: {
        models: [
          { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", efforts: [{ value: "low" }, { value: "xhigh" }, { value: "max" }] },
          { id: "group/oracle", label: "Group Oracle · routing group" },
          { id: "default" },
        ],
      },
    });
    expect(parsed.map((m) => m.id)).toEqual(["codex/gpt-6.2-sol", "codex/group/oracle"]);
    expect(parsed[0]?.efforts).toEqual(["low", "xhigh"]);
    expect(parsed[0]?.label).toBe("GPT-6.2-Sol");

    const fake = createFakeOrca({});
    const calls: Array<string | null> = [];
    const activate = createPluginWorker({
      skipAutoInstallLocal: true,
      discoverCliHosts: () => ({ hosts: [] }),
      listModels: async (env) => {
        calls.push(env);
        return { models: parsed };
      },
    });
    activate(fake.api);
    const list = fake.handlers.get("models.list")!;
    const paired = (await list({ hostId: "env:Gcp" })) as { ok: boolean; models: unknown[]; source: string };
    expect(paired.ok).toBe(true);
    expect(paired.models).toHaveLength(2);
    await list({ hostId: "env:Gcp" });
    await list({ hostId: "local" });
    expect(calls).toEqual(["Gcp", null]);
    const ssh = (await list({ hostId: "direct-ssh:me@host" })) as { source: string };
    expect(ssh.source).toBe("unsupported");
  });

  it("preserves partial-agent errors, avoids caching incomplete catalogs, and prevents stale host models after host switch", async () => {
    const partial = await listModelsViaOrca("Paired", "orca", async (_bin, args) => {
      if (args[3] === "codex") throw new Error("desktop query timed out");
      return { ok: true, result: { models: [{ id: "claude-opus-5-5", label: "Opus 5.5" }] } };
    });
    expect(partial.models.map((m) => m.id)).toEqual(["claude/claude-opus-5-5"]);
    expect(partial.error).toContain("codex: desktop query timed out");

    const okFalse = await listModelsViaOrca("Paired", "orca", async (_bin, args) => {
      if (args[3] === "codex") return { ok: false, error: { message: "codex unavailable" } };
      return { ok: true, result: { models: [{ id: "claude-opus-5-5" }] } };
    });
    expect(okFalse.error).toContain("codex: codex unavailable");

    const dynamicAgents: string[] = [];
    const dynamic = await listModelsViaOrca(null, "orca", async (_bin, args) => {
      if (args[0] === "agent" && args[1] === "installed") {
        return {
          ok: true,
          result: {
            agents: [
              { id: "claude", name: "Claude" },
              { id: "antigravity", name: "Antigravity" },
              { id: "opencode", name: "OpenCode" },
              { id: "unsupported-xyz", name: "Other" },
            ],
          },
        };
      }
      const ag = args[3]!;
      dynamicAgents.push(ag);
      return {
        ok: true,
        result: {
          models: [{ id: ag === "antigravity" ? "gemini-4-neon" : ag === "opencode" ? "magpie/codex/gpt-6-astra" : "claude-opus-5-5" }],
        },
      };
    });
    expect(dynamicAgents).toEqual(["claude", "antigravity", "opencode"]);
    expect(dynamic.error).toBeUndefined();
    expect(dynamic.models.map((m) => `${m.agent}:${m.family}`)).toEqual([
      "claude:claude",
      "antigravity:gemini",
      "opencode:openai",
    ]);

    const emptyInstalledCalls: string[] = [];
    const emptyInstalled = await listModelsViaOrca(null, "orca", async (_bin, args) => {
      emptyInstalledCalls.push(args.join(" "));
      return { ok: true, result: { agents: [{ id: "unsupported-only", name: "Other" }] } };
    });
    expect(emptyInstalled.models).toEqual([]);
    expect(emptyInstalled.error).toBeUndefined();
    expect(emptyInstalledCalls).toEqual(["agent installed"]);

    const fake = createFakeOrca({});
    let attempts = 0;
    const activate = createPluginWorker({
      skipAutoInstallLocal: true,
      discoverCliHosts: () => ({ hosts: [] }),
      listModels: async () => {
        attempts += 1;
        if (attempts === 1) {
          return {
            models: [{ id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "anthropic" }],
            error: "codex: desktop query timed out",
          };
        }
        return {
          models: [
            { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "anthropic" },
            { id: "codex/gpt-6.2-sol", agent: "codex", model: "gpt-6.2-sol", family: "openai" },
          ],
        };
      },
    });
    activate(fake.api);
    const list = fake.handlers.get("models.list")!;
    const firstRes = (await list({ hostId: "env:Paired" })) as { ok: boolean; models: unknown[]; error?: string };
    expect(firstRes.ok).toBe(false);
    expect(firstRes.models).toHaveLength(1);
    expect(firstRes.error).toContain("codex");
    const secondRes = (await list({ hostId: "env:Paired" })) as { ok: boolean; models: unknown[]; error?: string };
    expect(secondRes.ok).toBe(true);
    expect(secondRes.models).toHaveLength(2);
    expect(secondRes.error).toBeUndefined();
    expect(attempts).toBe(2);

    interface FakeNode {
      type: unknown;
      props: Record<string, unknown>;
      children: unknown[];
    }
    const stubEl = (type: string) => (props: Record<string, unknown>) => ({ type, props, children: [] });
    let requestImpl: (method: string, payload?: unknown) => Promise<unknown> = async () => ({});
    const savedFiles: Array<{ suggestedName?: string; mimeType?: string; data: string | ArrayBuffer }> = [];
    const atomPersistScopes = new Map<string, string | undefined>();
    const listeners = new Map<string, (payload: unknown) => void>();
    const fakeOrcaUi = {
      atom: <T,>(a: unknown, b?: unknown, opts?: { persist?: string }) => {
        if (typeof a === "string") atomPersistScopes.set(a, opts?.persist);
        return { value: (b !== undefined ? b : a) as T };
      },
      read: <T,>(a: { value: T }) => a.value,
      set: <T,>(a: { value: T }, v: T) => {
        a.value = v;
      },
      update: <T,>(a: { value: T }, fn: (p: T) => T) => {
        a.value = fn(a.value);
      },
      plugin: {
        request: (method: string, payload?: unknown) => requestImpl(method, payload),
        on: (event: string, cb: (payload: unknown) => void) => {
          listeners.set(event, cb);
          return { dispose: () => listeners.delete(event) };
        },
      },
      files: {
        saveAs: async (opts: { suggestedName?: string; mimeType?: string; data: string | ArrayBuffer }) => {
          savedFiles.push(opts);
          return { status: "saved" as const };
        },
      },
      Badge: stubEl("Badge"),
      Box: stubEl("Box"),
      Button: stubEl("Button"),
      Callout: stubEl("Callout"),
      Card: stubEl("Card"),
      Code: stubEl("Code"),
      CodeView: stubEl("CodeView"),
      Collapsible: stubEl("Collapsible"),
      EmptyState: stubEl("EmptyState"),
      Grid: stubEl("Grid"),
      Heading: stubEl("Heading"),
      IconButton: stubEl("IconButton"),
      Image: stubEl("Image"),
      Input: stubEl("Input"),
      KeyValue: stubEl("KeyValue"),
      List: stubEl("List"),
      ListItem: stubEl("ListItem"),
      Row: stubEl("Row"),
      Select: stubEl("Select"),
      Separator: stubEl("Separator"),
      Slider: stubEl("Slider"),
      Spinner: stubEl("Spinner"),
      Stack: stubEl("Stack"),
      Switch: stubEl("Switch"),
      Tab: stubEl("Tab"),
      Tabs: stubEl("Tabs"),
      Text: stubEl("Text"),
    };
    const transformed = transformSync(readFileSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), "utf8"), {
      loader: "tsx",
      format: "cjs",
      jsx: "transform",
      jsxFactory: "h",
    });
    const exportsObj: Record<string, unknown> = {};
    const modObj = { exports: exportsObj };
    const runPanelModule = new Function("require", "module", "exports", "h", transformed.code) as (
      req: (spec: string) => unknown,
      mod: { exports: Record<string, unknown> },
      exp: Record<string, unknown>,
      h: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => FakeNode,
    ) => void;
    runPanelModule(
      (spec) => {
        if (spec === "orca") return fakeOrcaUi;
        throw new Error(`Unexpected runtime import in panel.tsx: ${spec}`);
      },
      modObj,
      exportsObj,
      (type, props, ...children) => ({ type, props: props ?? {}, children }),
    );
    const Panel = modObj.exports["default"] as () => FakeNode;
    const mergeModelCatalogs = modObj.exports["mergeModelCatalogs"] as (
      a: ReadonlyArray<{ id: string; agent: string; model: string; family: string; label?: string }>,
      b: ReadonlyArray<{ id: string; agent: string; model: string; family: string; label?: string }>,
    ) => ReadonlyArray<{ id: string; agent: string; model: string; family: string; label?: string }>;
    const setup = modObj.exports["setup"] as (ctx: { visible: { value: boolean }; subscriptions: Array<{ dispose(): void }> }) => void;

    const merged = mergeModelCatalogs(
      [{ id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "anthropic", label: "Opus 5.5" }],
      [
        { id: "claude/old-claude", agent: "claude", model: "old-claude", family: "anthropic" },
        { id: "codex/gpt-6.2-sol", agent: "codex", model: "gpt-6.2-sol", family: "openai" },
      ],
    );
    expect(merged.map((m) => m.id)).toEqual(["claude/claude-opus-5-5", "codex/gpt-6.2-sol"]);

    const modelSelectOptions = modObj.exports["modelSelectOptions"] as (
      list: ReadonlyArray<{ id: string; agent: string; model: string; family: string; label?: string }>,
      current: string,
    ) => Array<{ value: string; label: string; disabled?: boolean }>;
    const grouped = modelSelectOptions(
      [
        { id: "codex/group/oracle", agent: "codex", model: "group/oracle", family: "openai", label: "Group Oracle · routing group" },
        { id: "claude/opus", agent: "claude", model: "opus", family: "anthropic", label: "Opus" },
        { id: "claude/claude-sonnet-4-6", agent: "claude", model: "claude-sonnet-4-6", family: "anthropic", label: "Sonnet 4.6" },
      ],
      "claude-sonnet-4-6",
    );
    expect(grouped).toEqual([
      { value: "claude-sonnet-4-6", label: "Sonnet 4.6" },
      { value: "__heading_alias", label: "── 跟随最新 ──", disabled: true },
      { value: "opus", label: "Opus" },
      { value: "__heading_group", label: "── 路由组 ──", disabled: true },
      { value: "group/oracle", label: "Oracle" },
    ]);
    expect(modelSelectOptions([], "custom-model")).toEqual([{ value: "custom-model", label: "custom-model（当前）" }]);
    const filterModelsForPicker = modObj.exports["filterModelsForPicker"] as (
      all: ReadonlyArray<{ id: string; agent: string; model: string; family: string; label?: string }>,
      activeAgent: string,
      query: string,
    ) => ReadonlyArray<{ id: string; agent: string; model: string }>;
    const catalogMulti = [
      { id: "claude/claude-opus-5-5", agent: "claude", model: "claude-opus-5-5", family: "claude", label: "Opus 5.5" },
      { id: "antigravity/gemini-4-neon", agent: "antigravity", model: "gemini-4-neon", family: "gemini", label: "Gemini 4 Neon" },
      { id: "opencode/magpie/codex/gpt-6-astra", agent: "opencode", model: "magpie/codex/gpt-6-astra", family: "openai", label: "GPT-6 Astra" },
    ];
    expect(filterModelsForPicker(catalogMulti, "antigravity", "").map((m) => m.id)).toEqual(["antigravity/gemini-4-neon"]);
    expect(filterModelsForPicker(catalogMulti, "claude", "neon").map((m) => m.id)).toEqual(["antigravity/gemini-4-neon"]);
    expect(filterModelsForPicker(catalogMulti, "claude", "opencode").map((m) => m.id)).toEqual(["opencode/magpie/codex/gpt-6-astra"]);

    const findNodes = (node: unknown, pred: (n: FakeNode) => boolean, out: FakeNode[] = []): FakeNode[] => {
      if (!node || typeof node !== "object") return out;
      if (Array.isArray(node)) {
        for (const item of node) findNodes(item, pred, out);
        return out;
      }
      const n = node as FakeNode;
      if (pred(n)) out.push(n);
      if (n.props && "children" in n.props) findNodes(n.props["children"], pred, out);
      if (Array.isArray(n.children)) findNodes(n.children, pred, out);
      return out;
    };

    const makeSnap = (hostId: string, availableModels: Array<{ id: string; agent: string; model: string; family: string }>) => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", reachable: true, stale: false, lastSuccessIso: null, errorMessage: null },
        { hostId: "env:Paired", label: "Paired", reachable: true, stale: false, lastSuccessIso: null, errorMessage: null },
        { hostId: "direct-ssh:review@example.test", label: "review@example.test", reachable: true, stale: false, lastSuccessIso: null, errorMessage: null },
      ],
      repos: [],
      selectedRepo: null,
      repoInitialized: false,
      configLoaded: true,
      protocolCompatible: true,
      protocolNotice: null,
      defenseTier: "detect",
      defenseDetail: { prePushHookInstalled: false, keyExists: false, keyModeOk: false, forgeType: "auto", forgeTokenPresent: false },
      afkPrerequisites: { unlocked: false, missing: [] },
      presenceMode: "online",
      presenceExpiresAt: null,
      paused: false,
      overnightWindow: { enabled: true, start: "23:00", end: "09:00", timezone: "UTC", progressPct: 0 },
      roleChains: {
        reviewer: { crossFamily: true, chain: [{ agent: "codex", model: "gpt-6.2-sol", effort: "high" }] },
        oracle: { crossFamily: true, chain: [] },
      },
      availableModels,
      firstRoundPassRate7d: 1,
      unauditedMergedCount: 0,
      ketchupBanner: { mergedPrs: 0, delegatedDecisions: 0, pendingEscalations: 0 },
      pendingEscalations: [],
      activeRuns: [],
      recentRuns: [],
      cliVersion: "0.1.0",
      pluginVersion: "0.1.0",
      latestCliVersion: "0.1.0",
      cliUpdateAvailable: false,
      cliCanUpgrade: true,
      refreshedAt: "2026-12-06T00:00:00.000Z",
    });

    const hostSelect = () => findNodes(Panel(), (n) => n.type === fakeOrcaUi.Select && n.props["label"] === "主机")[0]!;
    const selectHostViaPicker = (label: string) => {
      const sel = hostSelect();
      const opt = (sel.props["options"] as Array<{ value: string; label: string }>).find((o) => o.label.startsWith(label))!;
      (sel.props["onChange"] as (v: string) => void)(opt.value);
    };
    const setSettingsOpen = (want: boolean) => {
      if ((findNodes(Panel(), (n) => n.type === fakeOrcaUi.Tabs && n.props["label"] === "设置项").length > 0) === want) return;
      (findNodes(Panel(), (n) => n.type === fakeOrcaUi.IconButton && n.props["icon"] === "settings" && n.props["label"] === "设置")[0]!.props["onPress"] as () => void)();
    };

    const localModelsDeferred = Promise.withResolvers<unknown>();
    const pairedModelsDeferred = Promise.withResolvers<unknown>();
    const localSnapDeferred = Promise.withResolvers<unknown>();
    const pairedSnapDeferred = Promise.withResolvers<unknown>();
    const modelCalls: string[] = [];

    requestImpl = (method, payload) => {
      const hostId = (payload as { hostId?: string } | undefined)?.hostId ?? "";
      if (method === "models.list") {
        modelCalls.push(hostId);
        return hostId === "local" ? localModelsDeferred.promise : pairedModelsDeferred.promise;
      }
      if (method === "snapshot.get") {
        return hostId === "local" ? localSnapDeferred.promise : pairedSnapDeferred.promise;
      }
      return Promise.resolve({ ok: true });
    };

    const flush = () => new Promise<void>((r) => setImmediate(r));
    const subs: Array<{ dispose(): void }> = [];
    setup({ visible: { value: true }, subscriptions: subs });
    await flush();
    expect(modelCalls).toEqual(["local"]);

    const treeBefore = Panel();
    expect(findNodes(treeBefore, (n) => n.type === fakeOrcaUi.Select && n.props["label"] === "主机")).toHaveLength(1);
    expect(findNodes(treeBefore, (n) => n.type === fakeOrcaUi.Tab).map((n) => n.props["value"])).toEqual(["overview", "history"]);
    listeners.get("snapshot.updated")?.(makeSnap("local", []));
    (findNodes(Panel(), (n) => n.type === fakeOrcaUi.IconButton && n.props["icon"] === "refresh")[0]!.props["onPress"] as () => void)();
    selectHostViaPicker("Paired");
    expect(modelCalls).toEqual(["local", "env:Paired"]);

    localModelsDeferred.resolve({
      ok: true,
      source: "orca",
      models: [{ id: "codex/local-only", agent: "codex", model: "local-only", family: "openai" }],
    });
    localSnapDeferred.resolve(makeSnap("local", [{ id: "codex/local-only", agent: "codex", model: "local-only", family: "openai" }]));
    await flush();

    listeners.get("snapshot.updated")?.(
      makeSnap("local", [{ id: "codex/local-only", agent: "codex", model: "local-only", family: "openai" }]),
    );

    pairedModelsDeferred.resolve({
      ok: false,
      source: "orca",
      models: [{ id: "claude/claude-on-paired", agent: "claude", model: "claude-on-paired", family: "anthropic" }],
      error: "codex: desktop query timed out",
    });
    await flush();

    setSettingsOpen(true);
    const treeWhileSnapLoading = Panel();
    const earlyAddButtons = findNodes(
      treeWhileSnapLoading,
      (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => typeof c === "string" && c.includes("添加候选")),
    );
    expect(earlyAddButtons).toHaveLength(0);

    pairedSnapDeferred.resolve(
      makeSnap("env:Paired", [{ id: "codex/codex-on-host", agent: "codex", model: "codex-on-host", family: "openai" }]),
    );
    await flush();

    const treeAfter = Panel();
    expect(hostSelect().props["value"]).toBe("env:Paired");
    // Candidate row is a left-aligned ListItem with the official brand icon; clicking opens the unified inline picker.
    const extractText = (node: unknown): string => {
      if (typeof node === "string" || typeof node === "number") return String(node);
      if (!node || typeof node !== "object") return "";
      const rec = node as { children?: unknown[] };
      return Array.isArray(rec.children) ? rec.children.map(extractText).join(" ") : "";
    };
    const triggerItem = findNodes(
      treeAfter,
      (n) => n.type === fakeOrcaUi.ListItem && extractText(n).includes("Codex"),
    )[0]!;
    expect(triggerItem).toBeDefined();
    expect(findNodes(treeAfter, (n) => n.type === fakeOrcaUi.Image).length).toBeGreaterThanOrEqual(1);
    (triggerItem.props["onPress"] as () => void)();
    const treeExpanded = Panel();
    const modelLists = findNodes(treeExpanded, (n) => n.type === fakeOrcaUi.List && String(n.props["label"]).endsWith("模型"));
    const listedTitles = findNodes(modelLists[0], (n) => n.type === fakeOrcaUi.ListItem).map((li) =>
      String(li.props["title"] ?? extractText(li)).trim(),
    );
    expect(listedTitles.some((t) => t.includes("codex-on-host"))).toBe(true);
    expect(listedTitles.some((t) => t.includes("local-only"))).toBe(false);
    expect(findNodes(modelLists[0], (n) => n.type === fakeOrcaUi.Image).length).toBeGreaterThanOrEqual(1);
    const effortSliders = findNodes(treeExpanded, (n) => n.type === fakeOrcaUi.Slider && String(n.props["label"]).endsWith("强度"));
    expect(effortSliders).toHaveLength(1);
    const warnings = findNodes(treeExpanded, (n) => n.type === fakeOrcaUi.Callout && n.props["tone"] === "warning");
    expect(warnings.some((w) => String(w.props["title"]).includes("未读全"))).toBe(true);

    const configUpdates: unknown[] = [];
    requestImpl = (method, payload) => {
      if (method === "config.update") {
        configUpdates.push(payload);
        return Promise.resolve({ ok: true });
      }
      return new Promise(() => {});
    };
    selectHostViaPicker("本地");
    selectHostViaPicker("Paired");
    const treeReturned = Panel();
    const saveBtns = findNodes(
      treeReturned,
      (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => typeof c === "string" && c.includes("保存")),
    );
    expect(saveBtns.every((b) => b.props["disabled"] === true)).toBe(true);
    for (const btn of saveBtns) (btn.props["onPress"] as (() => void) | undefined)?.();
    expect(configUpdates).toHaveLength(0);

    const cfgFailFake = createFakeOrca({});
    const cfgFailActivate = createPluginWorker({
      skipAutoInstallLocal: true,
      discoverCliHosts: () => ({ hosts: [] }),
      runLocal: (args) => {
        if (args[0] === "version") {
          return {
            ok: true,
            output: { schema_version: 1, ok: true, command: "version", protocol_version: 1, data: { protocolRange: ">=1 <2" } },
          };
        }
        if (args[0] === "status") {
          return {
            ok: true,
            output: { schema_version: 1, ok: true, command: "status", protocol_version: 1, data: { runs: [] } },
          };
        }
        return { ok: false, output: null, error: "config show timed out" };
      },
    });
    cfgFailActivate(cfgFailFake.api);
    const failedCfgSnap = (await cfgFailFake.handlers.get("snapshot.get")!({ hostId: "local" })) as {
      hostId: string;
      protocolCompatible: boolean;
      configLoaded: boolean;
    };
    expect(failedCfgSnap.protocolCompatible).toBe(true);
    expect(failedCfgSnap.configLoaded).toBe(false);

    requestImpl = (method, payload) => {
      if (method === "snapshot.get") {
        return Promise.resolve({
          ...failedCfgSnap,
          hosts: makeSnap("local", []).hosts,
        });
      }
      if (method === "models.list") {
        return Promise.resolve({
          ok: true,
          source: "orca",
          models: [{ id: "claude/claude-test", agent: "claude", model: "claude-test", family: "anthropic" }],
        });
      }
      if (method === "config.update") {
        configUpdates.push(payload);
        return Promise.resolve({ ok: true });
      }
      return Promise.resolve({ ok: true });
    };
    selectHostViaPicker("本地");
    await flush();
    const treeCfgFailed = Panel();
    expect(
      findNodes(
        treeCfgFailed,
        (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => typeof c === "string" && c.includes("添加候选")),
      ),
    ).toHaveLength(0);

    requestImpl = (method, payload) => {
      if (method === "snapshot.get") {
        return Promise.resolve(
          makeSnap("env:Paired", [{ id: "claude/claude-test", agent: "claude", model: "claude-test", family: "anthropic" }]),
        );
      }
      if (method === "models.list") {
        return Promise.resolve({
          ok: true,
          source: "orca",
          models: [{ id: "claude/claude-test", agent: "claude", model: "claude-test", family: "anthropic" }],
        });
      }
      if (method === "config.update") {
        configUpdates.push(payload);
        return Promise.resolve({ ok: true });
      }
      return Promise.resolve({ ok: true });
    };
    selectHostViaPicker("Paired");
    await flush();
    const addButtons = findNodes(
      Panel(),
      (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => typeof c === "string" && c.includes("添加候选")),
    );
    expect(addButtons.length).toBe(2);
    (addButtons[0]!.props["onPress"] as () => void)();
    const saveAfterEdit = findNodes(
      Panel(),
      (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => typeof c === "string" && c === "保存"),
    )[0]!;
    expect(saveAfterEdit.props["disabled"]).toBe(false);
    (saveAfterEdit.props["onPress"] as () => void)();
    await flush();
    expect(configUpdates).toHaveLength(1);
    const savedRoles = (configUpdates[0] as { roles: Record<string, unknown> }).roles;
    expect(Object.keys(savedRoles)).toEqual(["reviewer"]);

    (addButtons[0]!.props["onPress"] as () => void)();
    listeners.get("snapshot.updated")?.({
      ...makeSnap("env:Paired", [{ id: "claude/claude-test", agent: "claude", model: "claude-test", family: "anthropic" }]),
      selectedRepo: "/srv/paired-repo",
      roleChains: {
        reviewer: { crossFamily: true, chain: [{ agent: "codex", model: "gpt-6.2-sol", effort: "high" }] },
        oracle: { crossFamily: true, chain: [{ agent: "claude", model: "claude-remote-added", effort: "high" }] },
      },
    });
    const saveAfterConcurrent = findNodes(
      Panel(),
      (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => typeof c === "string" && c === "保存"),
    )[0]!;
    (saveAfterConcurrent.props["onPress"] as () => void)();
    await flush();
    expect(configUpdates).toHaveLength(2);
    expect(Object.keys((configUpdates[1] as { roles: Record<string, unknown> }).roles)).toEqual(["reviewer"]);
    expect((configUpdates[1] as { repoPath?: string }).repoPath).toBe("/srv/paired-repo");

    listeners.get("snapshot.updated")?.({
      ...makeSnap("env:Paired", [{ id: "claude/claude-test", agent: "claude", model: "claude-test", family: "anthropic" }]),
      selectedRepo: "/srv/paired-repo",
      roleChains: {
        reviewer: { crossFamily: true, chain: [{ agent: "codex", model: "gpt-old", effort: "high" }] },
        oracle: { crossFamily: true, chain: [{ agent: "claude", model: "claude-remote-added", effort: "high" }] },
      },
    });
    const switches = findNodes(Panel(), (n) => n.type === fakeOrcaUi.Switch && n.props["label"] === "跨家族优先");
    expect(switches).toHaveLength(2);
    (switches[0]!.props["onChange"] as (checked: boolean) => void)(false);
    (findNodes(Panel(), (n) => n.type === fakeOrcaUi.Switch && n.props["label"] === "跨家族优先")[0]!.props["onChange"] as (checked: boolean) => void)(true);
    listeners.get("snapshot.updated")?.({
      ...makeSnap("env:Paired", [{ id: "claude/claude-test", agent: "claude", model: "claude-test", family: "anthropic" }]),
      selectedRepo: "/srv/paired-repo",
      roleChains: {
        reviewer: { crossFamily: true, chain: [{ agent: "codex", model: "gpt-external", effort: "high" }] },
        oracle: { crossFamily: true, chain: [{ agent: "claude", model: "claude-remote-added", effort: "high" }] },
      },
    });
    const oracleSwitch = findNodes(Panel(), (n) => n.type === fakeOrcaUi.Switch && n.props["label"] === "跨家族优先")[1]!;
    (oracleSwitch.props["onChange"] as (checked: boolean) => void)(false);
    const saveOracleOnly = findNodes(
      Panel(),
      (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => typeof c === "string" && c === "保存"),
    )[0]!;
    (saveOracleOnly.props["onPress"] as () => void)();
    await flush();
    expect(configUpdates).toHaveLength(3);
    expect(Object.keys((configUpdates[2] as { roles: Record<string, unknown> }).roles)).toEqual(["oracle"]);

    const sshHost = "direct-ssh:review@example.test";
    requestImpl = (method, payload) => {
      if (method === "snapshot.get") {
        return Promise.resolve({
          ...makeSnap(sshHost, []),
          roleChains: { reviewer: { crossFamily: true, chain: [] }, oracle: { crossFamily: true, chain: [] } },
        });
      }
      if (method === "models.list") return Promise.resolve({ ok: false, source: "unsupported", models: [] });
      if (method === "config.update") {
        configUpdates.push(payload);
        return Promise.resolve({ ok: true });
      }
      return Promise.resolve({ ok: true });
    };
    selectHostViaPicker("review@example.test");
    await flush();
    const sshAdd = findNodes(
      Panel(),
      (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => typeof c === "string" && c.includes("添加候选")),
    )[0]!;
    (sshAdd.props["onPress"] as () => void)();
    const manualInput = findNodes(Panel(), (n) => n.type === fakeOrcaUi.Input && String(n.props["label"]).endsWith("模型 ID"))[0];
    expect(manualInput).toBeDefined();
    (manualInput!.props["onChange"] as (v: string) => void)("claude-opus-5-5");
    expect(findNodes(Panel(), (n) => n.type === fakeOrcaUi.Input && String(n.props["label"]).endsWith("模型 ID"))).toHaveLength(1);
    const sshSave = findNodes(
      Panel(),
      (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => typeof c === "string" && c === "保存"),
    )[0]!;
    expect(sshSave.props["disabled"]).toBe(false);
    (sshSave.props["onPress"] as () => void)();
    await flush();
    expect(configUpdates).toHaveLength(4);
    expect((configUpdates[3] as { roles: { reviewer: { chain: Array<{ model: string }> } } }).roles.reviewer.chain[0]?.model).toBe(
      "claude-opus-5-5",
    );

    let dynamicWorkspaces: OrcaWorkspaceInfo[] = [{ id: "ws-close", hostId: "local", path: "/previously-open" }];
    let lastConfigSetArgs: readonly string[] = [];
    const closeFake = createFakeOrca({});
    const origCall = closeFake.api.host.call;
    closeFake.api.host.call = async (method, params) => {
      if (method === "workspace.list") return { workspaces: dynamicWorkspaces, truncated: false };
      return origCall(method, params);
    };
    const closeActivate = createPluginWorker({
      skipAutoInstallLocal: true,
      discoverCliHosts: () => ({ hosts: [] }),
      runLocal: (args) => {
        if (args[0] === "config" && args[1] === "set") lastConfigSetArgs = args;
        return {
          ok: true,
          output: {
            schema_version: 1,
            ok: true,
            command: args[0] ?? "ok",
            protocol_version: 1,
            data: args[0] === "version" ? { protocolRange: ">=1 <2" } : { cliVersion: "0.4.1", protocolRange: ">=1 <2" },
          },
        };
      },
    });
    closeActivate(closeFake.api);
    await closeFake.handlers.get("snapshot.get")!({ hostId: "local", repoPath: "/previously-open" });
    dynamicWorkspaces = [];
    const afterClose = (await closeFake.handlers.get("snapshot.get")!({ hostId: "local", repoPath: null, force: true })) as {
      selectedRepo: string | null;
    };
    expect(afterClose.selectedRepo).toBeNull();
    await closeFake.handlers.get("config.update")!({ hostId: "local", overnightStart: "22:00" });
    expect(lastConfigSetArgs).not.toContain("--repo-root");

    let failConfig = false;
    const stalePrevFake = createFakeOrca({
      workspaces: [
        { id: "ws-a", hostId: "local", path: "/repo-a" },
        { id: "ws-b", hostId: "local", path: "/repo-b" },
      ],
    });
    const stalePrevActivate = createPluginWorker({
      skipAutoInstallLocal: true,
      discoverCliHosts: () => ({ hosts: [] }),
      runLocal: (args) => {
        if (failConfig) return { ok: false, output: null, error: "config timeout" };
        return {
          ok: true,
          output: {
            schema_version: 1,
            ok: true,
            command: args[0] ?? "ok",
            protocol_version: 1,
            data: {
              cliVersion: "0.4.1",
              protocolRange: ">=1 <2",
              config: { models: { roles: { reviewer: { agent: "codex", model: "gpt-a", effort: "high" } } } },
            },
          },
        };
      },
    });
    stalePrevActivate(stalePrevFake.api);
    const snapA = (await stalePrevFake.handlers.get("snapshot.get")!({ hostId: "local", repoPath: "/repo-a" })) as {
      configLoaded: boolean;
    };
    expect(snapA.configLoaded).toBe(true);
    const origNow = Date.now;
    try {
      Date.now = () => origNow() + 6 * 60_000;
      failConfig = true;
      const snapB = (await stalePrevFake.handlers.get("snapshot.get")!({ hostId: "local", repoPath: "/repo-b" })) as {
        selectedRepo: string | null;
        configLoaded: boolean;
      };
      expect(snapB.selectedRepo).toBe("/repo-b");
      expect(snapB.configLoaded).toBe(false);
    } finally {
      Date.now = origNow;
    }

    const repoBDeferred = Promise.withResolvers<unknown>();
    const repoWindowUpdates: unknown[] = [];
    requestImpl = (method, payload) => {
      const p = payload as { repoPath?: string | null } | undefined;
      if (method === "config.update") { repoWindowUpdates.push(payload); return Promise.resolve({ ok: true }); }
      if (method === "models.list") return Promise.resolve({ ok: true, source: "orca", models: [] });
      if (p?.repoPath === "/repo-b") return repoBDeferred.promise;
      return Promise.resolve({
        ...makeSnap("local", []),
        repos: [{ path: "/repo-a", name: "A" }, { path: "/repo-b", name: "B" }],
        selectedRepo: "/repo-a",
        repoSlug: "owlgate",
        defenseDetail: { prePushHookInstalled: true, keyExists: true, keyModeOk: true, forgeType: "github", forgeTokenPresent: true },
        recentRuns: [{ runId: "run-42", repo: "owlgate", gate: "release-qa", decision: "APPROVED", status: "completed", updatedAt: "2026-12-06T16:40:00Z" }],
        cliVersion: "0.1.0-canary.6", cliUpdateAvailable: true,
      });
    };
    selectHostViaPicker("本地");
    await flush();
    setSettingsOpen(true);
    (findNodes(Panel(), (n) => n.type === fakeOrcaUi.Input && n.props["label"] === "开始")[0]!.props["onChange"] as (v: string) => void)("22:00");
    (findNodes(Panel(), (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => c === "分支保护…"))[0]!.props["onPress"] as () => void)();
    expect(findNodes(Panel(), (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => c === "确认开启"))).toHaveLength(1);
    (findNodes(Panel(), (n) => n.type === fakeOrcaUi.Select && n.props["label"] === "仓库")[0]!.props["onChange"] as (v: string) => void)("/repo-b");
    expect(findNodes(Panel(), (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => c === "确认开启"))).toHaveLength(0);
    const saveWindowWhileSwitching = findNodes(Panel(), (n) => n.type === fakeOrcaUi.Button && n.children.some((c) => c === "保存定时设置"))[0]!;
    expect(saveWindowWhileSwitching.props["disabled"]).toBe(true);
    (saveWindowWhileSwitching.props["onPress"] as () => void)();
    expect(repoWindowUpdates).toHaveLength(0);

    setSettingsOpen(false);
    const installRequests: unknown[] = [], verdictGets: unknown[] = [], verdictOpens: unknown[] = [], UI = fakeOrcaUi;
    const nodes = (t: FakeNode, ty: unknown, fn: (n: FakeNode) => boolean = () => true) => findNodes(t, (n) => n.type === ty && fn(n));
    const btnByText = (t: FakeNode, s: string) => nodes(t, UI.Button, (n) => n.children.includes(s))[0]!;
    const press = (n: FakeNode) => (n.props["onPress"] as () => void)();
    requestImpl = (m, p) => m === "hosts.installCli" ? (installRequests.push(p), Promise.resolve({ ok: true, message: "ok" })) : m === "verdict.get" ? (verdictGets.push(p), Promise.resolve({ ok: true, detail: { runId: "run-42", repo: "owlgate", branch: "feat", gate: "release-qa", decision: "APPROVED", status: "completed", headSha: "abcdef1234567890", updatedAt: "2026-12-06T16:40:00Z", summary: "ok", findings: [{ id: "F1", severity: "P1", title: "I", location: "src/worker.ts:42", trace: ["s1"], reproCmd: "node qa-repro.mjs", reproExpect: "exit=0", reproFiles: [{ path: "qa-repro.mjs", content: "console.log(1)" }] }], safetyFacts: [{ fact: "ok", proofLevel: 3, ref: "tsc --noEmit" }], followUps: [{ title: "P", category: "chore", details: "d", location: "src/a.ts:1" }], events: [{ seq: 1, at: "2026-12-06T16:40:00Z", decision: "APPROVED", reason: "ok", evidenceRef: "src/panel.tsx:10" }] } })) : m === "verdict.open" ? (verdictOpens.push(p), Promise.resolve({ ok: false, error: "当前窗口未打开对应工作区" })) : Promise.resolve({ ok: true });
    press(btnByText(Panel(), "升级"));
    await flush();
    expect(installRequests).toEqual([{ hostId: "local", versionTag: "v0.1.0" }]);
    press(nodes(Panel(), UI.ListItem, (n) => String(n.props["title"] ?? "").includes("通过 · owlgate"))[0]!);
    await flush();
    expect(verdictGets).toEqual([{ hostId: "local", runId: "run-42" }]);
    const dt = Panel();
    for (const c of ["src/panel.tsx:10", "src/worker.ts:42", "tsc --noEmit"]) expect(nodes(dt, UI.CodeView, (n) => n.props["code"] === c)).toHaveLength(1);
    expect(nodes(dt, UI.Code, (n) => n.children.includes("node qa-repro.mjs"))).toHaveLength(1);
    expect(nodes(dt, UI.Collapsible, (n) => n.props["title"] === "qa-repro.mjs")).toHaveLength(1);
    press(nodes(dt, UI.IconButton, (n) => n.props["icon"] === "open-external")[0]!);
    await flush();
    expect(verdictOpens).toHaveLength(1);
    expect(nodes(Panel(), UI.Callout, (n) => String(n.props["title"]).includes("未打开对应工作区"))).toHaveLength(1);

    const jumpRequests: unknown[] = [], dismissRequests: unknown[] = [];
    listeners.get("snapshot.updated")?.({
      ...makeSnap("local", []),
      selectedRepo: "/repo-b",
      pendingEscalations: [{ id: "esc-9", repo: "matrix7095/owlgate", tier: "L2", summary: "1 P0 finding inconclusive", runId: "esc-9", orchestrationTaskId: null, branch: "feat/stuck", headSha: "deadbeef1234", gate: "release-qa", workspaceId: "ws-9", terminalId: "term-9" }],
    });
    requestImpl = (m, p) => m === "jump.open" ? (jumpRequests.push(p), Promise.resolve({ ok: true })) : m === "escalation.dismiss" ? (dismissRequests.push(p), Promise.resolve({ ok: true })) : Promise.resolve({ ok: true });
    const escTree = Panel();
    expect(nodes(escTree, UI.Collapsible, (n) => String(n.props["title"] ?? "").includes("feat/stuck"))).toHaveLength(1);
    press(btnByText(escTree, "回到主会话"));
    await flush();
    expect(jumpRequests).toEqual([{ terminalId: "term-9", workspaceId: "ws-9" }]);
    press(btnByText(Panel(), "标记已处理"));
    await flush();
    expect(dismissRequests).toEqual([{ hostId: "local", runId: "esc-9", repo: "matrix7095/owlgate", repoPath: "/repo-b" }]);

    listeners.get("snapshot.updated")?.({ ...makeSnap("local", []), selectedRepo: "/repo-b", hosts: [{ hostId: "local", label: "本地", reachable: false, stale: true, lastSuccessIso: "2026-12-06T08:00:00Z", errorMessage: "timeout" }, ...makeSnap("local", []).hosts.slice(1)] });
    const st = Panel();
    expect(nodes(st, UI.Badge, (n) => n.children.some((c) => typeof c === "string" && c.startsWith("已离线")))).toHaveLength(1);
    expect(btnByText(st, "托管 8h").props["disabled"]).toBe(true);

    expect([atomPersistScopes.get("host"), atomPersistScopes.get("panelTab")]).toEqual(["storage", "storage"]);
    setSettingsOpen(true);
    requestImpl = (m) => (m === "models.list" ? Promise.resolve({ ok: false, source: "orca", models: [], error: 'claude: ghp_1234567890abcdefghij1234567890\n{"Authorization":"Token panAuth88"}\nAuthorization: Negotiate negPan99\nX-API-Key: hdrsecret99\nCookie: a=1]2; sid="ckpanel88"; theme=dark\nCookie: "q"; sid=ckPQ99\nBearer supersecretbearertoken123456' }) : m === "diagnostics.list" ? Promise.reject(new Error("down")) : Promise.resolve({ ok: true }));
    press(nodes(Panel(), UI.IconButton, (n) => n.props["label"] === "刷新模型")[0]!);
    await flush();
    press(btnByText(Panel(), "导出"));
    await flush();
    const expTxt = String(savedFiles.at(-1)?.data ?? "");
    expect(savedFiles.at(-1)?.suggestedName).toMatch(/^owlgate-diagnostics-.*\.log$/);
    expect(expTxt).toContain("[REDACTED_GH_TOKEN]");
    for (const s of ["panAuth88", "negPan99", "hdrsecret99", "ckpanel88", "ckPQ99", "supersecretbearertoken123456", "ghp_1234567890"]) expect(expTxt).not.toContain(s);

    requestImpl = (m) => (m === "snapshot.get" ? Promise.resolve({ ...makeSnap("local", []), hosts: [{ hostId: "local", label: "本地", reachable: true, stale: false, lastSuccessIso: null, errorMessage: null }] }) : m === "models.list" ? Promise.resolve({ ok: true, source: "orca", models: [] }) : Promise.resolve({ ok: true }));
    selectHostViaPicker("Paired");
    await flush();
    expect(hostSelect().props["value"]).toBe("local");

    // Cached snapshot must NOT overwrite existing fresh snapshot for the same host (4.3).
    listeners.get("snapshot.updated")?.({ ...makeSnap("local", []), cliVersion: "0.1.0-canary.8", cliUpdateAvailable: true, cliCanUpgrade: true, fromCache: true });
    setSettingsOpen(true);
    const afterIgnoredCache = Panel();
    expect(nodes(afterIgnoredCache, UI.Button, (n) => n.children.some((c) => typeof c === "string" && c.startsWith("升级")))).toHaveLength(0);
    for (const s of subs) s.dispose();
  });

  it("compares semver versions, upgrades paired CLI with cache invalidation, checks GitHub updates, and serves verdict.get/verdict.open safely", async () => {
    type FO = ReturnType<typeof createFakeOrca>;
    type WD = Parameters<typeof createPluginWorker>[0];
    const okCli = (command: string, data: Record<string, unknown> = {}) => ({ ok: true as const, output: { schema_version: 1 as const, ok: true as const, command, protocol_version: 1 as const, data } });
    const ver = (v: string) => okCli("version", { version: v, protocolRange: ">=1 <2" });
    const verCli = (getVer: () => string) => (a: readonly string[]) =>
      a[0] === "version"
        ? ver(getVer())
        : a[0] === "config"
          ? okCli("config", { cliVersion: getVer(), protocolRange: ">=1 <2" })
          : okCli(a[0] ?? "ok");
    const envH = (n: string) => ({ kind: "environment" as const, hostId: `env:${n}`, label: n, envName: n });
    const bind = (f: FO, d: WD) => (createPluginWorker({ skipAutoInstallLocal: true, discoverCliHosts: () => ({ hosts: [] }), listEnvRepos: () => [], ...d })(f.api), f);
    const mkW = (d: WD, o: Parameters<typeof createFakeOrca>[0] = {}) => bind(createFakeOrca(o), d);
    type RpcResponseMap = {
      "snapshot.get": CockpitSnapshot;
      "snapshot.cached": SnapshotCachedResponse;
      "hosts.checkUpdate": HostCheckUpdateResponse;
      "hosts.installCli": { readonly ok: boolean; readonly message: string };
      "hosts.addSsh": { readonly ok: boolean; readonly message?: string };
      "hosts.removeSsh": { readonly ok: boolean; readonly message?: string };
      "verdict.get": VerdictGetResponse;
      "verdict.open": { readonly ok: boolean; readonly error?: string };
      "diagnostics.record": { readonly ok: boolean };
      "diagnostics.list": DiagnosticsListResponse;
      "diagnostics.clear": { readonly ok: boolean };
      "dispatch.pause": { readonly ok: boolean; readonly message?: string };
    };
    const call = <M extends keyof RpcResponseMap>(f: FO, m: M, p: unknown = {}) =>
      f.handlers.get(m)!(p) as Promise<RpcResponseMap[M]>;
    const snap = (f: FO, hostId = "local", x: Record<string, unknown> = {}) => call(f, "snapshot.get", { hostId, ...x });
    const inst = (f: FO, hostId: string, x: Record<string, unknown> = {}) => call(f, "hosts.installCli", { hostId, ...x });
    const vOpen = (f: FO, hostId: string, runId = "r") => call(f, "verdict.open", { hostId, runId });
    const envD = (n: string) => () => ({ hosts: [envH(n)] });
    const mkE = (n: string, d: WD, o: Parameters<typeof createFakeOrca>[0] = {}) => mkW({ discoverCliHosts: envD(n), ...d }, o);
    const rr = (fn: (a: readonly string[]) => ReturnType<NonNullable<NonNullable<WD>["runLocal"]>>) => async (_o: unknown, _h: string, a: readonly string[]) => fn(a);
    const pwr = () => Promise.withResolvers<void>(), verC9 = verCli(() => "0.1.0"), okM = { ok: true, message: "ok" };
    const failR = (e = "timeout") => ({ ok: false as const, output: null, stale: true as const, error: e });
    const hostsOf = (s: { readonly hosts: readonly { readonly hostId: string }[] }) => s.hosts.map((h) => h.hostId);
    const withEnv = async (k: string, fn: (dir: string) => Promise<void>) => {
      const d = mkdtempSync(join(tmpdir(), "owlgate-t-")), prev = process.env[k];
      process.env[k] = d;
      try { await fn(d); } finally { if (prev === undefined) delete process.env[k]; else process.env[k] = prev; rmSync(d, { recursive: true, force: true }); }
    };
    const seedRun = (l: SqliteLedger, runId: string, at: string, dec: string, branch = "main") => {
      const esc = dec === "ESCALATE_HUMAN";
      l.appendEvent({ run_id: runId, at, phase: "running", kind: "run_created", decision: "", reason: "qa", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: { repo: "demo", branch, base_sha: "a".repeat(40), head_sha: "b".repeat(40), gate: "release-qa", round: 1 } });
      l.appendEvent({ run_id: runId, at, phase: esc ? "escalated" : "completed", kind: "settled", decision: dec, reason: dec, evidence_ref: "", result: esc ? "SETTLED_ESCALATED" : dec === "REJECTED" ? "SETTLED_REJECTED" : "SETTLED_APPROVED", rollback_plan: "", payload: { decision: dec } });
    };
    const mkV = (id: string, dec: string, sum: string, x: Record<string, unknown> = {}) => ({ schema_version: 1, run_id: id, nonce: "11111111-1111-1111-1111-111111111111", gate: "release-qa", head_sha: "b".repeat(40), decision: dec, summary: sum, findings: [], safety_facts: [], ...x });

    expect([compareSemver("0.1.0-canary.8", "0.1.0-canary.9") < 0, compareSemver("0.1.0-canary.9", "0.1.0-canary.10") < 0, compareSemver("0.1.0-canary.9", "0.1.0") < 0, compareSemver("0.1.0", "0.1.0") === 0, isValidReleaseTag("v0.1.0-canary.9"), isValidReleaseTag("v0.1.0; rm -rf /")]).toEqual([true, true, true, true, true, false]);

    let rVer = "0.1.0-canary.6";
    const iTags: string[] = [];
    const fake = mkE("Gcp", {
      listEnvRepos: () => [{ path: "/srv/gcp-repo", name: "gcp-repo" }],
      fetchLatestTag: async () => ({ ok: true, tag: "v0.2.0" }),
      installPairedEnvCli: async (e, t) => (iTags.push(`${e}:${t ?? ""}`), (rVer = (t ?? "").replace(/^v/, "")), okM),
      runRemote: rr((a) => a[0] === "version" ? ver(rVer) : a[0] === "config" ? okCli("config", { cliVersion: rVer, protocolRange: ">=1 <2" }) : a[0] === "show"
        ? okCli("show", { run: { run_id: a[1], repo: "owlgate", branch: "main", gate: "release-qa", decision: "APPROVED", status: "completed", head_sha: "1234567890abcdef", updated_at: "2026-12-06T16:40:00Z" }, events: [{ seq: 1, at: "2026-12-06T16:40:00Z", kind: "verdict_recorded", decision: "APPROVED", reason: "ok", evidence_ref: "src/app.ts:42", rollback_plan: "git revert 12345678" }], ...(a.includes("--open") ? { exportedPath: "/srv/gcp-repo/.owlgate/review/r-remote.owlgate" } : {}) })
        : okCli(a[0] ?? "ok")),
    }, { workspaces: [{ id: "ws-local", hostId: "local", path: "/local-repo" }] });
    expect(await snap(fake, "env:Gcp")).toMatchObject({ cliVersion: "0.1.0-canary.6", cliUpdateAvailable: true });
    expect(await call(fake, "hosts.checkUpdate", { hostId: "env:Gcp" })).toMatchObject({ ok: true, latestVersion: PLUGIN_VERSION, updateAvailable: true });
    expect([(await inst(fake, "env:Gcp", { versionTag: "v1.0.0;id" })).ok, (await inst(fake, "env:Gcp", { versionTag: DEFAULT_RELEASE_TAG })).ok, iTags]).toEqual([false, true, [`Gcp:${DEFAULT_RELEASE_TAG}`]]);
    expect(fake.posted.at(-1)?.payload).toMatchObject({ cliVersion: PLUGIN_VERSION, cliUpdateAvailable: false });
    expect(await call(fake, "verdict.get", { hostId: "env:Gcp", runId: "r-remote" })).toMatchObject({ ok: true, detail: { runId: "r-remote", events: [{ evidenceRef: "src/app.ts:42" }] } });
    expect(await vOpen(fake, "env:Gcp", "r-remote")).toMatchObject({ ok: false, error: expect.stringContaining("未打开对应") });
    expect(fake.openedEditors).toHaveLength(0);

    const lf = mkW({ fetchLatestTag: async () => ({ ok: true, tag: "v0.9.0" }), runLocal: verC9 });
    const lc = await call(lf, "hosts.checkUpdate", { hostId: "local" });
    expect(lc).toMatchObject({ ok: true, updateAvailable: true });
    expect(lf.posted.at(-1)?.payload).toMatchObject({ cliUpdateAvailable: true, cliCanUpgrade: false });
    expect(await inst(lf, "local", { versionTag: `v${lc.latestVersion}` })).toMatchObject({ ok: false, message: expect.stringContaining("更新插件") });

    const repoShow = (repo: string, root: string) => (a: readonly string[]) =>
      a[0] === "config" ? okCli("config", { repoSlug: repo, repoRoot: root }) : okCli("show", { run: { repo }, ...(a.includes("--open") ? { exportedPath: `${root}/.owlgate/review/${a[1]}.owlgate` } : {}) });
    const spf = mkW({ runRemote: rr(repoShow("org/repo", "/repo")) }, { workspaces: [{ id: "ws-local", hostId: "local", path: "/repo" }, { id: "ws-ssh", hostId: "ssh:qa", path: "/repo" }] });
    expect([(await vOpen(spf, "ssh:qa", "run")).ok, spf.openedEditors]).toEqual([true, [{ workspaceId: "ws-ssh", path: "/repo/.owlgate/review/run.owlgate" }]]);

    const red = redactSecrets('ghp_1234567890abcdefghij1234567890 Bearer abcdefghijklmnopqrstuv\n{"Authorization":"Token jsonAuth99"}\nAuthorization: Negotiate negTok77\nX-API-Key: xhdrkey99\nCookie: a=1]2; sid="cksec77"; theme=light\nCookie: "q"; sid=ckQ99\nOWLGATE_FORGE_TOKEN=topsecret {"password":"json-pw-99","api_key":"k-secret-77"} https://alice:urlpw42@git.example.com/repo');
    for (const s of ["ghp_1234567890", "abcdefghijklmnopqrstuv", "jsonAuth99", "negTok77", "xhdrkey99", "cksec77", "ckQ99", "topsecret", "json-pw-99", "k-secret-77", "urlpw42"]) expect(red).not.toContain(s);
    expect([extractExecErrorDetail({ stdout: '{"ok":false,"error":{"message":"claude not logged in","code":"AUTH_REQUIRED"}}' }), extractExecErrorDetail({ stderr: "Error: token expired\nstack", message: "Command failed: orca" })]).toEqual(["claude not logged in (AUTH_REQUIRED)", "Error: token expired"]);

    let failHL = false;
    const pf = mkW({ discoverCliHosts: () => (failHL ? { hosts: [], error: "timeout" } : { hosts: [envH("Gcp")] }), listEnvRepos: () => [{ path: "/srv/app", name: "app" }], runRemote: rr(verC9) });
    expect((await snap(pf, "env:Gcp")).hostId).toBe("env:Gcp");
    const cg = await call(pf, "snapshot.cached", { hostId: "env:Gcp" });
    expect([cg.snapshot?.hostId, cg.snapshot?.fromCache, hostsOf(cg).includes("env:Gcp")]).toEqual(["env:Gcp", true, true]);
    failHL = true;
    const at = await snap(pf, "env:Gcp");
    expect([at.hostId, hostsOf(at).includes("env:Gcp")]).toEqual(["env:Gcp", true]);
    await call(pf, "diagnostics.record", { level: "error", event: "models.list", hostId: "env:Gcp", detail: "tok ghp_1234567890abcdefghij1234567890" });
    const dl = await call(pf, "diagnostics.list", { hostId: "env:Gcp" });
    expect([dl.reportText.includes("[REDACTED_GH_TOKEN]"), dl.reportText.includes("ghp_1234567890")]).toEqual([true, false]);
    await call(pf, "diagnostics.clear", {});
    expect((await call(pf, "diagnostics.list", { hostId: "env:Gcp" })).entries).toHaveLength(0);

    const rtf = mkE("A", { listEnvRepos: () => [{ path: "/repo", name: "repo" }], runRemote: rr(() => okCli("show", { exportedPath: "/repo/.owlgate/review/run-a.owlgate" })) }, { workspaces: [{ id: "ws-rt", hostId: "runtime:other", path: "/repo" }] });
    expect((await vOpen(rtf, "env:A", "run-a")).ok).toBe(false);

    const srf = mkW({ runLocal: verC9, runRemote: rr(verC9) });
    await call(srf, "hosts.addSsh", { target: "qa-host" });
    expect([(await call(srf, "hosts.removeSsh", { hostId: "direct-ssh:qa-host" })).ok, hostsOf(await snap(srf)).includes("direct-ssh:qa-host")]).toEqual([true, false]);

    const ssf = mkW({ installSshCli: async () => okM, runRemote: rr((a) => ({ ok: false, output: null, cliMissing: true, error: `${a[0]}: Node >= 24 required` })) });
    expect(await inst(ssf, "direct-ssh:old", { versionTag: "v0.1.0-canary.9" })).toMatchObject({ ok: false, message: expect.stringContaining("Node >= 24") });

    const lcf = mkE("build", { listEnvRepos: () => [{ path: "/repo", name: "repo" }], runRemote: rr(repoShow("org/repo", "/repo")) }, { workspaces: [{ id: "ws-ssh", hostId: "ssh:build", path: "/repo" }, { id: "ws-env", hostId: "env:build", path: "/repo" }] });
    expect([(await vOpen(lcf, "env:build", "run-b")).ok, lcf.openedEditors]).toEqual([true, [{ workspaceId: "ws-env", path: "/repo/.owlgate/review/run-b.owlgate" }]]);

    let pp = true;
    const upf = mkW({ discoverCliHosts: () => ({ hosts: pp ? [envH("OldBox")] : [] }), runLocal: verC9 });
    expect(hostsOf(await snap(upf))).toContain("env:OldBox");
    pp = false;
    expect(hostsOf(await snap(upf, "local", { repoPath: "/bust" }))).not.toContain("env:OldBox");

    let pr = true;
    const ptf = mkW({ installSshCli: async () => ((pr = false), okM), runRemote: rr((a) => (pr ? verC9(a) : failR())) });
    await call(ptf, "hosts.addSsh", { target: "tbox" });
    expect(await inst(ptf, "direct-ssh:tbox", { reinstall: true })).toMatchObject({ ok: false, message: expect.stringContaining("无法验证 CLI") });

    let cv = "0.1.0-canary.8", ic = 0;
    const ndf = mkE("QaUp", { installPairedEnvCli: async (_e, t) => ((ic += 1), (cv = (t ?? "").replace(/^v/, "")), okM), runRemote: rr(verCli(() => cv)) });
    const sbu = await snap(ndf, "env:QaUp");
    expect(sbu.cliUpdateAvailable).toBe(true);
    cv = PLUGIN_VERSION;
    expect([(await inst(ndf, "env:QaUp", { versionTag: `v${sbu.latestCliVersion}` })).ok, ic]).toEqual([true, 0]);
    expect([isSshCliMissingError({ code: 127, stderr: "" }), isSshCliMissingError({ code: 1, stderr: "sh: owlgate: command not found" }), isSshCliMissingError({ code: 255, stderr: "Connection timed out" })]).toEqual([true, true, false]);

    await withEnv("OWLGATE_STATE_DIR", async (d) => {
      const lp = join(d, "ledger.sqlite"), l = new SqliteLedger(lp);
      try {
        seedRun(l, "qa-f4", "2026-12-06T00:00:00Z", "REJECTED");
        seedRun(l, "qa-leg", "2026-12-06T00:00:00Z", "APPROVED");
        l.appendEvent({ run_id: "qa-leg", at: "2026-12-06T00:00:10Z", phase: "retrying_fallback", kind: "state_changed", decision: "", reason: "retry", evidence_ref: "", result: "retrying", rollback_plan: "", payload: { gate: "release-qa", attempt: 2 } });
      } finally { l.close(); }
      mkdirSync(join(d, "runs", "qa-f4"), { recursive: true });
      writeFileSync(join(d, "runs", "qa-f4", "verdict.json"), '{"summary":"junk"}', "utf8");
      writeFileSync(join(d, "runs", "qa-f4", "final-verdict.json"), JSON.stringify(mkV("qa-f4", "REJECTED", "Blocking", { findings: [{ id: "F1", severity: "P1", category: "upgrade", title: "Risk", file: "src/worker.ts", line: 42, proof_type: "file_line_trace", trace: ["a"] }] })), "utf8");
      expect((await runCli(["show", "qa-f4", "--json"], { cwd: d, ledgerPath: lp })).output.data?.["verdict"]).toMatchObject({ summary: "Blocking", findings: [{ id: "F1" }] });
      mkdirSync(join(d, "runs", "qa-leg", "attempt-2"), { recursive: true });
      writeFileSync(join(d, "runs", "qa-leg", "attempt-2", "verdict.json"), JSON.stringify(mkV("qa-leg", "APPROVED", "Attempt 2 won")), "utf8");
      expect((await runCli(["show", "qa-leg", "--json"], { cwd: d, ledgerPath: lp })).output.data?.["verdict"]).toMatchObject({ summary: "Attempt 2 won" });
    });

    let pto = true, pver = "0.1.0-canary.10";
    const tgf = mkW({ installSshCli: async (_h, t) => ((pver = (t ?? "").replace(/^v/, "")), okM), runRemote: rr((a) => (a[0] === "version" && pto ? ((pto = false), failR()) : verCli(() => pver)(a))) });
    expect([await inst(tgf, "direct-ssh:qa", { versionTag: "v0.1.0-canary.9" }), pver]).toEqual([expect.objectContaining({ ok: false, message: expect.stringContaining("保留现有安装") }), "0.1.0-canary.10"]);

    await withEnv("OWLGATE_CONFIG_DIR", async (d) => {
      const lp = join(d, "ledger.sqlite"), l = new SqliteLedger(lp);
      try {
        seedRun(l, "esc-old-1", "2026-12-01T00:00:00Z", "ESCALATE_HUMAN", "feat/blocked");
        seedRun(l, "esc-stale-1", "2026-12-01T00:00:00Z", "ESCALATE_HUMAN", "main");
        for (let i = 1; i <= 22; i += 1) seedRun(l, `done-${i}`, `2026-12-06T00:${String(i).padStart(2, "0")}:00Z`, "APPROVED", "main");
      } finally { l.close(); }
      const cfg = (await runCli(["config", "show", "--no-models=true", "--json"], { cwd: d, ledgerPath: lp })).output.data;
      const runs = (cfg?.["runs"] as Array<{ run_id: string }> | undefined) ?? [];
      expect(runs.some((x) => x.run_id === "esc-old-1")).toBe(true);
      expect(runs.some((x) => x.run_id === "esc-stale-1")).toBe(false);
      expect((cfg?.["ketchup"] as { pendingEscalations: number } | undefined)?.pendingEscalations).toBe(1);
    });

    let rv = "1.0.0";
    const rf = mkE("RaceBox", { runRemote: rr(verCli(() => rv)), installPairedEnvCli: async (_e, t) => { if (t === "v1.1.0") await new Promise((r) => setTimeout(r, 40)); rv = (t ?? "").replace(/^v/, ""); return okM; } });
    const ri = (versionTag: string) => inst(rf, "env:RaceBox", { versionTag });
    expect([(await Promise.all([ri("v1.1.0"), ri("v1.2.0")])).every((r) => r.ok), rv]).toEqual([true, "1.2.0"]);
    expect([(await Promise.all([ri("v1.3.0"), ri("v1.1.0")])).every((r) => r.ok), rv]).toEqual([true, "1.3.0"]);

    const r1 = (f: FO, hostId: string, detail: string) => call(f, "diagnostics.record", { hostId, level: "warn", event: "repo.doctor", detail }), dsf = mkW({});
    await r1(dsf, "env:HostA", "host-A-marker");
    await r1(dsf, "env:HostB", "host-B-marker");
    const hbd = await call(dsf, "diagnostics.list", { hostId: "env:HostB" });
    expect([hbd.reportText.includes("host-B-marker"), hbd.reportText.includes("host-A-marker")]).toEqual([true, false]);
    await call(dsf, "diagnostics.clear", { hostId: "env:HostB" });
    expect((await call(dsf, "diagnostics.list", { hostId: "env:HostA" })).reportText).toContain("host-A-marker");

    let offOn = true;
    const off = mkE("OffBox", { runRemote: rr((a) => (offOn ? verCli(() => "1.2.0")(a) : failR())), fetchLatestTag: async () => ({ ok: true, tag: "v1.2.0" }) });
    await snap(off, "env:OffBox");
    offOn = false;
    const oc = await call(off, "hosts.checkUpdate", { hostId: "env:OffBox" });
    expect([oc.ok, oc.currentVersion, oc.latestVersion, oc.updateAvailable, oc.message.includes("已是最新")]).toEqual([false, null, "1.2.0", false, false]);

    if (process.platform !== "win32") {
      await withEnv("OWLGATE_TMP_UNUSED", async (d) => {
        const lines = encodeFrame(JSON.stringify(okCli("show", { run: { run_id: "qa-big" }, events: [], verdict: { summary: "L", findings: [{ id: "F1", severity: "P1", title: "Big", repro: { cmd: "node big.mjs", files: [{ path: "big.mjs", content: "x".repeat(28_000) }] } }] } }).output)).split("\n");
        const ff = join(d, "f.json"), fo = join(d, "orca");
        writeFileSync(ff, JSON.stringify(lines), "utf8");
        writeFileSync(fo, `#!${process.execPath}\nconst fs=require("node:fs"),a=process.argv.slice(2),l=JSON.parse(fs.readFileSync(${JSON.stringify(ff)},"utf8")),J=x=>console.log(JSON.stringify({result:x}));if(a[0]=="worktree")J({worktrees:[{id:"w1",path:"/repo",repoName:"d",platform:"linux"}]});else if(a[1]=="create")J({terminal:{handle:"t1"}});else if(a[1]=="read"){const i=a.indexOf("--cursor"),c=i>=0?+a[i+1]:null,p=200;J({terminal:c===null?{tail:l.slice(-p),limited:true,oldestCursor:0,nextCursor:l.length,latestCursor:l.length}:{tail:l.slice(c,c+p),limited:c+p<l.length,oldestCursor:0,nextCursor:Math.min(l.length,c+p),latestCursor:l.length}});}else J({ok:true});\n`, { encoding: "utf8", mode: 0o755 });
        const pRes = await runCliOnPairedEnv("PagedHost", ["show", "qa-big"], undefined, { orcaBin: fo, timeoutMs: 10_000, pollIntervalMs: 50 });
        expect([pRes.ok, (pRes.output?.data?.["verdict"] as { findings?: Array<{ repro?: { cmd?: string } }> } | undefined)?.findings?.[0]?.repro?.cmd]).toEqual([true, "node big.mjs"]);
      });
    }

    const repf = mkE("ReproBox", { runRemote: rr(() => okCli("show", { run: { run_id: "qa-r1", repo: "demo", gate: "release-qa", decision: "REJECTED", status: "completed", head_sha: "a".repeat(40), updated_at: "2026-12-06T00:00:00Z" }, events: [], verdict: { summary: "r", findings: [{ id: "F1", severity: "P1", title: "R", file: "src/a.ts", line: 10, trace: [], repro: { cmd: "node r.mjs", files: [{ path: "r.mjs", content: "console.log(1)" }], expect: { exit: "nonzero" } } }], safety_facts: [{ fact: "ok", proof_level: 3, ref: "npm run verify" }], follow_ups: [{ title: "fu", category: "docs", details: "d", file: "README.md", line: 5 }] } })) });
    expect(await call(repf, "verdict.get", { hostId: "env:ReproBox", runId: "qa-r1" })).toMatchObject({ ok: true, detail: { findings: [{ reproCmd: "node r.mjs", reproExpect: "exit=nonzero", reproFiles: [{ path: "r.mjs", content: "console.log(1)" }] }], safetyFacts: [{ proofLevel: 3, ref: "npm run verify" }], followUps: [{ location: "README.md:5" }] } });

    let liveVerR = "0.2.1";
    const rTags: string[] = [], rFake = mkE("QaBox", { installPairedEnvCli: async (_e, t) => ((rTags.push(t ?? "")), okM), runRemote: rr(verCli(() => liveVerR)) });
    expect([(await inst(rFake, "env:QaBox", { reinstall: true })).ok, rTags]).toEqual([true, ["v0.2.1"]]);
    liveVerR = "";
    expect(await inst(rFake, "env:QaBox", { reinstall: true })).toMatchObject({ ok: false, message: expect.stringContaining("保留现有安装") });

    const ukf = createFakeOrca({ workspaces: [{ id: "ws-u", hostId: null, projectId: "p-r", path: "/repo" }] }), oc0 = ukf.api.host.call;
    ukf.api.host.call = async (m, p) => (m === "project.list" ? Promise.reject(new Error("down")) : oc0(m, p));
    bind(ukf, { runLocal: () => okCli("show", { exportedPath: "/repo/.owlgate/review/r.owlgate" }) });
    expect((await vOpen(ukf, "local")).ok).toBe(false);

    const me = await listModelsViaOrca(null, process.execPath);
    expect([Boolean(me.error), me.error?.includes("Command failed")]).toEqual([true, false]);
    const sp = `const o=e=>console.log(JSON.stringify({schema_version:1,ok:true,command:"version",protocol_version:1,data:{eof:e}})),t=setTimeout(()=>{o(false);process.exit(0);},400);process.stdin.on("end",()=>{clearTimeout(t);o(true);});process.stdin.resume();`;
    expect(await runLocalCliAsync(["-e", sp, "--"], process.execPath)).toMatchObject({ ok: true, output: { data: { eof: true } } });

    let tp = 0, op = 0;
    const mkResp = (body: unknown, link?: string) => ({ ok: true, status: 200, headers: new Headers(link ? { link } : {}), json: async () => body } as unknown as Response);
    expect(await fetchLatestReleaseTag((async () => (++tp === 1 ? mkResp([{ name: "owlgate/attest/1" }], '<https://api.github.com/repos/matrix7095/owlgate/tags?page=2>; rel="next"') : mkResp([{ name: "v1.2.3" }]))) as typeof fetch)).toEqual({ ok: true, tag: "v1.2.3" });
    expect((await fetchLatestReleaseTag((async () => mkResp([{ name: `v1.0.${++op}` }], op < 11 ? `<https://api.github.com/repos/matrix7095/owlgate/tags?page=${op + 1}>; rel="next"` : undefined)) as typeof fetch)).ok).toBe(false);

    let ordP = false, fc = true;
    const cs = pwr(), ch = pwr(), of = mkW({ runLocal: async ([c]) => { if (c === "pause") ordP = true; if (c === "config" && fc) { fc = false; cs.resolve(); await ch.promise; } return c === "version" ? ver("0.1.0") : okCli(c ?? "ok", { cliVersion: "0.1.0", protocolRange: ">=1 <2", paused: ordP }); } });
    const op0 = snap(of);
    await cs.promise;
    const pp0 = call(of, "dispatch.pause", { hostId: "local", action: "pause" });
    await new Promise((r) => setImmediate(r));
    ch.resolve();
    await Promise.all([op0, pp0]);
    expect((await snap(of)).paused).toBe(true);

    let bf = false;
    const df = mkE("DropBox", { runRemote: rr((a) => (a[0] === "version" ? verC9(a) : bf ? failR("lost") : okCli(a[0] ?? "ok", { cliVersion: "0.1.0", protocolRange: ">=1 <2", paused: true, presenceMode: "resting" }))) });
    await snap(df, "env:DropBox");
    bf = true;
    expect(await snap(df, "env:DropBox", { repoPath: "/bust" })).toMatchObject({ paused: true, hosts: expect.arrayContaining([expect.objectContaining({ hostId: "env:DropBox", stale: true })]) });

    let m11: "on" | "hold" | "off" = "on", hdc = 0;
    const s11 = pwr(), r11 = pwr(), f11 = mkW({ discoverCliHosts: () => ((hdc += 1), { hosts: [] }), runLocal: async ([c]) => (c === "version" ? ver("0.1.0-canary.9") : c === "pause" ? okCli("pause") : m11 === "hold" && c === "config" ? (s11.resolve(), await r11.promise, okCli("config", { cliVersion: "0.1.0-canary.9", protocolRange: ">=1 <2", paused: true })) : m11 === "off" ? failR("off") : okCli(c ?? "ok", { cliVersion: "0.1.0-canary.9", protocolRange: ">=1 <2", paused: false })) }, { workspaces: [{ id: "w11", path: "/repo", hostId: "local" }] });
    await snap(f11);
    m11 = "hold";
    const pa11 = call(f11, "dispatch.pause", { hostId: "local", action: "pause" });
    await s11.promise;
    m11 = "off";
    expect((await snap(f11, "local", { repoPath: "/repo", force: true })).hosts[0]?.stale).toBe(true);
    r11.resolve();
    await pa11;
    expect(f11.posted.some((p) => !(p.payload as { hosts: Array<{ stale: boolean }> }).hosts[0]?.stale)).toBe(false);
    const bfH = hdc;
    await snap(f11, "local", { force: true });
    expect(hdc).toBeGreaterThan(bfH);

    expect(await snap(mkW({ runLocal: (a) => (a[0] === "version" ? verC9(a) : a[0] === "status" ? okCli("status", { paused: true, runs: [] }) : failR("cfg")) }))).toMatchObject({ configLoaded: false, paused: true });

    let v12 = "0.1.0-canary.8", first13 = true;
    const ev12: Record<string, () => Promise<void>> = {}, s13 = pwr(), r13 = pwr(), f12 = createFakeOrca({});
    (f12.api as unknown as { events: { on: (k: string, fn: () => Promise<void>) => void } }).events = { on: (k, fn) => { ev12[k] = fn; } };
    bind(f12, { discoverCliHosts: envD("RaceRepo"), listEnvRepos: async () => (first13 ? ((first13 = false), s13.resolve(), await r13.promise) : undefined, [{ path: "/A", name: "A" }, { path: "/B", name: "B" }]), runRemote: rr(verCli(() => v12)) });
    const slowA = snap(f12, "env:RaceRepo", { repoPath: "/A", force: true });
    await s13.promise;
    expect((await snap(f12, "env:RaceRepo", { repoPath: "/B", force: true })).selectedRepo).toBe("/B");
    r13.resolve();
    await slowA;
    await ev12["workspace.changed"]?.();
    expect((f12.posted.at(-1)?.payload as { selectedRepo: string } | undefined)?.selectedRepo).toBe("/B");
    v12 = "0.1.0-canary.9";
    expect((await snap(f12, "env:RaceRepo", { force: true })).cliVersion).toBe("0.1.0-canary.9");

    let p14 = false;
    const s14 = pwr(), r14 = pwr(), f14 = createFakeOrca({}), hc14 = f14.api.host.call;
    f14.api.host.call = async (m, a) => (p14 && m === "workspace.list" ? (s14.resolve(), await r14.promise, hc14(m, a)) : hc14(m, a));
    bind(f14, { runLocal: ([c]) => (c === "pause" && (p14 = true), c === "version" ? ver("1.0.0") : okCli(c ?? "ok", { cliVersion: "1.0.0", protocolRange: ">=1 <2", paused: p14 })) });
    await snap(f14);
    const act14 = call(f14, "dispatch.pause", { hostId: "local", action: "pause" });
    await s14.promise;
    const poll14 = snap(f14);
    r14.resolve();
    await Promise.all([act14, poll14]);
    await vi.waitFor(() => expect(f14.posted.length).toBeGreaterThan(0));
    expect([(f14.posted.at(-1)?.payload as { paused?: boolean } | undefined)?.paused, (await snap(f14)).paused]).toEqual([true, true]);

    let coldOff = false;
    const f14Off = createFakeOrca({}), coldDeps: WD = { discoverCliHosts: envD("Cold"), runRemote: rr((a) => (coldOff ? failR("offline") : a[0] === "version" ? verC9(a) : okCli("config", { cliVersion: "0.1.0", protocolRange: ">=1 <2", runs: [{ run_id: "r-old", repo: "d", gate: "release-qa", decision: "APPROVED", status: "completed", updated_at: "2026-12-05T00:00:00Z" }] }))) };
    bind(f14Off, coldDeps);
    expect((await snap(f14Off, "env:Cold")).recentRuns).toHaveLength(1);
    coldOff = true;
    bind(f14Off, coldDeps);
    expect([(await snap(f14Off, "env:Cold", { force: true })).recentRuns.length, (await call(f14Off, "snapshot.cached", { hostId: "env:Cold" })).snapshot?.recentRuns.length]).toEqual([1, 1]);

    let firstV = true;
    const vs15 = pwr(), vr15 = pwr(), fv15 = mkW({ runLocal: async ([c]) => (c === "config" ? (firstV ? ((firstV = false), vs15.resolve(), await vr15.promise, okCli("config", { cliVersion: "1.0.0", protocolRange: ">=1 <2" })) : okCli("config", { cliVersion: "1.0.1", protocolRange: ">=1 <2" })) : okCli(c ?? "ok")) });
    const oldV = snap(fv15);
    await vs15.promise;
    expect((await snap(fv15, "local", { force: true })).cliVersion).toBe("1.0.1");
    vr15.resolve();
    await oldV;
    expect((await snap(fv15, "local", { repoPath: "/other" })).cliVersion).toBe("1.0.1");

    const openCalls16: string[][] = [], rootArg = (a: readonly string[]) => a[a.indexOf("--repo-root") + 1] ?? "";
    const nestF = mkW({ runLocal: (a) => (a[0] === "show" && a.includes("--open") && openCalls16.push([...a]), a[0] === "config" ? okCli("config", rootArg(a) === "/repos/app" ? { repoSlug: "org/app", repoRoot: "/repos/app" } : { repoSlug: "org/other", repoRoot: rootArg(a) }) : okCli("show", { run: { repo: a[1] === "r-b" ? "org/repo-b" : "org/app" }, ...(a.includes("--open") ? { exportedPath: "/repos/app/.owlgate/review/r.owlgate" } : {}) })) }, { workspaces: [{ id: "parent", hostId: "local", path: "/repos" }, { id: "child", hostId: "local", path: "/repos/app" }] });
    expect([(await vOpen(nestF, "local", "r-b")).ok, openCalls16.length]).toEqual([false, 0]);
    expect([(await vOpen(nestF, "local", "r")).ok, nestF.openedEditors]).toEqual([true, [{ workspaceId: "child", path: "/repos/app/.owlgate/review/r.owlgate" }]]);

    const localCalls16: string[] = [], f16 = createFakeOrca({});
    f16.api.host.call = async () => Promise.reject(new Error("down"));
    bind(f16, { runLocal: (a) => (localCalls16.push(a[0] ?? ""), verC9(a)), runRemote: rr(() => failR("offline")) });
    expect([(await snap(f16, "runtime:saved")).hostId, localCalls16.length]).toEqual(["runtime:saved", 0]);

    const dupCalls: string[][] = [], dupF = mkW({ runLocal: (a) => (a[0] === "show" && a.includes("--open") && dupCalls.push([...a]), a[0] === "config" ? okCli("config", { repoSlug: "team/app", repoRoot: rootArg(a) }) : okCli("show", { run: { repo: "team/app" } })) }, { workspaces: [{ id: "gh", hostId: "local", path: "/gh/app" }, { id: "gl", hostId: "local", path: "/gl/app" }] });
    expect([(await vOpen(dupF, "local", "r-dup")).ok, dupCalls.length]).toEqual([false, 0]);

    let failCustom = false;
    const f17 = createFakeOrca({}), origGet17 = f17.api.storage.get;
    f17.api.storage.get = async (k) => (k === "customSshHosts" && failCustom ? Promise.reject(new Error("io")) : origGet17(k));
    bind(f17, { discoverCliHosts: () => ({ hosts: [], error: "Authorization: Bearer discSecret99" }), runLocal: verC9, runRemote: rr(verC9) });
    const s17 = await snap(f17);
    expect([s17.discoverySummary?.includes("discSecret99"), JSON.stringify(await origGet17("snapshot:local")).includes("discSecret99")]).toEqual([false, false]);
    await call(f17, "hosts.addSsh", { target: "build" });
    failCustom = true;
    const s17b = await snap(f17, "direct-ssh:build", { force: true });
    expect([s17b.hostId, hostsOf(s17b).includes("direct-ssh:build")]).toEqual(["direct-ssh:build", true]);
  });

  it("defaults panel host to the open project's machine and follows workspace switches without overriding manual choices", async () => {
    const cliHosts = parseOrcaHostListJson(
      JSON.stringify({
        ok: true,
        result: {
          hosts: [
            { kind: "local", name: "this machine", id: "local", machineName: "MacBook" },
            { kind: "environment", name: "Gcp", id: "env-gcp-id", selector: "--environment Gcp" },
            { kind: "environment", name: "WinNas", id: "env-winnas-id", selector: "--environment WinNas" },
            { kind: "environment", name: "Mini", id: "env-mini-id", selector: "--environment Mini" },
          ],
        },
      }),
    );
    expect(cliHosts.find((h) => h.hostId === "env:Gcp")?.envId).toBe("env-gcp-id");
    const pairedEnvs = parsePairedEnvironments([
      { id: "env-gcp-id", name: "Gcp", runtimeId: "rt-gcp-52a8" },
      { id: "env-mini-id", name: "Mini", runtimeId: "rt-mini-9911" },
    ]);

    let activeContext: OrcaWorkspaceContext | null = {
      workspaceId: "ws-soapfish",
      branch: "matrix7095/feat-default-project-machine",
      displayName: "soapfish",
      terminals: [{ id: "t-1", title: "antigravity" }],
    };
    const workerEvents: Record<string, (payload?: unknown) => Promise<void>> = {};
    const fake = createFakeOrca({
      workspaces: [
        { id: "ws-local", hostId: "local", path: "/Users/me/local-repo", branch: "main", name: "local-repo" },
        { id: "ws-soapfish", projectId: "proj-owlgate-gcp", hostId: null, path: "/home/Administrator/orca/workspaces/owlgate/soapfish", branch: "matrix7095/feat-default-project-machine", name: "soapfish" },
        { id: "ws-winnas", hostId: "runtime:env-winnas-id", path: "C:\\work\\fix-paired", branch: "fix/paired", name: "fix-paired" },
        { id: "ws-mini", hostId: "runtime:rt-mini-9911", path: "/Users/mini/gaea-fund", branch: "review/gtool", name: "gtool" },
        { id: "ws-ssh", hostId: "ssh:dev-box", path: "/srv/ssh-repo", branch: "feat/ssh", name: "ssh-repo" },
        { id: "ws-dup-a", hostId: "local", path: "/a/shared", branch: "shared-branch", name: "shared" },
        { id: "ws-dup-b", hostId: "runtime:rt-gcp-52a8", path: "/b/shared", branch: "shared-branch", name: "shared" },
      ],
      projects: [
        { id: "proj-owlgate-gcp", name: "owlgate", hostId: "runtime:rt-gcp-52a8", path: "/home/Administrator/orca/workspaces/owlgate" },
      ],
      activeContext: () => activeContext,
    });
    (fake.api as unknown as { events: { on: (ev: string, fn: (p?: unknown) => Promise<void>) => void } }).events = {
      on: (ev, fn) => { workerEvents[ev] = fn; },
    };

    const okCli = (command: string, data: Record<string, unknown> = {}) => ({
      ok: true as const,
      output: { schema_version: 1 as const, ok: true, command, protocol_version: 1 as const, data },
    });
    const activate = createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: cliHosts }),
      listPairedEnvironments: () => pairedEnvs,
      listEnvRepos: () => [{ path: "/home/Administrator/orca/workspaces/owlgate/soapfish", name: "soapfish" }],
      runLocal: (a) => okCli(a[0] ?? "config", { cliVersion: PLUGIN_VERSION, version: PLUGIN_VERSION, protocolRange: ">=1 <2", runs: [] }),
      runRemote: async (_o, _h, a) => okCli(a[0] ?? "config", { cliVersion: PLUGIN_VERSION, version: PLUGIN_VERSION, protocolRange: ">=1 <2", runs: [] }),
    });
    activate(fake.api);

    // 1. workspace.host resolves runtime:<runtimeId> via project.list + pairedEnvs -> env:Gcp
    const wsHostGcp = (await fake.handlers.get("workspace.host")!({})) as WorkspaceHostResponse;
    expect(wsHostGcp).toEqual({ hostId: "env:Gcp", workspaceId: "ws-soapfish", hostLabel: "Gcp" });

    // snapshot.get deduplicates mapped runtime: hosts so dropdown doesn't list both "Gcp" and "remote:rt-gcp-52"
    const snapGcp = (await fake.handlers.get("snapshot.get")!({ hostId: "env:Gcp" })) as CockpitSnapshot;
    expect(snapGcp.hosts.some((h) => h.hostId === "env:Gcp")).toBe(true);
    expect(snapGcp.hosts.some((h) => h.hostId === "runtime:rt-gcp-52a8")).toBe(false);
    expect(snapGcp.hosts.some((h) => h.hostId === "runtime:env-winnas-id")).toBe(false);

    // 2. runtime:<envId> resolves via cliHosts envId -> env:WinNas
    expect(await fake.handlers.get("workspace.host")!({ workspaceId: "ws-winnas" })).toEqual({
      hostId: "env:WinNas",
      workspaceId: "ws-winnas",
      hostLabel: "WinNas",
    });

    // 3. local and ssh hosts resolve directly
    expect(await fake.handlers.get("workspace.host")!({ workspaceId: "ws-local" })).toEqual({
      hostId: "local",
      workspaceId: "ws-local",
      hostLabel: "本地",
    });
    expect(await fake.handlers.get("workspace.host")!({ workspaceId: "ws-ssh" })).toEqual({
      hostId: "ssh:dev-box",
      workspaceId: "ws-ssh",
      hostLabel: "dev-box",
    });

    // 4. Branch fallback works when unambiguous, and returns null when ambiguous across two hosts
    expect(await fake.handlers.get("workspace.host")!({ branch: "refs/heads/review/gtool", displayName: "gtool" })).toEqual({
      hostId: "env:Mini",
      workspaceId: "ctx:gtool|review/gtool",
      hostLabel: "Mini",
    });
    expect(await fake.handlers.get("workspace.host")!({ branch: "shared-branch", displayName: "shared" })).toEqual({
      hostId: null,
      workspaceId: "ctx:shared|shared-branch",
    });

    // 5. Null focused context degrades cleanly to hostId: null
    activeContext = null;
    expect(await fake.handlers.get("workspace.host")!({})).toEqual({ hostId: null, workspaceId: null });

    // 6. workspace.changed posts workspace.host.changed on real workspace switches, ignores same-workspace terminal noise
    const hostChangeEvents = () => fake.posted.filter((p) => p.event === "workspace.host.changed").map((p) => p.payload as WorkspaceHostChangedEvent);
    await workerEvents["workspace.changed"]?.({ context: { workspaceId: "ws-soapfish", branch: "matrix7095/feat-default-project-machine", displayName: "soapfish", terminals: [{ id: "t-1" }, { id: "t-2" }] } });
    // ws-soapfish was already seeded by initial workspace.host call, so terminal change in same workspace must not emit host switch
    expect(hostChangeEvents()).toHaveLength(0);

    // Switching to ws-winnas immediately posts workspace.host.changed -> env:WinNas (not gated by 20s refresh throttle)
    await workerEvents["workspace.changed"]?.({ context: { workspaceId: "ws-winnas", branch: "fix/paired", displayName: "fix-paired", terminals: [] } });
    expect(hostChangeEvents().at(-1)).toEqual({ hostId: "env:WinNas", workspaceId: "ws-winnas", hostLabel: "WinNas" });

    // Switching immediately to ws-mini also posts without waiting 20s
    await workerEvents["workspace.changed"]?.({ context: { workspaceId: "ws-mini", branch: "review/gtool", displayName: "gtool", terminals: [] } });
    expect(hostChangeEvents().at(-1)).toEqual({ hostId: "env:Mini", workspaceId: "ws-mini", hostLabel: "Mini" });
    const countAfterMini = hostChangeEvents().length;

    // Terminal open/close in ws-mini does not emit workspace.host.changed
    await workerEvents["workspace.changed"]?.({ context: { workspaceId: "ws-mini", branch: "review/gtool", displayName: "gtool", terminals: [{ id: "t-new" }] } });
    expect(hostChangeEvents()).toHaveLength(countAfterMini);

    // 7. Panel startup uses workspace.host instead of stale persisted host, follows workspace.host.changed, and preserves manual overrides
    interface FakeNode { type: unknown; props: Record<string, unknown>; children: unknown[] }
    const stubEl = (type: string) => (props: Record<string, unknown>) => ({ type, props, children: [] });
    const panelListeners = new Map<string, (payload: unknown) => void>();
    const requestedSnapshots: string[] = [];
    const requestedSnapshotPayloads: Array<{ hostId?: string; repoPath?: string | null }> = [];
    const requestedModels: string[] = [];
    let panelWorkspaceHostRes: Promise<WorkspaceHostResponse> = Promise.resolve({ hostId: "env:Gcp", workspaceId: "ws-soapfish", hostLabel: "Gcp" });
    const makePanelSnap = (hostId: string): CockpitSnapshot => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", reachable: true, stale: false, lastSuccessIso: null, errorMessage: null },
        { hostId: "env:Gcp", label: "Gcp", reachable: true, stale: false, lastSuccessIso: null, errorMessage: null },
        { hostId: "env:WinNas", label: "WinNas", reachable: true, stale: false, lastSuccessIso: null, errorMessage: null },
        { hostId: "env:Mini", label: "Mini", reachable: true, stale: false, lastSuccessIso: null, errorMessage: null },
      ],
      repos: [],
      selectedRepo: null,
      repoInitialized: false,
      configLoaded: true,
      protocolCompatible: true,
      protocolNotice: null,
      defenseTier: "detect",
      defenseDetail: { prePushHookInstalled: false, keyExists: false, keyModeOk: false, forgeType: "auto", forgeTokenPresent: false },
      afkPrerequisites: { unlocked: false, missing: [] },
      presenceMode: "online",
      presenceExpiresAt: null,
      paused: false,
      overnightWindow: { enabled: true, start: "23:00", end: "09:00", timezone: "UTC", progressPct: 0 },
      roleChains: { reviewer: { crossFamily: true, chain: [] }, oracle: { crossFamily: true, chain: [] } },
      availableModels: [],
      firstRoundPassRate7d: 1,
      unauditedMergedCount: 0,
      ketchupBanner: { mergedPrs: 0, delegatedDecisions: 0, pendingEscalations: 0 },
      pendingEscalations: [],
      activeRuns: [],
      recentRuns: [],
      cliVersion: PLUGIN_VERSION,
      pluginVersion: PLUGIN_VERSION,
      refreshedAt: "2026-12-07T00:00:00.000Z",
    });

    const loadPanelHarness = (persistedHost: string) => {
      panelListeners.clear();
      const fakeUi = {
        atom: <T,>(a: unknown, b?: unknown) => ({ value: (a === "host" ? persistedHost : b !== undefined ? b : a) as T }),
        read: <T,>(a: { value: T }) => a.value,
        set: <T,>(a: { value: T }, v: T) => { a.value = v; },
        update: <T,>(a: { value: T }, fn: (p: T) => T) => { a.value = fn(a.value); },
        plugin: {
          request: (method: string, payload?: unknown) => {
            const h = (payload as { hostId?: string } | undefined)?.hostId ?? "";
            if (method === "workspace.host") return panelWorkspaceHostRes;
            if (method === "snapshot.get") {
              requestedSnapshots.push(h);
              requestedSnapshotPayloads.push((payload ?? {}) as { hostId?: string; repoPath?: string | null });
              return Promise.resolve(makePanelSnap(h));
            }
            if (method === "models.list") { requestedModels.push(h); return Promise.resolve({ ok: true, models: [], source: "orca" }); }
            if (method === "snapshot.cached") return Promise.resolve({ snapshot: null, hosts: [], models: [] });
            return Promise.resolve({ ok: true, entries: [], reportText: "" });
          },
          on: (ev: string, cb: (payload: unknown) => void) => { panelListeners.set(ev, cb); return { dispose: () => panelListeners.delete(ev) }; },
        },
        files: { saveAs: async () => ({ status: "cancelled" as const }) },
        Badge: stubEl("Badge"), Box: stubEl("Box"), Button: stubEl("Button"), Callout: stubEl("Callout"),
        Card: stubEl("Card"), Code: stubEl("Code"), CodeView: stubEl("CodeView"), Collapsible: stubEl("Collapsible"),
        EmptyState: stubEl("EmptyState"), Grid: stubEl("Grid"), Heading: stubEl("Heading"), IconButton: stubEl("IconButton"),
        Image: stubEl("Image"), Input: stubEl("Input"), KeyValue: stubEl("KeyValue"), List: stubEl("List"),
        ListItem: stubEl("ListItem"), Row: stubEl("Row"), Select: stubEl("Select"), Separator: stubEl("Separator"),
        Slider: stubEl("Slider"), Spinner: stubEl("Spinner"), Stack: stubEl("Stack"), Switch: stubEl("Switch"),
        Tab: stubEl("Tab"), Tabs: stubEl("Tabs"), Text: stubEl("Text"),
      };
      const transformed = transformSync(readFileSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), "utf8"), {
        loader: "tsx", format: "cjs", jsx: "transform", jsxFactory: "h",
      });
      const exp: Record<string, unknown> = {}, mod = { exports: exp };
      (new Function("require", "module", "exports", "h", transformed.code) as (...a: unknown[]) => void)(
        (spec: string) => { if (spec === "orca") return fakeUi; throw new Error(`Unexpected import: ${spec}`); },
        mod, exp, (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
      );
      const Panel = mod.exports["default"] as () => FakeNode;
      const setup = mod.exports["setup"] as (ctx: { visible: { value: boolean }; subscriptions: Array<{ dispose(): void }> }) => void;
      const findSelect = (node: unknown): FakeNode | undefined => {
        if (!node || typeof node !== "object") return undefined;
        if (Array.isArray(node)) { for (const x of node) { const hit = findSelect(x); if (hit) return hit; } return undefined; }
        const n = node as FakeNode;
        if (n.type === fakeUi.Select && n.props["label"] === "主机") return n;
        return findSelect(n.props["children"]) ?? findSelect(n.children);
      };
      return { Panel, setup, hostSelect: () => findSelect(Panel())! };
    };

    const flush = () => new Promise<void>((r) => setImmediate(r));
    const p1 = loadPanelHarness("env:WinNas");
    const subs1: Array<{ dispose(): void }> = [];
    p1.setup({ visible: { value: true }, subscriptions: subs1 });
    await flush();
    await flush();

    // Persisted host was WinNas, open project is on Gcp -> panel selects Gcp and never queries WinNas
    expect(p1.hostSelect().props["value"]).toBe("env:Gcp");
    expect(requestedSnapshots).toEqual(["env:Gcp"]);
    expect(requestedModels).toEqual(["env:Gcp"]);

    // Live workspace switch to Mini -> panel switches to Mini
    panelListeners.get("workspace.host.changed")?.({ hostId: "env:Mini", workspaceId: "ws-mini", hostLabel: "Mini" });
    await flush();
    expect(p1.hostSelect().props["value"]).toBe("env:Mini");

    // Manual override to WinNas while still in ws-mini
    (p1.hostSelect().props["onChange"] as (v: string) => void)("env:WinNas");
    await flush();
    expect(p1.hostSelect().props["value"]).toBe("env:WinNas");

    // Replayed workspace.host.changed for the same ws-mini (e.g. worker restart) must NOT undo manual override
    panelListeners.get("workspace.host.changed")?.({ hostId: "env:Mini", workspaceId: "ws-mini", hostLabel: "Mini" });
    await flush();
    expect(p1.hostSelect().props["value"]).toBe("env:WinNas");

    // Switching to a genuinely different workspace (ws-local) switches host again
    panelListeners.get("workspace.host.changed")?.({ hostId: "local", workspaceId: "ws-local", hostLabel: "本地" });
    await flush();
    expect(p1.hostSelect().props["value"]).toBe("local");
    for (const s of subs1) s.dispose();

    // Manual selection while startup workspace.host is still in flight wins over BOTH delayed initial event and startup reply (F4)
    const slowStartup = Promise.withResolvers<WorkspaceHostResponse>();
    panelWorkspaceHostRes = slowStartup.promise;
    const p2 = loadPanelHarness("local");
    const subs2: Array<{ dispose(): void }> = [];
    p2.setup({ visible: { value: true }, subscriptions: subs2 });
    (p2.hostSelect().props["onChange"] as (v: string) => void)("env:WinNas");
    panelListeners.get("workspace.host.changed")?.({ hostId: "env:Gcp", workspaceId: "ws-soapfish", hostLabel: "Gcp" });
    slowStartup.resolve({ hostId: "env:Gcp", workspaceId: "ws-soapfish", hostLabel: "Gcp" });
    await flush();
    await flush();
    expect(p2.hostSelect().props["value"]).toBe("env:WinNas");
    // A subsequent switch to a genuinely different workspace still switches
    panelListeners.get("workspace.host.changed")?.({ hostId: "env:Mini", workspaceId: "ws-mini", hostLabel: "Mini" });
    await flush();
    expect(p2.hostSelect().props["value"]).toBe("env:Mini");
    for (const s of subs2) s.dispose();

    // Regression coverage for F1, F2, F3, F4 (null-focus race), and F5 (reused paired name / missing CLI host)
    const regWorkspaces: OrcaWorkspaceInfo[] = [
      { id: "repo::/work", hostId: "local", path: "/work", branch: "main", name: "local-work" },
      { id: "ws-paired-box", hostId: "runtime:rt-box", path: "/repo", branch: "feat/box", name: "box-repo" },
      { id: "ws-old-reused", hostId: "runtime:rt-old", path: "/old", branch: "feat/old", name: "old-repo" },
      { id: "ws-unlisted-cli", hostId: "runtime:rt-nocli", path: "/nocli", branch: "feat/nocli", name: "nocli" },
    ];
    const regEvents: Record<string, (p?: unknown) => Promise<void>> = {};
    const regFake = createFakeOrca({
      workspaces: regWorkspaces,
      projects: [{ id: "p-box", name: "box", hostId: "runtime:box", path: "/remote" }],
      activeContext: { workspaceId: "ws-delayed", branch: "feat/delayed", displayName: "delayed", terminals: [] },
    });
    (regFake.api as unknown as { events: { on: (ev: string, fn: (p?: unknown) => Promise<void>) => void } }).events = {
      on: (ev, fn) => { regEvents[ev] = fn; },
    };
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({
        hosts: [
          { kind: "environment", hostId: "env:Box", envName: "Box", envId: "pair-box", label: "Box" },
          { kind: "environment", hostId: "env:Build", envName: "Build", envId: "pair-new", label: "Build" },
        ],
      }),
      listPairedEnvironments: () => [
        { id: "pair-box", name: "Box", runtimeId: "rt-box" },
        { id: "pair-old", name: "Build", runtimeId: "rt-old" },
        { id: "pair-nocli", name: "NoCli", runtimeId: "rt-nocli" },
      ],
      runLocal: (a) => okCli(a[0] ?? "config", { cliVersion: PLUGIN_VERSION, version: PLUGIN_VERSION, protocolRange: ">=1 <2", runs: [] }),
      runRemote: async (_o, _h, a) => okCli(a[0] ?? "config", {
        run: { repo: "org/repo" },
        repoSlug: "org/repo",
        repoRoot: "/repo",
        exportedPath: "/repo/.owlgate/r.owlgate",
        cliVersion: PLUGIN_VERSION,
        version: PLUGIN_VERSION,
        protocolRange: ">=1 <2",
      }),
    })(regFake.api);

    // F1: explicit runtime prefix beats unqualified suffix match on local
    expect((await regFake.handlers.get("workspace.host")!({ workspaceId: "runtime:box::repo::/work" }) as WorkspaceHostResponse).hostId).toBe("runtime:box");
    // F1: unlisted workspace with different displayName must not match local repo on same branch
    expect((await regFake.handlers.get("workspace.host")!({ workspaceId: "unlisted-id", branch: "main", displayName: "remote-other" }) as WorkspaceHostResponse).hostId).toBeNull();
    // F2: paired host resolved from runtime:<runtimeId> can open its own verdict in editor
    expect((await regFake.handlers.get("workspace.host")!({ workspaceId: "ws-paired-box" }) as WorkspaceHostResponse).hostId).toBe("env:Box");
    expect((await regFake.handlers.get("verdict.open")!({ hostId: "env:Box", runId: "r" }) as { ok: boolean }).ok).toBe(true);
    // F2 inverse: when CLI host list omits paired alias, workspace.host keeps raw runtime:<id> (consistent with snapshot hostOrder)
    expect((await regFake.handlers.get("workspace.host")!({ workspaceId: "ws-unlisted-cli" }) as WorkspaceHostResponse).hostId).toBe("runtime:rt-nocli");
    // F5 (round 1): reused paired name with different pairing ID must not route old runtime to new env:Build
    expect((await regFake.handlers.get("workspace.host")!({ workspaceId: "ws-old-reused" }) as WorkspaceHostResponse).hostId).toBe("runtime:rt-old");
    // F3 (round 1): failed first lookup (hostId: null) must not suppress later recovery on same workspace
    expect((await regFake.handlers.get("workspace.host")!({}) as WorkspaceHostResponse).hostId).toBeNull();
    regWorkspaces.push({ id: "ws-delayed", hostId: "ssh:recovered", path: "/delayed", branch: "feat/delayed", name: "delayed" });
    await regEvents["workspace.changed"]?.({ context: { workspaceId: "ws-delayed", branch: "feat/delayed", displayName: "delayed", terminals: [] } });
    expect(regFake.posted.filter((p) => p.event === "workspace.host.changed").map((p) => (p.payload as WorkspaceHostChangedEvent).hostId)).toContain("ssh:recovered");

    // Round 2 regression coverage: F1 (A->slow B->A race), F4 (saved runtime:p snapshot), F5 (truncated list), F6 (exact row null host with prefix), F7 (stale CLI host row), F9 (ssh label no-rewrite), F10 (background refresh)
    let holdCli: Promise<void> | null = null;
    let bgReads = 0;
    const r2Events: Record<string, (p?: unknown) => Promise<void>> = {};
    const r2Workspaces: OrcaWorkspaceInfo[] = [
      { id: "A", hostId: "local", path: "/a", branch: "main", name: "api" },
      { id: "B", hostId: "ssh:build", path: "/b", branch: "feat/b", name: "b" },
      { id: "runtime:pair-box::w", hostId: null, projectId: "missing-proj", path: "/w" },
      { id: "ws-stale-cli", hostId: "runtime:pair-stale", path: "/stale" },
      { id: "ws-saved-rt", hostId: "runtime:pair-box", path: "/box" },
    ];
    let r2Truncated = false;
    const r2Fake = createFakeOrca({ workspaces: r2Workspaces, activeContext: { workspaceId: "A", branch: "main", displayName: "api", terminals: [] } });
    const origR2Call = r2Fake.api.host.call;
    r2Fake.api.host.call = async (m, p) => (m === "workspace.list" ? { workspaces: r2Workspaces, truncated: r2Truncated } : origR2Call(m, p));
    (r2Fake.api as unknown as { events: { on: (ev: string, fn: (p?: unknown) => Promise<void>) => void } }).events = { on: (ev, fn) => { r2Events[ev] = fn; } };
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: async () => {
        const p = holdCli; holdCli = null; if (p) await p;
        return {
          hosts: [
            { kind: "environment", hostId: "env:Box", envName: "Box", envId: "pair-box", label: "Box" },
            { kind: "environment", hostId: "env:Build", envName: "Build", envId: "pair-stale", label: "Build" },
            { kind: "ssh", hostId: "ssh:id1", label: "build" },
            { kind: "ssh", hostId: "ssh:id2", label: "build" },
          ],
        };
      },
      listPairedEnvironments: () => [
        { id: "pair-box", name: "Box", runtimeId: "rt-box" },
        { id: "pair-new", name: "Build", runtimeId: "rt-new" },
      ],
      listEnvRepos: () => [],
      runLocal: () => ((bgReads += 1), { ok: false, output: null, error: "offline" }),
      runRemote: async () => ((bgReads += 1), { ok: false, output: null, error: "offline" }),
    })(r2Fake.api);

    // F1: A -> slow B -> A cancels B so B is never posted after returning to A
    await r2Fake.handlers.get("workspace.host")!({});
    const slowB = Promise.withResolvers<void>();
    holdCli = slowB.promise;
    const bTask = r2Events["workspace.changed"]!({ context: { workspaceId: "B", branch: "feat/b", displayName: "b", terminals: [] } });
    await r2Events["workspace.changed"]!({ context: { workspaceId: "A", branch: "main", displayName: "api", terminals: [] } });
    slowB.resolve();
    await bTask;
    expect(r2Fake.posted.filter((p) => p.event === "workspace.host.changed").map((p) => (p.payload as WorkspaceHostChangedEvent).workspaceId)).toEqual(["A"]);

    // F4: saved runtime:pair-box resolves to env:Box instead of redirecting to local
    expect(((await r2Fake.handlers.get("snapshot.get")!({ hostId: "runtime:pair-box" })) as CockpitSnapshot).hostId).toBe("env:Box");
    // F5: truncated workspace.list does not attribute omitted remote workspace to local api checkout
    r2Truncated = true;
    expect(((await r2Fake.handlers.get("workspace.host")!({ workspaceId: "remote-omitted", branch: "main", displayName: "api" })) as WorkspaceHostResponse).hostId).toBeNull();
    r2Truncated = false;
    // F6: exact row with null effectiveHostId still resolves via its explicit host prefix
    expect(((await r2Fake.handlers.get("workspace.host")!({ workspaceId: "runtime:pair-box::w" })) as WorkspaceHostResponse).hostId).toBe("env:Box");
    // F7: stale CLI host row contradicted by current pairedEnvs must not route old pairing to env:Build
    expect(((await r2Fake.handlers.get("workspace.host")!({ workspaceId: "ws-stale-cli" })) as WorkspaceHostResponse).hostId).toBe("runtime:pair-stale");
    // F9 & F10: ssh:build keeps exact ssh:build id, refreshes in background on cross-host switch, and preserves its repo list
    const sshHostRes = (await r2Fake.handlers.get("workspace.host")!({ workspaceId: "B" })) as WorkspaceHostResponse;
    expect(sshHostRes.hostId).toBe("ssh:build");
    const readsBeforeBg = bgReads;
    await r2Events["workspace.changed"]!({ context: { workspaceId: "B", branch: "feat/b", displayName: "b", terminals: [] } });
    expect(bgReads).toBeGreaterThan(readsBeforeBg);
    expect(((await r2Fake.handlers.get("snapshot.get")!({ hostId: "ssh:build" })) as CockpitSnapshot).repos).toHaveLength(1);

    // Round 2 panel regressions: F2 (manual during startup + move to B) & F3 (startup push repo leak)
    const p3Startup = Promise.withResolvers<WorkspaceHostResponse>();
    panelWorkspaceHostRes = p3Startup.promise;
    const p3 = loadPanelHarness("env:Saved");
    const subs3: Array<{ dispose(): void }> = [];
    p3.setup({ visible: { value: true }, subscriptions: subs3 });
    (p3.hostSelect().props["onChange"] as (v: string) => void)("local");
    panelListeners.get("workspace.host.changed")?.({ hostId: "ssh:B", workspaceId: "B", hostLabel: "B" });
    p3Startup.resolve({ hostId: "env:Saved", workspaceId: "A", hostLabel: "Saved" });
    await flush();
    await flush();
    expect(p3.hostSelect().props["value"]).toBe("ssh:B");
    for (const s of subs3) s.dispose();

    const p4Startup = Promise.withResolvers<WorkspaceHostResponse>();
    panelWorkspaceHostRes = p4Startup.promise;
    requestedSnapshotPayloads.length = 0;
    const p4 = loadPanelHarness("env:Saved");
    const subs4: Array<{ dispose(): void }> = [];
    p4.setup({ visible: { value: true }, subscriptions: subs4 });
    panelListeners.get("snapshot.updated")?.({ ...makePanelSnap("env:Saved"), selectedRepo: "/old-repo" });
    p4Startup.resolve({ hostId: "ssh:B", workspaceId: "B", hostLabel: "B" });
    await flush();
    await flush();
    expect(p4.hostSelect().props["value"]).toBe("ssh:B");
    expect(requestedSnapshotPayloads.find((p) => p.hostId === "ssh:B")).toEqual({ hostId: "ssh:B", repoPath: null, allowLocalFallback: false });
    for (const s of subs4) s.dispose();

    // Round 3 regressions: F2 (pipe-qualified keys), F3 (unresolved sibling blocks unique match), F4 (terminal event during startup), F5 (null startup preserves manual override), F7 (ORCA_USER_DATA_PATH), F8 (duplicate env names stay distinct), F9 (pairing rename on focused workspace), F10 (confirmed local stays local on ENOENT), F11 (recent cache hit updates activeHostId)
    expect(orcaEnvironmentsFile("linux", { ORCA_USER_DATA_PATH: "/profiles/work" }, "/user")).toBe(join("/profiles/work", "orca-environments.json"));

    const r3Events: Record<string, (p?: unknown) => Promise<void>> = {};
    const r3Pairs = [
      { id: "dup-1", name: "Dup", runtimeId: "rt-dup-1" },
      { id: "dup-2", name: "Dup", runtimeId: "rt-dup-2" },
      { id: "ren-1", name: "Build", runtimeId: "rt-ren-1" },
      { id: "ren-2", name: "Other", runtimeId: "rt-ren-2" },
    ];
    let r3ReadCtx: () => Promise<OrcaWorkspaceContext | null> | OrcaWorkspaceContext | null = () => ({ workspaceId: "ws-ren", branch: "main", displayName: "ren", terminals: [] });
    const r3Workspaces: OrcaWorkspaceInfo[] = [
      { id: "repo::/work", hostId: "ssh:a", path: "/work" },
      { id: "local::w", hostId: "local", path: "/a/app", branch: "main", name: "app" },
      { id: "other::w", hostId: null, projectId: "omitted", path: "/b/app", branch: "main", name: "app" },
      { id: "ws-dup-1", hostId: "runtime:dup-1", path: "/dup1" },
      { id: "ws-dup-2", hostId: "runtime:dup-2", path: "/dup2" },
      { id: "ws-ren", hostId: "runtime:ren-1", path: "/ren" },
      { id: "ws-local-only", hostId: "local", path: "/local-only" },
    ];
    const r3Fake = createFakeOrca({ workspaces: r3Workspaces });
    const origR3Call = r3Fake.api.host.call;
    r3Fake.api.host.call = async (m, p) => {
      if (m === "workspace.readContext") return r3ReadCtx();
      if (m === "project.list") return { projects: [], truncated: true };
      return origR3Call(m, p);
    };
    (r3Fake.api as unknown as { events: { on: (ev: string, fn: (p?: unknown) => Promise<void>) => void } }).events = { on: (ev, fn) => { r3Events[ev] = fn; } };
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: r3Pairs.map((p) => ({ kind: "environment" as const, envId: p.id, envName: p.name, hostId: `env:${p.name}`, label: p.name })) }),
      listPairedEnvironments: () => r3Pairs,
      listEnvRepos: () => [],
      runLocal: () => ({ ok: false, output: null, error: "ENOENT" }),
      runRemote: async () => ({ ok: true, output: { schema_version: 1 as const, ok: true, command: "config", protocol_version: 1 as const, data: { cliVersion: PLUGIN_VERSION, version: PLUGIN_VERSION, protocolRange: ">=1 <2", runs: [] } } }),
    })(r3Fake.api);

    // F2: pipe-qualified keys
    expect(((await r3Fake.handlers.get("workspace.host")!({ workspaceId: "ssh:a|repo::/work" })) as WorkspaceHostResponse).hostId).toBe("ssh:a");
    expect(((await r3Fake.handlers.get("workspace.host")!({ workspaceId: "ssh:a|folder:123" })) as WorkspaceHostResponse).hostId).toBe("ssh:a");
    // F3: unresolved sibling row prevents false unique match
    expect(((await r3Fake.handlers.get("workspace.host")!({ branch: "main", displayName: "app" })) as WorkspaceHostResponse).hostId).toBeNull();
    expect(((await r3Fake.handlers.get("workspace.host")!({ workspaceId: "w" })) as WorkspaceHostResponse).hostId).toBeNull();
    // F8: duplicate paired names keep distinct runtime IDs
    expect(((await r3Fake.handlers.get("workspace.host")!({ workspaceId: "ws-dup-1" })) as WorkspaceHostResponse).hostId).toBe("runtime:dup-1");
    expect(((await r3Fake.handlers.get("workspace.host")!({ workspaceId: "ws-dup-2" })) as WorkspaceHostResponse).hostId).toBe("runtime:dup-2");
    // F4: terminal event on same focused workspace during startup read does not drop startup reply
    expect(((await r3Fake.handlers.get("workspace.host")!({})) as WorkspaceHostResponse).hostId).toBe("env:Build");
    const delayedRead = Promise.withResolvers<OrcaWorkspaceContext | null>();
    r3ReadCtx = () => delayedRead.promise;
    const startupLookup = r3Fake.handlers.get("workspace.host")!({}) as Promise<WorkspaceHostResponse>;
    await r3Events["workspace.changed"]!({ context: { workspaceId: "ws-ren", branch: "main", displayName: "ren", terminals: [{ id: "t2" }] } });
    delayedRead.resolve({ workspaceId: "ws-ren", branch: "main", displayName: "ren", terminals: [] });
    expect((await startupLookup).hostId).toBe("env:Build");
    // F9: pairing rename within focused workspace updates host on next terminal event
    await r3Fake.handlers.get("snapshot.get")!({ hostId: "env:Build" });
    r3Pairs[2]!.name = "Renamed";
    r3Pairs[3]!.name = "Build";
    await r3Events["workspace.changed"]!({ context: { workspaceId: "ws-ren", branch: "main", displayName: "ren", terminals: [{ id: "t3" }] } });
    expect(r3Fake.posted.filter((p) => p.event === "workspace.host.changed").at(-1)?.payload).toMatchObject({ hostId: "env:Renamed", workspaceId: "ws-ren" });
    // F10: confirmed local workspace stays on local even when local CLI returns ENOENT
    expect(((await r3Fake.handlers.get("workspace.host")!({ workspaceId: "ws-local-only" })) as WorkspaceHostResponse).hostId).toBe("local");
    expect(((await r3Fake.handlers.get("snapshot.get")!({ hostId: "local" })) as CockpitSnapshot).hostId).toBe("local");
    // F11: recent cache hit updates activeHostId for subsequent background agent.status.changed refresh
    await r3Fake.handlers.get("snapshot.get")!({ hostId: "ssh:a" });
    await r3Fake.handlers.get("snapshot.get")!({ hostId: "local" });
    await r3Fake.handlers.get("snapshot.get")!({ hostId: "ssh:a" });
    expect(((await r3Fake.handlers.get("snapshot.get")!({ hostId: "ssh:a" })) as CockpitSnapshot).hostId).toBe("ssh:a");

    // F5 (round 3): null startup reply must not apply deferred event over manual startup choice
    const p5Startup = Promise.withResolvers<WorkspaceHostResponse>();
    panelWorkspaceHostRes = p5Startup.promise;
    const p5 = loadPanelHarness("local");
    const subs5: Array<{ dispose(): void }> = [];
    p5.setup({ visible: { value: true }, subscriptions: subs5 });
    (p5.hostSelect().props["onChange"] as (v: string) => void)("env:WinNas");
    panelListeners.get("workspace.host.changed")?.({ hostId: "env:Gcp", workspaceId: "A", hostLabel: "Gcp" });
    p5Startup.resolve({ hostId: null, workspaceId: null });
    await flush();
    await flush();
    expect(p5.hostSelect().props["value"]).toBe("env:WinNas");
    for (const s of subs5) s.dispose();

    // Round 4 regressions: F2 (renamed pairing ID vs reused name + duplicate CLI host omitted), F3 (manual Local stays Local in remote workspace), F4 (unknown runtime prefix not emitted when hostOrder omits it), F5 (observed A -> manual -> B -> null startup selects B), F6 (re-paired name invalidates recent snapshot), F7 (in-flight A->B->A restores activeHostId=A)
    const p6Startup = Promise.withResolvers<WorkspaceHostResponse>();
    panelWorkspaceHostRes = p6Startup.promise;
    const p6 = loadPanelHarness("local");
    const subs6: Array<{ dispose(): void }> = [];
    p6.setup({ visible: { value: true }, subscriptions: subs6 });
    panelListeners.get("workspace.host.changed")?.({ hostId: "env:Gcp", workspaceId: "A", hostLabel: "Gcp" });
    (p6.hostSelect().props["onChange"] as (v: string) => void)("env:WinNas");
    panelListeners.get("workspace.host.changed")?.({ hostId: "env:Mini", workspaceId: "B", hostLabel: "Mini" });
    p6Startup.resolve({ hostId: null, workspaceId: null });
    await flush();
    await flush();
    expect(p6.hostSelect().props["value"]).toBe("env:Mini");
    for (const s of subs6) s.dispose();

    const r4Pairs = [
      { id: "P", name: "New", runtimeId: "r1" },
      { id: "Q", name: "Old", runtimeId: "r2" },
    ];
    const r4Fake = createFakeOrca({
      workspaces: [{ id: "w-p", hostId: "runtime:r1", path: "/repo" }, { id: "w-ssh", hostId: "ssh:B", path: "/b" }],
      activeContext: { workspaceId: "w-ssh", branch: "main", displayName: "b", terminals: [] },
    });
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: [{ kind: "environment", envId: "P", envName: "Old", hostId: "env:Old", label: "Old" }] }),
      listPairedEnvironments: () => r4Pairs,
      runLocal: () => ({ ok: false, output: null, error: "ENOENT", cliMissing: true }),
      runRemote: async () => okCli("config", { cliVersion: PLUGIN_VERSION, version: PLUGIN_VERSION, protocolRange: ">=1 <2", runs: [] }),
    })(r4Fake.api);
    // F2: renamed pairing P must NOT resolve to env:Old (now owned by Q)
    expect(((await r4Fake.handlers.get("workspace.host")!({ workspaceId: "w-p" })) as WorkspaceHostResponse).hostId).toBe("runtime:r1");
    // F3: manual Local snapshot in a focused remote workspace stays on local
    expect(((await r4Fake.handlers.get("workspace.host")!({})) as WorkspaceHostResponse).hostId).toBe("ssh:B");
    expect(((await r4Fake.handlers.get("snapshot.get")!({ hostId: "local", repoPath: null })) as CockpitSnapshot).hostId).toBe("local");
    // F4: runtime prefix known only in pairedEnvs (absent from cliHosts and workspace.list) returns null instead of falling back to local
    expect(((await r4Fake.handlers.get("workspace.host")!({ workspaceId: "runtime:Q|repo" })) as WorkspaceHostResponse).hostId).toBeNull();
  });

  it("returns cached snapshot immediately (SWR) and posts snapshot.updated once remote resolves", async () => {
    const cachedSnap: CockpitSnapshot = {
      hostId: "env:SwrBox",
      hosts: [
        { hostId: "local", label: "本地", reachable: true, stale: false, lastSuccessIso: null, errorMessage: null },
        { hostId: "env:SwrBox", label: "SwrBox", reachable: true, stale: false, lastSuccessIso: "2026-12-07T00:00:00Z", errorMessage: null },
      ],
      repos: [{ path: "/srv/app", name: "app" }],
      selectedRepo: "/srv/app",
      repoInitialized: true,
      configLoaded: true,
      protocolCompatible: true,
      protocolNotice: null,
      defenseTier: "detect",
      defenseDetail: { prePushHookInstalled: true, keyExists: true, keyModeOk: true, forgeType: "github", forgeTokenPresent: true },
      afkPrerequisites: { unlocked: false, missing: [] },
      presenceMode: "online",
      presenceExpiresAt: null,
      paused: false,
      overnightWindow: { enabled: true, start: "23:00", end: "09:00", timezone: "UTC", progressPct: 0 },
      roleChains: { reviewer: { crossFamily: true, chain: [] }, oracle: { crossFamily: true, chain: [] } },
      availableModels: [],
      firstRoundPassRate7d: 1,
      unauditedMergedCount: 0,
      ketchupBanner: { mergedPrs: 0, delegatedDecisions: 0, pendingEscalations: 0 },
      pendingEscalations: [],
      activeRuns: [],
      recentRuns: [],
      cliVersion: "0.4.0",
      pluginVersion: PLUGIN_VERSION,
      refreshedAt: "2026-12-07T00:00:00Z",
    };
    const storage = new Map<string, unknown>([["snapshot:env:SwrBox", cachedSnap]]);
    const fake = createFakeOrca({ storage });
    const remoteDeferred = Promise.withResolvers<void>();
    let remoteResolved = false;

    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: [{ kind: "environment", hostId: "env:SwrBox", label: "SwrBox", envName: "SwrBox" }] }),
      listEnvRepos: () => [{ path: "/srv/app", name: "app" }],
      runRemote: async () => {
        await remoteDeferred.promise;
        remoteResolved = true;
        return {
          ok: true,
          output: {
            schema_version: 1,
            ok: true,
            command: "config",
            protocol_version: 1,
            data: { cliVersion: "0.5.0", protocolRange: ">=1 <2", paused: true, runs: [] },
          },
        };
      },
    })(fake.api);

    const immediate = (await fake.handlers.get("snapshot.get")!({ hostId: "env:SwrBox" })) as CockpitSnapshot;
    expect(remoteResolved).toBe(false);
    expect(immediate.fromCache).toBe(true);
    expect(immediate.cliVersion).toBe("0.4.0");
    expect(fake.posted.filter((p) => p.event === "snapshot.updated")).toHaveLength(0);

    remoteDeferred.resolve();
    await vi.waitFor(() => {
      const updates = fake.posted.filter((p) => p.event === "snapshot.updated");
      expect(updates).toHaveLength(1);
      expect(updates[0]!.payload).toMatchObject({ hostId: "env:SwrBox", cliVersion: "0.5.0", paused: true });
      expect((updates[0]!.payload as CockpitSnapshot).fromCache).not.toBe(true);
    });
  });

  it("fetches remote snapshot in a single config show roundtrip without calling version, and falls back to status on config show failure", async () => {
    const calls1: string[][] = [];
    const fake1 = createFakeOrca({});
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: [{ kind: "environment", hostId: "env:OneShot", label: "OneShot", envName: "OneShot" }] }),
      listEnvRepos: () => [{ path: "/srv/repo", name: "repo" }],
      runRemote: async (_o, _h, args) => {
        calls1.push([...args]);
        return {
          ok: true,
          output: {
            schema_version: 1,
            ok: true,
            command: "config",
            protocol_version: 1,
            data: { cliVersion: "0.5.0", protocolRange: ">=1 <2", runs: [] },
          },
        };
      },
    })(fake1.api);

    const snap1 = (await fake1.handlers.get("snapshot.get")!({ hostId: "env:OneShot", force: true })) as CockpitSnapshot;
    expect(calls1).toHaveLength(1);
    expect(calls1[0]!.slice(0, 2)).toEqual(["config", "show"]);
    expect(calls1.some((c) => c[0] === "version")).toBe(false);
    expect(snap1.cliVersion).toBe("0.5.0");
    expect(snap1.protocolCompatible).toBe(true);

    const calls2: string[][] = [];
    const fake2 = createFakeOrca({});
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: [{ kind: "environment", hostId: "env:CfgFail", label: "CfgFail", envName: "CfgFail" }] }),
      listEnvRepos: () => [{ path: "/srv/repo", name: "repo" }],
      runRemote: async (_o, _h, args) => {
        calls2.push([...args]);
        if (args[0] === "config") return { ok: false, output: null, error: "not initialized" };
        return {
          ok: true,
          output: {
            schema_version: 1,
            ok: true,
            command: "status",
            protocol_version: 1,
            data: { paused: true, runs: [] },
          },
        };
      },
    })(fake2.api);

    const snap2 = (await fake2.handlers.get("snapshot.get")!({ hostId: "env:CfgFail", force: true })) as CockpitSnapshot;
    expect(calls2).toHaveLength(2);
    expect(calls2[0]!.slice(0, 2)).toEqual(["config", "show"]);
    expect(calls2[1]).toEqual(["status"]);
    expect(snap2.configLoaded).toBe(false);
    expect(snap2.paused).toBe(true);
    expect(snap2.protocolCompatible).toBe(true);
  });

  it("persists paired-env repos in storage so a restarted worker skips listEnvRepos", async () => {
    const sharedStorage = new Map<string, unknown>();
    let listCalls1 = 0;
    const fake1 = createFakeOrca({ storage: sharedStorage });
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: [{ kind: "environment", hostId: "env:PersistBox", label: "PersistBox", envName: "PersistBox" }] }),
      listEnvRepos: () => {
        listCalls1 += 1;
        return [{ path: "/srv/persisted-repo", name: "persisted-repo" }];
      },
      runRemote: async () => ({
        ok: true,
        output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { cliVersion: "0.5.0", protocolRange: ">=1 <2", runs: [] } },
      }),
    })(fake1.api);

    const firstSnap = (await fake1.handlers.get("snapshot.get")!({ hostId: "env:PersistBox", force: true })) as CockpitSnapshot;
    expect(listCalls1).toBe(1);
    expect(firstSnap.repos).toEqual([{ path: "/srv/persisted-repo", name: "persisted-repo" }]);
    const savedWt = sharedStorage.get("envWorktree:PersistBox") as Record<string, unknown>;
    expect(savedWt).toEqual({
      selector: "",
      isWindows: false,
      repos: [{ path: "/srv/persisted-repo", name: "persisted-repo" }],
    });

    // Simulate full restart: clear module cache, construct brand new worker sharing the same storage.
    clearEnvWorktreeCache("PersistBox");
    let listCalls2 = 0;
    const fake2 = createFakeOrca({ storage: sharedStorage });
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: [{ kind: "environment", hostId: "env:PersistBox", label: "PersistBox", envName: "PersistBox" }] }),
      listEnvRepos: () => {
        listCalls2 += 1;
        return [{ path: "/srv/should-not-run", name: "nope" }];
      },
      runRemote: async () => ({
        ok: true,
        output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { cliVersion: "0.5.0", protocolRange: ">=1 <2", runs: [] } },
      }),
    })(fake2.api);

    const secondSnap = (await fake2.handlers.get("snapshot.get")!({ hostId: "env:PersistBox" })) as CockpitSnapshot;
    expect(listCalls2).toBe(0);
    expect(secondSnap.repos).toEqual([{ path: "/srv/persisted-repo", name: "persisted-repo" }]);
    // Explicit forced refresh re-discovers moved/new repos, and an empty result clears stale storage (F4).
    const forcedSnap = (await fake2.handlers.get("snapshot.get")!({ hostId: "env:PersistBox", force: true })) as CockpitSnapshot;
    expect(listCalls2).toBe(1);
    expect(forcedSnap.repos).toEqual([{ path: "/srv/should-not-run", name: "nope" }]);

    // Switching A -> B -> A within recent cache updates activeHostId and persisted activeHost (F15).
    const swStorage = new Map<string, unknown>();
    const swFake = createFakeOrca({ storage: swStorage });
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({
        hosts: [
          { kind: "environment", hostId: "env:HostA", label: "HostA", envName: "HostA" },
          { kind: "environment", hostId: "env:HostB", label: "HostB", envName: "HostB" },
        ],
      }),
      listEnvRepos: () => [],
      runRemote: async () => ({
        ok: true,
        output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { cliVersion: "0.4.2", protocolRange: ">=1 <2", runs: [] } },
      }),
    })(swFake.api);
    await swFake.handlers.get("snapshot.get")!({ hostId: "env:HostA" });
    await swFake.handlers.get("snapshot.get")!({ hostId: "env:HostB" });
    await swFake.handlers.get("snapshot.get")!({ hostId: "env:HostA" });
    expect((await swFake.handlers.get("snapshot.get")!({}) as CockpitSnapshot).hostId).toBe("env:HostA");
    expect(swStorage.get("activeHost")).toBe("env:HostA");
  });

  it("panel enables read-only buttons on cache, unlocks write buttons on fresh snapshot, keeps write buttons enabled during refreshing, and never overwrites fresh with cache", async () => {
    const panelSrc = readFileSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), "utf8");
    const { code } = transformSync(panelSrc, { loader: "tsx", format: "cjs", jsxFactory: "h", jsxFragment: "Fragment", target: "es2022" });
    type Node = { type: unknown; props: Record<string, unknown>; children: unknown[] };
    const mk = (name: string) => Object.assign((props: Record<string, unknown>) => ({ type: name, props, children: [] }), { displayName: name });
    const UI = {
      Badge: mk("Badge"), Box: mk("Box"), Button: mk("Button"), Callout: mk("Callout"), Code: mk("Code"),
      CodeView: mk("CodeView"), Collapsible: mk("Collapsible"), EmptyState: mk("EmptyState"), Grid: mk("Grid"),
      Heading: mk("Heading"), IconButton: mk("IconButton"), Image: mk("Image"), Input: mk("Input"),
      KeyValue: mk("KeyValue"), List: mk("List"), ListItem: mk("ListItem"), Row: mk("Row"), Select: mk("Select"),
      Separator: mk("Separator"), Slider: mk("Slider"), Spinner: mk("Spinner"), Stack: mk("Stack"),
      Switch: mk("Switch"), Tab: mk("Tab"), Tabs: mk("Tabs"), Text: mk("Text"),
    };
    const listeners = new Map<string, (payload: unknown) => void>();
    const diagEvents: Array<{ event: string; detail: string }> = [];
    let snapGetImpl: (payload: unknown) => Promise<unknown> = () => new Promise(() => {});
    const fakeOrca = {
      ...UI,
      atom: <T,>(kOrInit: unknown, init?: T) => ({ value: init === undefined ? kOrInit : init }),
      read: <T,>(a: { value: T }) => a.value,
      set: <T,>(a: { value: T }, v: T) => { a.value = v; },
      env: { locale: "zh-CN", theme: { colorScheme: "dark" }, client: "desktop" },
      files: { saveAs: () => Promise.resolve({ status: "cancelled" }) },
      plugin: {
        request: (method: string, payload?: unknown) => {
          if (method === "workspace.host") return Promise.resolve({ hostId: null, workspaceId: null });
          if (method === "snapshot.get") return snapGetImpl(payload);
          if (method === "snapshot.cached") return Promise.resolve({ snapshot: null, hosts: [], models: [] });
          if (method === "models.list") return Promise.resolve({ ok: true, source: "orca", models: [] });
          if (method === "diagnostics.list") return Promise.resolve({ entries: [], reportText: "" });
          if (method === "diagnostics.record") {
            const p = payload as { event?: string; detail?: string };
            if (p.event) diagEvents.push({ event: p.event, detail: p.detail ?? "" });
            return Promise.resolve({ ok: true });
          }
          return Promise.resolve({ ok: true });
        },
        on: (ev: string, cb: (p: unknown) => void) => {
          listeners.set(ev, cb);
          return { dispose: () => { listeners.delete(ev); } };
        },
      },
    };
    const mod = { exports: {} as Record<string, unknown> };
    new Function("require", "module", "exports", "h", "Fragment", code)(
      (id: string) => { if (id === "orca") return fakeOrca; throw new Error(`unexpected ${id}`); },
      mod,
      mod.exports,
      (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
      Symbol.for("Fragment"),
    );
    const Panel = mod.exports["default"] as () => Node;
    const setup = mod.exports["setup"] as (ctx: { visible: { value: boolean }; subscriptions: Array<{ dispose(): void }> }) => void;

    const findNodes = (node: unknown, pred: (n: Node) => boolean, out: Node[] = []): Node[] => {
      if (!node || typeof node !== "object") return out;
      if (Array.isArray(node)) { for (const x of node) findNodes(x, pred, out); return out; }
      const n = node as Node;
      if (pred(n)) out.push(n);
      if (n.props && "children" in n.props) findNodes(n.props["children"], pred, out);
      if (Array.isArray(n.children)) findNodes(n.children, pred, out);
      return out;
    };
    const textOf = (n: Node): string => n.children.filter((c): c is string => typeof c === "string").join("");
    const btn = (tree: Node, label: string) => findNodes(tree, (n) => n.type === UI.Button && textOf(n).includes(label))[0]!;
    const iconBtn = (tree: Node, label: string) => findNodes(tree, (n) => n.type === UI.IconButton && n.props["label"] === label)[0]!;

    const baseSnap = (overrides: Partial<CockpitSnapshot> = {}): CockpitSnapshot => ({
      hostId: "local",
      hosts: [{ hostId: "local", label: "本地", reachable: true, stale: false, lastSuccessIso: "2026-12-07T00:00:00Z", errorMessage: null }],
      repos: [{ path: "/repo", name: "owlgate" }],
      selectedRepo: "/repo",
      repoInitialized: true,
      configLoaded: true,
      protocolCompatible: true,
      protocolNotice: null,
      defenseTier: "detect",
      defenseDetail: { prePushHookInstalled: true, keyExists: true, keyModeOk: true, forgeType: "github", forgeTokenPresent: true },
      afkPrerequisites: { unlocked: false, missing: [] },
      presenceMode: "online",
      presenceExpiresAt: null,
      paused: false,
      overnightWindow: { enabled: true, start: "23:00", end: "09:00", timezone: "UTC", progressPct: 0 },
      roleChains: { reviewer: { crossFamily: true, chain: [{ agent: "codex", model: "gpt-6.2", effort: "high" }] }, oracle: { crossFamily: true, chain: [] } },
      availableModels: [{ id: "codex/gpt-6.2", agent: "codex", model: "gpt-6.2", family: "openai" }],
      firstRoundPassRate7d: 1,
      unauditedMergedCount: 0,
      ketchupBanner: { mergedPrs: 0, delegatedDecisions: 0, pendingEscalations: 1 },
      pendingEscalations: [{ id: "esc-1", repo: "owlgate", tier: "L2", summary: "need decision", runId: "esc-1", orchestrationTaskId: null, workspaceId: "ws-1", terminalId: "term-1" }],
      activeRuns: [],
      recentRuns: [],
      cliVersion: "0.4.0",
      pluginVersion: "0.5.0",
      latestCliVersion: "0.5.0",
      cliUpdateAvailable: true,
      cliCanUpgrade: true,
      liveEvents: true,
      refreshedAt: new Date().toISOString(),
      ...overrides,
    });

    const subs: Array<{ dispose(): void }> = [];
    const flush = () => new Promise<void>((r) => setImmediate(r));
    const initialDeferred = Promise.withResolvers<unknown>();
    snapGetImpl = () => initialDeferred.promise;

    setup({ visible: { value: true }, subscriptions: subs });
    await flush();
    try {
      // 1. Cached snapshot arrives first (fromCache: true).
      listeners.get("snapshot.updated")?.(baseSnap({ fromCache: true, cliVersion: "0.4.0" }));
      const cachedTree = Panel();
      // Read-only buttons MUST be enabled while displaying cache.
      expect(iconBtn(cachedTree, "刷新").props["disabled"]).toBeFalsy();
      expect(btn(cachedTree, "查看详情").props["disabled"]).toBeFalsy();
      expect(btn(cachedTree, "回到主会话").props["disabled"]).toBeFalsy();
      // Write buttons MUST be disabled while displaying cache.
      expect(btn(cachedTree, "标记已处理").props["disabled"]).toBe(true);
      expect(btn(cachedTree, "托管 8h").props["disabled"]).toBe(true);
      expect(iconBtn(cachedTree, "暂停派发").props["disabled"]).toBe(true);
      expect(btn(cachedTree, "升级").props["disabled"]).toBe(true);
      // Open Settings -> Defense to check repo write buttons & Check Update (read-only) & Model picker (read-only).
      (iconBtn(cachedTree, "设置").props["onPress"] as () => void)();
      const settingsCached = Panel();
      const pickerItems = findNodes(settingsCached, (n) => n.type === UI.ListItem);
      expect(pickerItems.length).toBeGreaterThan(0);
      expect(pickerItems[0]!.props["disabled"]).toBeFalsy();
      expect(btn(settingsCached, "检查更新").props["disabled"]).toBeFalsy();
      expect(btn(settingsCached, "安装钩子").props["disabled"]).toBe(true);
      expect(btn(settingsCached, "体检").props["disabled"]).toBe(true);

      // 2. Fresh snapshot arrives (fromCache !== true) -> write buttons unlock.
      initialDeferred.resolve(baseSnap({ cliVersion: "0.5.0", paused: false, cliUpdateAvailable: true }));
      await flush();
      const liveSettingsTree = Panel();
      expect(btn(liveSettingsTree, "安装钩子").props["disabled"]).toBe(false);
      expect(btn(liveSettingsTree, "体检").props["disabled"]).toBe(false);
      // Return to overview to check overview/footer write buttons.
      (iconBtn(liveSettingsTree, "设置").props["onPress"] as () => void)();
      const liveTree = Panel();
      expect(btn(liveTree, "标记已处理").props["disabled"]).toBe(false);
      expect(btn(liveTree, "托管 8h").props["disabled"]).toBe(false);
      expect(iconBtn(liveTree, "暂停派发").props["disabled"]).toBe(false);

      // 3. Trigger a background refresh (refreshing === true) -> write buttons MUST STAY enabled.
      const bgRefreshDeferred = Promise.withResolvers<unknown>();
      snapGetImpl = () => bgRefreshDeferred.promise;
      (iconBtn(liveTree, "刷新").props["onPress"] as () => void)();
      const refreshingTree = Panel();
      expect(btn(refreshingTree, "标记已处理").props["disabled"]).toBe(false);
      expect(btn(refreshingTree, "托管 8h").props["disabled"]).toBe(false);
      expect(iconBtn(refreshingTree, "暂停派发").props["disabled"]).toBe(false);
      expect(findNodes(refreshingTree, (n) => n.type === UI.Spinner)).toHaveLength(1);
      expect(findNodes(refreshingTree, (n) => n.type === UI.Text && textOf(n).startsWith("更新于 "))).toHaveLength(1);

      // 4. Test 14: A stale cached snapshot (fromCache: true) arriving after fresh MUST NOT overwrite fresh snapshot.
      listeners.get("snapshot.updated")?.(baseSnap({ fromCache: true, cliVersion: "0.3.0", paused: true }));
      const afterLateCache = Panel();
      expect(findNodes(afterLateCache, (n) => n.type === UI.Text && textOf(n).includes("CLI v0.5.0"))).toHaveLength(1);
      expect(findNodes(afterLateCache, (n) => n.type === UI.Text && textOf(n).includes("CLI v0.3.0"))).toHaveLength(0);
      expect(iconBtn(afterLateCache, "暂停派发")).toBeDefined();

      // Timing logs recorded once each.
      expect(diagEvents.filter((e) => e.event === "panel.firstPaint")).toHaveLength(1);
      expect(diagEvents.filter((e) => e.event === "panel.firstPaint")[0]!.detail).toContain("fromCache=true");
      expect(diagEvents.filter((e) => e.event === "panel.interactive")).toHaveLength(1);

      // Fresh missing-CLI snapshot (marked stale by worker) must still enable Install buttons (F2).
      const applySnapshot = mod.exports["applySnapshot"] as (s: CockpitSnapshot) => void;
      applySnapshot(baseSnap({
        hostId: "local",
        hosts: [{ hostId: "local", label: "本地", reachable: false, stale: true, lastSuccessIso: null, errorMessage: "missing" }],
        cliMissing: true,
        cliVersion: null,
        protocolCompatible: false,
        cliCanUpgrade: true,
      }));
      const missingTree = Panel();
      const installBtns = findNodes(missingTree, (n) => n.type === UI.Button && (textOf(n) === "安装" || textOf(n) === "安装 CLI"));
      expect(installBtns.length).toBeGreaterThan(0);
      expect(installBtns.every((b) => b.props["disabled"] === false)).toBe(true);
    } finally {
      for (const s of subs) s.dispose();
    }
  });

  it("rejects remote push over confirmed local before first live snapshot, loads cache before workspace.host resolves, invalidates re-paired envWorktree, and keeps foreground host active across background refreshes (F21-F24)", async () => {
    // F22: re-pairing env:Box under the same name (while running and across worker restart) discards previous repo paths.
    const pairStorage = new Map<string, unknown>();
    let activePair = [{ id: "pair-1", name: "Box", runtimeId: "rt-1" }];
    let activeRepos = [{ path: "/first", name: "first" }];
    const f22a = createFakeOrca({ storage: pairStorage });
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: [{ kind: "environment", hostId: "env:Box", label: "Box", envName: "Box", envId: activePair[0]!.id }] }),
      listPairedEnvironments: () => activePair,
      listEnvRepos: () => activeRepos,
      runRemote: async () => ({
        ok: true,
        output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { cliVersion: PLUGIN_VERSION, protocolRange: ">=1 <2", runs: [] } },
      }),
    })(f22a.api);
    const snapBeforeRepair = (await f22a.handlers.get("snapshot.get")!({ hostId: "env:Box" })) as CockpitSnapshot;
    expect(snapBeforeRepair.repos).toEqual([{ path: "/first", name: "first" }]);
    expect((pairStorage.get("envWorktree:Box") as { identity?: string }).identity).toBe("pair-1|rt-1");

    // Re-pair while running -> immediately picks up /second without force.
    activePair = [{ id: "pair-2", name: "Box", runtimeId: "rt-2" }];
    activeRepos = [{ path: "/second", name: "second" }];
    const snapAfterRunningRepair = (await f22a.handlers.get("snapshot.get")!({ hostId: "env:Box" })) as CockpitSnapshot;
    expect(snapAfterRunningRepair.repos).toEqual([{ path: "/second", name: "second" }]);

    // Re-pair while stopped -> storage still holds pair-2|rt-2, new worker sees pair-3|rt-3 and discards stale storage.
    clearEnvWorktreeCache("Box");
    activePair = [{ id: "pair-3", name: "Box", runtimeId: "rt-3" }];
    activeRepos = [{ path: "/third", name: "third" }];
    const f22b = createFakeOrca({ storage: pairStorage });
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: [{ kind: "environment", hostId: "env:Box", label: "Box", envName: "Box", envId: activePair[0]!.id }] }),
      listPairedEnvironments: () => activePair,
      listEnvRepos: () => activeRepos,
      runRemote: async () => ({
        ok: true,
        output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { cliVersion: PLUGIN_VERSION, protocolRange: ">=1 <2", runs: [] } },
      }),
    })(f22b.api);
    const snapAfterStoppedRepair = (await f22b.handlers.get("snapshot.get")!({ hostId: "env:Box" })) as CockpitSnapshot;
    if (snapAfterStoppedRepair.fromCache) {
      await vi.waitFor(() => {
        const updates = f22b.posted.filter((p) => p.event === "snapshot.updated");
        expect(updates.length).toBeGreaterThan(0);
        expect((updates.at(-1)!.payload as CockpitSnapshot).repos).toEqual([{ path: "/third", name: "third" }]);
      });
    } else {
      expect(snapAfterStoppedRepair.repos).toEqual([{ path: "/third", name: "third" }]);
    }
    expect((pairStorage.get("envWorktree:Box") as { identity?: string; repos?: unknown }).identity).toBe("pair-3|rt-3");

    // F24: automated agent.status.changed refresh on A while foreground selection for B is pending must not block B from becoming activeHostId.
    const f24Events: Record<string, (p?: unknown) => Promise<void>> = {};
    const f24 = createFakeOrca({});
    (f24.api as unknown as { events: { on: (ev: string, fn: (p?: unknown) => Promise<void>) => void } }).events = {
      on: (ev, fn) => { f24Events[ev] = fn; },
    };
    const hostBDeferred = Promise.withResolvers<void>();
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({
        hosts: [
          { kind: "environment", hostId: "env:HostA", label: "HostA", envName: "HostA" },
          { kind: "environment", hostId: "env:HostB", label: "HostB", envName: "HostB" },
        ],
      }),
      listEnvRepos: () => [],
      runRemote: async (_o, hostId) => {
        if (hostId === "env:HostB") await hostBDeferred.promise;
        return {
          ok: true,
          output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { cliVersion: PLUGIN_VERSION, protocolRange: ">=1 <2", runs: [] } },
        };
      },
    })(f24.api);
    await f24.handlers.get("snapshot.get")!({ hostId: "env:HostA" });
    const hostBPending = f24.handlers.get("snapshot.get")!({ hostId: "env:HostB", force: true });
    // Background agent.status.changed fires on HostA while HostB is still in flight.
    await f24Events["agent.status.changed"]?.();
    hostBDeferred.resolve();
    const hostBSnap = (await hostBPending) as CockpitSnapshot;
    expect(hostBSnap.hostId).toBe("env:HostB");
    expect(((await f24.handlers.get("snapshot.get")!({})) as CockpitSnapshot).hostId).toBe("env:HostB");

    // F4: delayed storage read for A completing after B is selected must not let A become activeHostId.
    const f4Gate = Promise.withResolvers<void>();
    const f4Storage = new Map<string, unknown>([["customSshHosts", ["a", "b"]]]);
    const f4 = createFakeOrca({ storage: f4Storage });
    const origF4Get = f4.api.storage.get;
    f4.api.storage.get = async (k: string) => {
      if (k === "snapshot:direct-ssh:a") await f4Gate.promise;
      return origF4Get(k);
    };
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: [] }),
      runRemote: async () => ({
        ok: true,
        output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { cliVersion: PLUGIN_VERSION, protocolRange: ">=1 <2", runs: [] } },
      }),
    })(f4.api);
    const slowA = f4.handlers.get("snapshot.get")!({ hostId: "direct-ssh:a" });
    await f4.handlers.get("snapshot.get")!({ hostId: "direct-ssh:b" });
    f4Gate.resolve();
    await slowA;
    expect(((await f4.handlers.get("snapshot.get")!({ force: true })) as CockpitSnapshot).hostId).toBe("direct-ssh:b");

    // F8: unavailable pairing metadata must not reuse an identity-stamped retired envWorktree.
    const f8Storage = new Map<string, unknown>([
      ["knownHosts", [{ hostId: "env:UnverifiedBox", label: "UnverifiedBox" }]],
      ["envWorktree:UnverifiedBox", { selector: "id:retired", isWindows: false, repos: [{ path: "/retired", name: "old" }], identity: "old|old-rt" }],
    ]);
    let f8Lists = 0;
    const f8 = createFakeOrca({ storage: f8Storage });
    createPluginWorker({
      skipAutoInstallLocal: true,
      localStateDir: null,
      discoverCliHosts: () => ({ hosts: [{ kind: "environment", hostId: "env:UnverifiedBox", label: "UnverifiedBox", envName: "UnverifiedBox" }] }),
      listPairedEnvironments: () => [],
      listEnvRepos: () => { f8Lists += 1; return [{ path: "/current", name: "new" }]; },
      runRemote: async () => ({
        ok: true,
        output: { schema_version: 1, ok: true, command: "config", protocol_version: 1, data: { cliVersion: PLUGIN_VERSION, protocolRange: ">=1 <2", runs: [] } },
      }),
    })(f8.api);
    const f8Snap = (await f8.handlers.get("snapshot.get")!({ hostId: "env:UnverifiedBox" })) as CockpitSnapshot;
    expect(f8Snap.selectedRepo).toBe("/current");
    expect(f8Lists).toBe(1);

    // F21 & F23: panel starts snapshot.cached before slow workspace.host resolves, and rejects unsolicited remote push over confirmed local before live local resolves.
    const panelSrc = readFileSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), "utf8");
    const { code } = transformSync(panelSrc, { loader: "tsx", format: "cjs", jsxFactory: "h", jsxFragment: "Fragment", target: "es2022" });
    const mk = (name: string) => Object.assign((props: Record<string, unknown>) => ({ type: name, props, children: [] }), { displayName: name });
    const UI = {
      Badge: mk("Badge"), Box: mk("Box"), Button: mk("Button"), Callout: mk("Callout"), Code: mk("Code"),
      CodeView: mk("CodeView"), Collapsible: mk("Collapsible"), EmptyState: mk("EmptyState"), Grid: mk("Grid"),
      Heading: mk("Heading"), IconButton: mk("IconButton"), Image: mk("Image"), Input: mk("Input"),
      KeyValue: mk("KeyValue"), List: mk("List"), ListItem: mk("ListItem"), Row: mk("Row"), Select: mk("Select"),
      Separator: mk("Separator"), Slider: mk("Slider"), Spinner: mk("Spinner"), Stack: mk("Stack"),
      Switch: mk("Switch"), Tab: mk("Tab"), Tabs: mk("Tabs"), Text: mk("Text"),
    };
    const mkSnap = (hostId: string, cliVersion = PLUGIN_VERSION): CockpitSnapshot => ({
      hostId,
      hosts: [
        { hostId: "local", label: "本地", reachable: true, stale: false, lastSuccessIso: "2026-12-07T00:00:00Z", errorMessage: null },
        { hostId: "env:Saved", label: "Saved", reachable: true, stale: false, lastSuccessIso: "2026-12-07T00:00:00Z", errorMessage: null },
      ],
      repos: [],
      selectedRepo: null,
      repoInitialized: true,
      configLoaded: true,
      protocolCompatible: true,
      protocolNotice: null,
      defenseTier: "detect",
      defenseDetail: { prePushHookInstalled: true, keyExists: true, keyModeOk: true, forgeType: "github", forgeTokenPresent: true },
      afkPrerequisites: { unlocked: false, missing: [] },
      presenceMode: "online",
      presenceExpiresAt: null,
      paused: false,
      overnightWindow: { enabled: true, start: "23:00", end: "09:00", timezone: "UTC", progressPct: 0 },
      roleChains: { reviewer: { crossFamily: true, chain: [] }, oracle: { crossFamily: true, chain: [] } },
      availableModels: [],
      firstRoundPassRate7d: 1,
      unauditedMergedCount: 0,
      ketchupBanner: { mergedPrs: 0, delegatedDecisions: 0, pendingEscalations: 0 },
      pendingEscalations: [],
      activeRuns: [],
      recentRuns: [],
      cliVersion,
      pluginVersion: PLUGIN_VERSION,
      refreshedAt: "2026-12-07T00:00:00Z",
    });

    const listeners = new Map<string, (p: unknown) => void>();
    const wsHostDeferred = Promise.withResolvers<WorkspaceHostResponse>();
    const localSnapDeferred = Promise.withResolvers<CockpitSnapshot>();
    let cachedRequestsBeforeWsHost = 0;
    const selectedHostAtom = { value: "local" };
    const fakeUi = {
      ...UI,
      atom: <T,>(kOrInit: unknown, init?: T) => (kOrInit === "host" ? selectedHostAtom : { value: init === undefined ? kOrInit : init }),
      read: <T,>(a: { value: T }) => a.value,
      set: <T,>(a: { value: T }, v: T) => { a.value = v; },
      env: { locale: "zh-CN", theme: { colorScheme: "dark" }, client: "desktop" },
      files: { saveAs: () => Promise.resolve({ status: "cancelled" }) },
      plugin: {
        request: (method: string) => {
          if (method === "workspace.host") return wsHostDeferred.promise;
          if (method === "snapshot.cached") {
            cachedRequestsBeforeWsHost += 1;
            return Promise.resolve({ snapshot: mkSnap("local", "0.4.0"), hosts: [], models: [] });
          }
          if (method === "snapshot.get") return localSnapDeferred.promise;
          if (method === "models.list") return Promise.resolve({ ok: true, source: "orca", models: [] });
          return Promise.resolve({ ok: true, entries: [], reportText: "" });
        },
        on: (ev: string, cb: (p: unknown) => void) => {
          listeners.set(ev, cb);
          return { dispose: () => { listeners.delete(ev); } };
        },
      },
    };
    const mod = { exports: {} as Record<string, unknown> };
    new Function("require", "module", "exports", "h", "Fragment", code)(
      (id: string) => { if (id === "orca") return fakeUi; throw new Error(`unexpected ${id}`); },
      mod,
      mod.exports,
      (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
      Symbol.for("Fragment"),
    );
    const setupFn = mod.exports["setup"] as (ctx: { visible: { value: boolean }; subscriptions: Array<{ dispose(): void }> }) => void;
    const subs: Array<{ dispose(): void }> = [];
    const flush = () => new Promise<void>((r) => setImmediate(r));
    setupFn({ visible: { value: true }, subscriptions: subs });
    try {
      // F23: snapshot.cached runs immediately without waiting on slow workspace.host.
      expect(cachedRequestsBeforeWsHost).toBe(1);
      // Unsolicited remote push while startup workspace.host is still pending must be ignored.
      listeners.get("snapshot.updated")?.(mkSnap("env:Saved"));
      expect(selectedHostAtom.value).toBe("local");
      // workspace.host confirms local; live local snapshot is still pending.
      wsHostDeferred.resolve({ hostId: "local", workspaceId: "ws-local", hostLabel: "本地" });
      await flush();
      // Unsolicited remote push while confirmed local only has disk cache must NOT replace local.
      listeners.get("snapshot.updated")?.(mkSnap("env:Saved"));
      expect(selectedHostAtom.value).toBe("local");
      localSnapDeferred.resolve(mkSnap("local", PLUGIN_VERSION));
      await flush();
      expect(selectedHostAtom.value).toBe("local");
    } finally {
      for (const s of subs) s.dispose();
    }
  });
});
