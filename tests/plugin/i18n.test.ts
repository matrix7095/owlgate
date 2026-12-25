import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { OrcaToolBeforeEvent, OrcaWorkerApi } from "orca/worker";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { handleDecideReview } from "../../src/apps/cli/commands/decide-review-cmd.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { syncAndResolveDelegation, syncAndResolveDelegationSync } from "../../src/usecases/delegation/state.js";
import { evaluateLocalReviewGate } from "../../src/usecases/push/gate.js";
import { formatGateNotification } from "../../src/apps/plugin/hook.js";
import {
  formatLocalHostLabel,
  formatRelativeTimeCompact,
  m,
  normalizeLocale,
  resolveLocale,
  shouldUseNativeRelativeTime,
} from "../../src/apps/plugin/i18n/index.js";
import { jumpPairedEnvViaCli } from "../../src/apps/plugin/hosts/jump.js";
import { PLUGIN_VERSION } from "../../src/apps/plugin/plugin-version.js";
import { formatDelegationReason, formatGuidanceAgentActionHint, formatGuidanceAgentReason } from "../../src/apps/plugin/panel/format/agents.js";
import { buildPairedEnvSnapshot, formatDecisionReviewOutcome, loadRemoteGuidanceStatus, reviewRemoteDelegationDecision } from "../helpers/paired-host.js";
import type { PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { formatCodexTrustReceipt } from "../../src/kernel/codex-trust.js";
import { summarizeAgentGuidanceStatus } from "../../src/kernel/guidance-status.js";
import { collectText, findNodes, flushMicrotasks as flush, mountPanel as mountSharedPanel } from "./helpers/panel-harness.js";

function mountPanelWithEnv(
  envLocale: string,
  requests: Record<string, (payload?: unknown) => unknown>,
  initialStorage: Record<string, unknown> = {},
) {
  const h = mountSharedPanel({ requests, locale: envLocale, initialStorage });
  return {
    ...h,
    Panel: () => h.render(`i18n:${envLocale}`),
  };
}

const BASE_POLICY: PolicySummaryView = {
  source: "global",
  path: "/home/dev/.config/owlgate/policy.yaml",
  layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null },
  hashes: { global: "g-1", repo: null },
  crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
  oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "high" }],
  reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
  rules: [{ index: 0, when: "default", then: "review", title: "All other code changes (default)", actionLabel: "Review", actionTone: "success" }],
};

const BASE_SNAP: V1PanelSnapshot = {
  hostId: "local",
  hosts: [
    { hostId: "local", label: "Local", kind: "local", reachable: true, stale: false },
    { hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false },
  ],
  repos: [{ path: "/repo", name: "owlgate", hasOverride: false }],
  repoRoot: "/repo",
  pluginVersion: "3.2.2",
  cliVersion: "3.2.2",
  cliMissing: false,
  cliUpdateAvailable: false,
  presence: "online",
  paused: false,
  pipelines: [],
  policy: BASE_POLICY,
  globalPolicy: BASE_POLICY,
  refreshedAt: "2026-12-10T00:00:00.000Z",
};

afterEach(async () => {
  await deactivate();
});

describe("Orca plugin i18n (en / zh-CN)", () => {
  it("normalizes locales and resolves auto/explicit preferences with fallback to en", () => {
    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
    expect(normalizeLocale("zh_TW.UTF-8")).toBe("zh-CN");
    expect(normalizeLocale("zh-Hans")).toBe("zh-CN");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("ja-JP")).toBe("en");
    expect(normalizeLocale(undefined)).toBe("en");

    expect(resolveLocale("auto", "zh-CN")).toBe("zh-CN");
    expect(resolveLocale("auto", "en-US")).toBe("en");
    expect(resolveLocale("auto", "fr-FR")).toBe("en");
    expect(resolveLocale("en", "zh-CN")).toBe("en");
    expect(resolveLocale("zh-CN", "en-US")).toBe("zh-CN");

    expect(formatLocalHostLabel("local", "Local", "zh-CN")).toBe("本地");
    expect(formatLocalHostLabel("local", "本地 (Mini)", "en")).toBe("Local (Mini)");
    expect(formatLocalHostLabel("local", "Local (Mini)", "zh-CN")).toBe("本地 (Mini)");
    expect(formatLocalHostLabel("env:Gcp", "Gcp", "zh-CN")).toBe("Gcp");

    expect(shouldUseNativeRelativeTime("zh-CN", "zh-CN", "auto")).toBe(true);
    expect(shouldUseNativeRelativeTime("en", "zh-CN", "en")).toBe(false);
    expect(shouldUseNativeRelativeTime("en", undefined, "auto")).toBe(false);
    const now = Date.parse("2026-12-10T12:00:00Z");
    expect(formatRelativeTimeCompact(now - 2 * 86_400_000, "en", now)).toBe("2d ago");
    expect(formatRelativeTimeCompact(now - 2 * 86_400_000, "zh-CN", now)).toBe("2天前");
    expect(formatRelativeTimeCompact(now - 30_000, "en", now)).toBe("just now");

    expect(m.common_local()).toBe("Local");
    expect(m.common_local({}, { locale: "fr-FR" as "en" })).toBe("Local");
    expect(m.common_local({}, { locale: "zh-CN" })).toBe("本地");
    expect(m.settings_override_count({ count: 3 }, { locale: "en" })).toContain("3");
    expect(m.settings_override_count({ count: undefined as unknown as number }, { locale: "en" })).not.toContain("undefined");
  });

  it("renders English UI when env.locale is en-US, allows switching to zh-CN via Language Select, and syncs v1.setLocale (Oracle P5)", async () => {
    const setLocaleCalls: unknown[] = [];
    const h = mountPanelWithEnv(
      "en-US",
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
        "v1.snapshot": () => BASE_SNAP,
        "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
        "v1.quotas.list": () => ({ ok: true, hostId: "local", agents: [] }),
        "v1.guidance.status": () => ({ ok: true, hostId: "local", status: { enabled: true, agents: [] } }),
        "v1.setLocale": (p) => {
          setLocaleCalls.push(p);
          return { ok: true };
        },
        "diagnostics.list": () => ({ entries: [], reportText: "" }),
      },
      { panelTab: "settings", settingsTab: "system", activeHost: "local" },
    );
    h.setup({ subscriptions: [] });
    await flush();

    const enTree = h.Panel();
    const enText = collectText(enTree);
    expect(enText).toContain("Host & System");
    expect(enText).toContain("Policy");
    expect(enText).toContain("Connection");
    expect(enText).toContain("Language");
    expect(enText).toContain("Agent Setup");
    expect(enText).toContain("Worktree status badge");
    expect(setLocaleCalls[0]).toEqual({ preference: "auto", locale: "en" });

    const langSelect = findNodes(enTree, (n) => n.type === "Select" && n.props["label"] === "Language")[0]!;
    expect(langSelect.props["value"]).toBe("auto");
    (langSelect.props["onChange"] as (v: string) => void)("zh-CN");
    await flush();

    expect(h.storage.get("panel.locale")).toBe("zh-CN");
    expect(setLocaleCalls.at(-1)).toEqual({ preference: "zh-CN", locale: "zh-CN" });

    const zhTree = h.Panel();
    const zhText = collectText(zhTree);
    expect(zhText).toContain("主机与系统");
    expect(zhText).toContain("界面语言");
    expect(zhText).toContain("Agent 接入");
    expect(zhText).toContain("工作区状态图标");

    const hPolicyEn = mountPanelWithEnv(
      "en-US",
      {
        "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate" }),
        "v1.snapshot": () => BASE_SNAP,
        "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
        "v1.quotas.list": () => ({ ok: true, hostId: "local", agents: [] }),
        "v1.config.show": () => ({ ok: true, scope: "global", policy: BASE_POLICY }),
        "v1.setLocale": () => ({ ok: true }),
      },
      { panelTab: "settings", settingsTab: "review", settingsScope: "__global__", activeHost: "local" },
    );
    hPolicyEn.setup({ subscriptions: [] });
    await flush();
    const policyText = collectText(hPolicyEn.Panel());
    expect(policyText).toContain("Scope");
    expect(policyText).toContain("Global default");
    expect(policyText).toContain("Delegation");
    expect(policyText).toContain("Quota floor");
    expect(policyText).toContain("Loop & rotation");
  });

  it("persists worker locale via v1.setLocale, refreshes statusBar in chosen locale, and never forwards locale into remote CLI argv (Oracle P2)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-worker-i18n-"));
    try {
      const storage = new Map<string, unknown>();
      const handlers = new Map<string, (req?: unknown) => Promise<unknown> | unknown>();
      const statusBarCalls: Array<Record<string, unknown>> = [];
      const remoteArgs: string[][] = [];

      const api: OrcaWorkerApi = {
        api: { major: 1, minor: 10 },
        log: () => {},
        host: {
          has: (m) => m === "statusBar.update" || m === "workspace.list" || m === "workspace.readContext",
          call: async (method, params) => {
            if (method === "statusBar.update" && params) statusBarCalls.push(params);
            if (method === "workspace.list") return { workspaces: [] };
            if (method === "workspace.readContext") return null;
            return { ok: true };
          },
        },
        panels: {
          handle: (method, fn) => { handlers.set(method, fn as (req?: unknown) => Promise<unknown> | unknown); },
          post: () => {},
        },
        hooks: { on: () => {} },
        events: { on: () => {} },
        storage: {
          get: async (k) => storage.get(k) ?? null,
          set: async (k, v) => { storage.set(k, v); },
        },
      };

      const runRemote = vi.fn(async (_env: string, args: readonly string[]) => {
        remoteArgs.push([...args]);
        return {
          ok: true,
          output: {
            schema_version: 1 as const,
            ok: true,
            command: args[0] ?? "status",
            protocol_version: 1,
            data: {
              cliVersion: "3.2.2",
              presence: "resting",
              paused: false,
              pipelines: [],
              policy: {
                ok: true,
                source: "default",
                path: "policy/default.yaml",
                policy: { version: 1, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] },
              },
            },
          },
        };
      });

      createPluginWorker({
        v1DbPath: join(tmpDir, "v1.sqlite"),
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "Local", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: { runRemote, listRepos: async () => [{ path: "/srv/app", name: "app" }] },
      })(api);

      await handlers.get("v1.pause.set")!({ hostId: "local", paused: true });
      expect(statusBarCalls.at(-1)).toMatchObject({ text: "OwlGate · Paused", tone: "warning" });

      const localeRes = (await handlers.get("v1.setLocale")!({ preference: "zh-CN", locale: "zh-CN" })) as { ok: boolean; locale: string };
      expect(localeRes).toEqual({ ok: true, locale: "zh-CN" });
      expect(storage.get("locale:v1")).toEqual({ preference: "zh-CN", locale: "zh-CN" });
      expect(statusBarCalls.at(-1)).toMatchObject({ text: "OwlGate · 已暂停", tone: "warning" });

      await handlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true });
      expect(remoteArgs.length).toBeGreaterThan(0);
      for (const argv of remoteArgs) {
        expect(argv.some((a) => /--lang|locale|zh-CN/i.test(a))).toBe(false);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("localizes worker action receipts, request locale overrides, codex trust receipts, and paired install/jump/decision outcomes (F1)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f1-i18n-"));
    try {
      const gitRepoDir = join(tmpDir, "git-repo");
      mkdirSync(gitRepoDir, { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: gitRepoDir });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: gitRepoDir });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: gitRepoDir });
      writeFileSync(join(gitRepoDir, "flag.txt"), "off\n", "utf8");
      execFileSync("git", ["add", "flag.txt"], { cwd: gitRepoDir });
      execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: gitRepoDir });
      const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: gitRepoDir, encoding: "utf8" }).trim();
      writeFileSync(join(gitRepoDir, "flag.txt"), "on\n", "utf8");
      execFileSync("git", ["add", "flag.txt"], { cwd: gitRepoDir });
      execFileSync("git", ["commit", "-q", "-m", "toggle flag\n\nOwlGate-Decision: dec-local-git"], { cwd: gitRepoDir });
      const attributedSha7 = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: gitRepoDir, encoding: "utf8" }).trim();

      const fakeOrcaBin = join(tmpDir, "fake-orca.mjs");
      const fakeStateFile = join(tmpDir, "fake-orca-state.json");
      if (process.platform !== "win32") {
        writeFileSync(
          fakeOrcaBin,
          `#!${process.execPath}
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const statePath = ${JSON.stringify(fakeStateFile)};
const load = () => (existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { sent: [] });
const save = (s) => writeFileSync(statePath, JSON.stringify(s));
if (args[0] === "worktree" && args[1] === "list") {
  console.log(JSON.stringify({ ok: true, result: { worktrees: [{ id: "wt-1", path: "/srv/app", name: "app" }] } }));
} else if (args[0] === "terminal" && args[1] === "create") {
  save({ sent: [] });
  console.log(JSON.stringify({ ok: true, result: { terminal: { handle: "term-inst-1" } } }));
} else if (args[0] === "terminal" && args[1] === "send") {
  const s = load();
  const idx = args.indexOf("--text");
  if (idx >= 0 && args[idx + 1]) s.sent.push(args[idx + 1]);
  save(s);
  console.log(JSON.stringify({ ok: true }));
} else if (args[0] === "terminal" && args[1] === "read") {
  const s = load();
  const lines = ["@@OG-INSTALL-READY"];
  if (s.sent.join("").includes("@@OG-PAYLOAD-END")) lines.push("@@OG-INSTALL-OK");
  console.log(JSON.stringify({ ok: true, result: { terminal: { tail: lines, nextCursor: lines.length } } }));
} else {
  console.log(JSON.stringify({ ok: true }));
}
`,
          { encoding: "utf8", mode: 0o755 },
        );
        chmodSync(fakeOrcaBin, 0o755);
      }

      const dbPath = join(tmpDir, "v1.sqlite");
      const store = new SqliteV1Store(dbPath);
      const nowIso = "2026-12-10T10:00:00.000Z";
      for (const [caseId, wt, sha] of [
        ["dec-local-1", "/repo", null],
        ["dec-local-2", "/repo", null],
        ["dec-local-cmd", "/repo", null],
        ["dec-local-git", gitRepoDir, baseSha],
      ] as const) {
        store.upsertCase({
          caseId,
          role: "oracle",
          kind: "decide",
          repo: caseId === "dec-local-git" ? "" : "/repo",
          branch: "main",
          worktreePath: wt,
          status: "decided",
          round: 1,
          baseSha: sha,
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      store.upsertDelegationDecision({
        caseId: "dec-local-1",
        leaseId: null,
        route: "auto_decide",
        optionId: "opt_a",
        confidence: "high",
        rationale: "reversible local change",
        compensationJson: JSON.stringify({
          kind: "manual_steps",
          summary: "Revert config manually",
          command: "git checkout -- README.md",
        }),
        reviewStatus: "pending",
        reviewedAt: null,
        createdAt: nowIso,
      });
      store.upsertDelegationDecision({
        caseId: "dec-local-2",
        leaseId: null,
        route: "auto_decide",
        optionId: "opt_b",
        confidence: "high",
        rationale: "manual rollback steps",
        compensationJson: JSON.stringify({
          kind: "manual_steps",
          summary: "Revert config manually",
        }),
        reviewStatus: "pending",
        reviewedAt: null,
        createdAt: nowIso,
      });
      store.upsertDelegationDecision({
        caseId: "dec-local-cmd",
        leaseId: null,
        route: "auto_decide",
        optionId: "opt_c",
        confidence: "high",
        rationale: "command with distinct summary",
        compensationJson: JSON.stringify({
          kind: "command",
          summary: "Restore feature toggle file",
          command: "git checkout -- config/flags.json",
        }),
        reviewStatus: "pending",
        reviewedAt: null,
        createdAt: nowIso,
      });
      store.upsertDelegationDecision({
        caseId: "dec-local-git",
        leaseId: null,
        route: "auto_decide",
        optionId: "opt_git",
        confidence: "high",
        rationale: "attributed commit rollback",
        compensationJson: JSON.stringify({
          kind: "git_revert",
          summary: "Revert attributed flag toggle commit",
          base_sha: baseSha,
        }),
        reviewStatus: "pending",
        reviewedAt: null,
        createdAt: nowIso,
      });
      store.close();

      const cliManual = handleDecideReview(parseCliArgs(["decide-review", "dec-local-2", "--rollback"]), { cwd: tmpDir, v1DbPath: dbPath });
      expect(cliManual.exitCode).toBe(3);
      expect(cliManual.plainText).toContain("Model-generated commands or manual steps are never executed directly in a shell");
      expect(cliManual.plainText).not.toMatch(/[\u4e00-\u9fff]/);

      const storage = new Map<string, unknown>();
      const handlers = new Map<string, (req?: unknown) => Promise<unknown> | unknown>();
      const api: OrcaWorkerApi = {
        api: { major: 1, minor: 10 },
        log: () => {},
        host: {
          has: (m) => m === "statusBar.update" || m === "workspace.list" || m === "workspace.readContext",
          call: async (method) => (method === "workspace.list" ? { workspaces: [] } : method === "workspace.readContext" ? null : { ok: true }),
        },
        panels: {
          handle: (method, fn) => { handlers.set(method, fn as (req?: unknown) => Promise<unknown> | unknown); },
          post: () => {},
        },
        hooks: { on: () => {} },
        events: { on: () => {} },
        storage: {
          get: async (k) => storage.get(k) ?? null,
          set: async (k, v) => { storage.set(k, v); },
        },
      };

      let guidanceAgents: unknown[] = [];
      const runRemote = vi.fn(async (_env: string, args: readonly string[]) => {
        if (args[0] === "decide-review") {
          const caseId = args[1] ?? "dec-remote";
          if (args.includes("--accept")) {
            if (caseId === "dec-remote-dup") {
              return { ok: true, output: { schema_version: 1 as const, ok: true, command: "decide-review", protocol_version: 1, data: { caseId, reviewStatus: "accepted", alreadyAccepted: true } } };
            }
            return { ok: true, output: { schema_version: 1 as const, ok: true, command: "decide-review", protocol_version: 1, data: { caseId, reviewStatus: "accepted", decision: { optionId: "opt_r1" } } } };
          }
          if (caseId === "dec-remote-manual") {
            return {
              ok: false,
              output: {
                schema_version: 1 as const,
                ok: true,
                command: "decide-review",
                protocol_version: 1,
                data: {
                  caseId,
                  executed: false,
                  manualRequired: true,
                  reason: "Model-generated commands or manual steps are never executed directly in a shell",
                  compensation: { kind: "command", summary: "Revert remote change", command: "git revert abc1234" },
                  nextCommand: "owlgate decide-review dec-remote-manual --rollback --confirm-manual",
                },
              },
            };
          }
          if (caseId === "dec-remote-exec") {
            return {
              ok: true,
              output: {
                schema_version: 1 as const,
                ok: true,
                command: "decide-review",
                protocol_version: 1,
                data: { caseId, reviewStatus: "rolled_back", executed: true, revertedCommits: ["deadbeef123456"] },
              },
            };
          }
          return {
            ok: true,
            output: {
              schema_version: 1 as const,
              ok: true,
              command: "decide-review",
              protocol_version: 1,
              data: { caseId, alreadyRolledBack: true },
            },
          };
        }
        if (args[0] === "guidance" && args[1] === "install") {
          return {
            ok: true,
            output: {
              schema_version: 1 as const,
              ok: true,
              command: "guidance",
              protocol_version: 1,
              data: {
                enabled: true,
                agents: guidanceAgents,
                codexTrust: {
                  state: "granted",
                  configPath: "/home/dev/.codex/config.toml",
                  confirmed: ["session_start"],
                  disabled: ["user_prompt_submit"],
                  unresolved: [],
                  persistedOnly: [],
                },
              },
            },
          };
        }
        return {
          ok: true,
          output: {
            schema_version: 1 as const,
            ok: true,
            command: args[0] ?? "status",
            protocol_version: 1,
            data: { cliVersion: "3.2.2", presence: "online", paused: false, pipelines: [] },
          },
        };
      });

      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({
          hosts: [
            { hostId: "local", label: "Local", kind: "local" },
            { hostId: "env:Gcp", label: "Gcp", kind: "environment", envName: "Gcp" },
          ],
        }),
        remoteOps: {
          runRemote,
          listRepos: async () => [],
          orcaBin: fakeOrcaBin,
        },
      })(api);

      const pauseZh = (await handlers.get("v1.pause.set")!({ hostId: "local", paused: true, locale: "zh-CN" })) as { ok: boolean; message?: string };
      expect(pauseZh.ok).toBe(true);
      expect(pauseZh.message).toBe("已暂停，不会开始新的审查和 Oracle");
      const pauseEn = (await handlers.get("v1.pause.set")!({ hostId: "local", paused: false, locale: "en" })) as { ok: boolean; message?: string };
      expect(pauseEn.ok).toBe(true);
      expect(pauseEn.message).toBe("Resumed. New reviews and Oracle runs can start");

      const localAcceptZh = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "local",
        caseId: "dec-local-1",
        action: "accept",
        locale: "zh-CN",
      })) as { ok: boolean; message?: string };
      expect(localAcceptZh.ok).toBe(true);
      expect(localAcceptZh.message).toBe("已采纳 dec-local-1（opt_a）");

      const localAcceptRepeatEn = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "local",
        caseId: "dec-local-1",
        action: "accept",
        locale: "en",
      })) as { ok: boolean; message?: string };
      expect(localAcceptRepeatEn.ok).toBe(true);
      expect(localAcceptRepeatEn.message).toBe("Decision dec-local-1 is already accepted; no action needed");

      const localAcceptRepeatZh = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "local",
        caseId: "dec-local-1",
        action: "accept",
        locale: "zh-CN",
      })) as { ok: boolean; message?: string };
      expect(localAcceptRepeatZh.ok).toBe(true);
      expect(localAcceptRepeatZh.message).toBe("决策 dec-local-1 已采纳，无需重复操作");

      const localManualZh = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "local",
        caseId: "dec-local-2",
        action: "rollback",
        locale: "zh-CN",
      })) as { ok: boolean; error?: string; manualRequired?: boolean };
      expect(localManualZh.ok).toBe(false);
      expect(localManualZh.manualRequired).toBe(true);
      expect(localManualZh.error).toContain("需人工执行回滚");
      expect(localManualZh.error).toContain("不会在 Shell 中直接执行模型生成的命令或人工步骤");
      expect(localManualZh.error).not.toContain("Model-generated commands");
      expect(localManualZh.error).toContain("Revert config manually");
      expect(localManualZh.error).toContain("owlgate decide-review dec-local-2 --rollback --confirm-manual");

      const localCmdEn = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "local",
        caseId: "dec-local-cmd",
        action: "rollback",
        locale: "en",
      })) as { ok: boolean; error?: string; manualRequired?: boolean };
      expect(localCmdEn.ok).toBe(false);
      expect(localCmdEn.manualRequired).toBe(true);
      expect(localCmdEn.error).toContain("Restore feature toggle file");
      expect(localCmdEn.error).toContain("git checkout -- config/flags.json");
      expect(localCmdEn.error).not.toMatch(/[\u4e00-\u9fff]/);

      const localCmdZh = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "local",
        caseId: "dec-local-cmd",
        action: "rollback",
        locale: "zh-CN",
      })) as { ok: boolean; error?: string; manualRequired?: boolean };
      expect(localCmdZh.ok).toBe(false);
      expect(localCmdZh.error).toContain("Restore feature toggle file");
      expect(localCmdZh.error).toContain("git checkout -- config/flags.json");
      expect(localCmdZh.error).toContain("不会在 Shell 中直接执行模型生成的命令或人工步骤");

      const localGitRollbackZh = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "local",
        caseId: "dec-local-git",
        action: "rollback",
        locale: "zh-CN",
      })) as { ok: boolean; message?: string };
      expect(localGitRollbackZh.ok).toBe(true);
      expect(localGitRollbackZh.message).toContain("dec-local-git");
      expect(localGitRollbackZh.message).toContain(attributedSha7);
      expect(localGitRollbackZh.message).toContain("已回滚提交");

      const localGitRepeatEn = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "local",
        caseId: "dec-local-git",
        action: "rollback",
        locale: "en",
      })) as { ok: boolean; message?: string; alreadyRolledBack?: boolean };
      expect(localGitRepeatEn.ok).toBe(true);
      expect(localGitRepeatEn.alreadyRolledBack).toBe(true);
      expect(localGitRepeatEn.message).toContain("dec-local-git");
      expect(localGitRepeatEn.message).toContain("already rolled back");

      const pairedAcceptEn = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "env:Gcp",
        caseId: "dec-remote-1",
        action: "accept",
        locale: "en",
      })) as { ok: boolean; message?: string };
      expect(pairedAcceptEn.ok).toBe(true);
      expect(pairedAcceptEn.message).toBe("Accepted dec-remote-1 (opt_r1)");

      const pairedAcceptDupZh = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "env:Gcp",
        caseId: "dec-remote-dup",
        action: "accept",
        locale: "zh-CN",
      })) as { ok: boolean; message?: string };
      expect(pairedAcceptDupZh.ok).toBe(true);
      expect(pairedAcceptDupZh.message).toBe("决策 dec-remote-dup 已采纳，无需重复操作");

      const pairedExecEn = await reviewRemoteDelegationDecision("Gcp", "dec-remote-exec", "rollback", { runRemote, locale: "en" });
      expect(pairedExecEn.ok).toBe(true);
      expect(pairedExecEn.message).toBe("Rolled back dec-remote-exec (reverted commit(s): deadbee)");

      const pairedAlreadyZh = await reviewRemoteDelegationDecision("Gcp", "dec-remote-done", "rollback", { runRemote, locale: "zh-CN" });
      expect(pairedAlreadyZh.ok).toBe(true);
      expect(pairedAlreadyZh.alreadyRolledBack).toBe(true);
      expect(pairedAlreadyZh.message).toContain("dec-remote-done");
      expect(pairedAlreadyZh.message).toContain("已回滚");

      const pairedManualZh = await reviewRemoteDelegationDecision("Gcp", "dec-remote-manual", "rollback", { runRemote, locale: "zh-CN" });
      expect(pairedManualZh.ok).toBe(false);
      expect(pairedManualZh.manualRequired).toBe(true);
      expect(pairedManualZh.error).toContain("需人工执行回滚");
      expect(pairedManualZh.error).toContain("不会在 Shell 中直接执行模型生成的命令或人工步骤");
      expect(pairedManualZh.error).not.toContain("Model-generated commands");
      expect(pairedManualZh.error).toContain("Revert remote change");
      expect(pairedManualZh.error).toContain("git revert abc1234");
      expect(pairedManualZh.error).toContain("owlgate decide-review dec-remote-manual --rollback --confirm-manual");

      const conflictZh = formatDecisionReviewOutcome(
        "dec-conflict",
        "rollback",
        {
          manualRequired: true,
          executed: false,
          reason: "Automatic revert of attributed commit(s) (abc1234) hit a conflict and was aborted: CONFLICT (content): Merge conflict in app.ts",
          compensation: { kind: "git_revert", summary: "Revert app.ts change" },
        },
        "zh-CN",
      );
      expect(conflictZh?.error).toContain("自动回滚归因提交（abc1234）时发生冲突并已中止");
      expect(conflictZh?.error).toContain("CONFLICT (content): Merge conflict in app.ts");
      expect(conflictZh?.error).toContain("Revert app.ts change");

      if (process.platform !== "win32") {
        const installEn = (await handlers.get("v1.installCli")!({ hostId: "env:Gcp", locale: "en" })) as { ok: boolean; message?: string };
        expect(installEn.ok).toBe(true);
        expect(installEn.message).toContain("Gcp");
        expect(installEn.message).toContain(`v${PLUGIN_VERSION}`);
        expect(installEn.message).toContain("CLI synced to bundled");
        expect(installEn.message).not.toMatch(/[\u4e00-\u9fff]/);

        const installZh = (await handlers.get("v1.installCli")!({ hostId: "env:Gcp", locale: "zh-CN" })) as { ok: boolean; message?: string };
        expect(installZh.ok).toBe(true);
        expect(installZh.message).toContain("Gcp");
        expect(installZh.message).toContain(`v${PLUGIN_VERSION}`);
        expect(installZh.message).toContain("CLI 已同步为插件内置版本");
      } else {
        const installEn = (await handlers.get("v1.installCli")!({ hostId: "env:Gcp", locale: "en" })) as { ok: boolean; error?: string };
        expect(installEn.ok).toBe(false);
        expect(installEn.error).toContain("No usable workspace found on Gcp");
        const installZh = (await handlers.get("v1.installCli")!({ hostId: "env:Gcp", locale: "zh-CN" })) as { ok: boolean; error?: string };
        expect(installZh.ok).toBe(false);
        expect(installZh.error).toContain("主机 Gcp 上未找到可用工作区");
      }

      const guidanceEn = (await handlers.get("v1.guidance.action")!({
        hostId: "env:Gcp",
        action: "install",
        agent: "codex",
        locale: "en",
      })) as { ok: boolean; message?: string };
      expect(guidanceEn.ok).toBe(true);
      expect(guidanceEn.message).toContain("codex");
      expect(guidanceEn.message).toContain("/home/dev/.codex/config.toml");
      expect(guidanceEn.message).toContain("user_prompt_submit");
      expect(guidanceEn.message).not.toMatch(/[\u4e00-\u9fff]/);

      const guidanceZh = (await handlers.get("v1.guidance.action")!({
        hostId: "env:Gcp",
        action: "install",
        agent: "codex",
        locale: "zh-CN",
      })) as { ok: boolean; message?: string };
      expect(guidanceZh.ok).toBe(true);
      expect(guidanceZh.message).toContain("Codex 钩子已自动信任");
      expect(guidanceZh.message).toContain("/home/dev/.codex/config.toml");
      expect(guidanceZh.message).toContain("user_prompt_submit");

      const codexAgent = { id: "codex", name: "Codex", supported: true, state: "active", reason: "", actionHint: null, configPaths: [] };
      const installMessage = async (locale: string) =>
        ((await handlers.get("v1.guidance.action")!({ hostId: "env:Gcp", action: "install", agent: "codex", locale })) as { message?: string }).message;
      guidanceAgents = [codexAgent];
      expect(await installMessage("en")).toContain("Session reminders installed. Upgrade the CLI");
      expect(await installMessage("zh-CN")).toContain("已安装会话提醒。升级该主机的 CLI");
      guidanceAgents = [{ ...codexAgent, skill: { state: "ready", path: "/home/dev/.agents/skills/owlgate" } }];
      expect(await installMessage("zh-CN")).toContain("已完成 codex 接入");

      const cliCodexLines = formatCodexTrustReceipt({
        state: "granted",
        configPath: "/home/dev/.codex/config.toml",
        confirmed: ["session_start"],
        disabled: [],
        unresolved: [],
        persistedOnly: [],
      });
      expect(cliCodexLines[0]).toContain("Codex hooks auto-trusted");
      expect(cliCodexLines[0]).not.toMatch(/[\u4e00-\u9fff]/);

      const fakeRunJson = vi.fn(async (_bin: string, args: readonly string[]) => {
        if (args[0] === "terminal" && args[1] === "create") return { ok: false, error: "PTY limit reached" };
        if (args[0] === "worktree" && args[1] === "activate") return { ok: true, result: { hostWindow: "win-1" } };
        return { ok: true, result: { terminals: [] } };
      });
      const jumpEn = await jumpPairedEnvViaCli(
        "Gcp",
        { worktreePath: "/srv/repo", agent: "codex", sessionId: "sess-1", running: false, allowResume: true },
        { runJson: fakeRunJson, locale: "en" },
      );
      expect(jumpEn.ok).toBe(true);
      expect(jumpEn.mode).toBe("workspace_focused");
      expect(jumpEn.message).toContain("Gcp");
      expect(jumpEn.message).toContain("PTY limit reached");
      expect(jumpEn.message).not.toMatch(/[\u4e00-\u9fff]/);

      const jumpZh = await jumpPairedEnvViaCli(
        "Gcp",
        { worktreePath: "/srv/repo", agent: "codex", sessionId: "sess-1", running: false, allowResume: true },
        { runJson: fakeRunJson, locale: "zh-CN" },
      );
      expect(jumpZh.ok).toBe(true);
      expect(jumpZh.mode).toBe("workspace_focused");
      expect(jumpZh.message).toContain("Gcp");
      expect(jumpZh.message).toContain("PTY limit reached");
      expect(jumpZh.message).toContain("工作区");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("emits Orca desktop gate notifications in the saved worker locale while keeping CLI review gate English-only (F2)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f2-i18n-"));
    const prevGlobalEnv = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    try {
      const repoDir = join(tmpDir, "repo");
      mkdirSync(repoDir, { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repoDir });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
      writeFileSync(join(repoDir, "app.ts"), "export const v = 1;\n", "utf8");
      execFileSync("git", ["add", "app.ts"], { cwd: repoDir });
      execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repoDir });

      const globalPolicyPath = join(tmpDir, "global-policy.yaml");
      writeFileSync(
        globalPolicyPath,
        [
          "version: 1",
          "roles:",
          "  oracle: [{ agent: claude, model: claude-opus-4-6, effort: high }]",
          "  reviewer: [{ agent: codex, model: gpt-5-codex, effort: high }]",
          "rules:",
          "  - when:",
          "      risk: L2",
          "    then:",
          "      action: human",
          "  - default: true",
          "    then:",
          "      action: skip",
        ].join("\n") + "\n",
        "utf8",
      );
      process.env["OWLGATE_GLOBAL_POLICY_PATH"] = globalPolicyPath;

      const cliGate = evaluateLocalReviewGate({ repoRoot: repoDir, event: "push", v1DbPath: join(tmpDir, "cli.sqlite") });
      expect(cliGate.notifyTitle).toBeDefined();
      expect(cliGate.notifyTitle).not.toMatch(/[\u4e00-\u9fff]/);
      expect(cliGate.notifyBody).not.toMatch(/[\u4e00-\u9fff]/);
      expect(cliGate.notifyItems?.some((i) => i.kind === "relaxed_layer" && i.layer === "global")).toBe(true);

      const storage = new Map<string, unknown>();
      const handlers = new Map<string, (req?: unknown) => Promise<unknown> | unknown>();
      const hookCallbacks: Array<(event: OrcaToolBeforeEvent) => unknown> = [];
      const notifications: Array<{ title: string; body: string }> = [];

      const api: OrcaWorkerApi = {
        api: { major: 1, minor: 10 },
        log: () => {},
        host: {
          has: (m) => m === "notifications.show" || m === "statusBar.update" || m === "workspace.list" || m === "workspace.readContext",
          call: async (method, params) => {
            if (method === "notifications.show" && params) {
              notifications.push({ title: String(params["title"] ?? ""), body: String(params["body"] ?? "") });
            }
            if (method === "workspace.list") return { workspaces: [] };
            if (method === "workspace.readContext") return null;
            return { ok: true };
          },
        },
        panels: {
          handle: (method, fn) => { handlers.set(method, fn as (req?: unknown) => Promise<unknown> | unknown); },
          post: () => {},
        },
        hooks: {
          on: (name, fn) => {
            if (name === "agent.tool.before") hookCallbacks.push(fn as (event: OrcaToolBeforeEvent) => unknown);
          },
        },
        events: { on: () => {} },
        storage: {
          get: async (k) => storage.get(k) ?? null,
          set: async (k, v) => { storage.set(k, v); },
        },
      };

      createPluginWorker({
        v1DbPath: join(tmpDir, "worker.sqlite"),
        discoverHosts: async () => ({ hosts: [{ hostId: "local", label: "Local", kind: "local" }] }),
      })(api);

      const hookEvent: OrcaToolBeforeEvent = {
        tool: "shell",
        command: "git push origin main",
        input: { cwd: repoDir, command: "git push origin main" },
      };

      await handlers.get("v1.setLocale")!({ preference: "en", locale: "en" });
      hookCallbacks[0]!(hookEvent);
      await flush();
      expect(notifications.length).toBe(1);
      expect(notifications[0]!.title).not.toMatch(/[\u4e00-\u9fff]/);
      expect(notifications[0]!.body).toContain(globalPolicyPath);
      expect(notifications[0]!.body).not.toMatch(/[\u4e00-\u9fff]/);

      await handlers.get("v1.setLocale")!({ preference: "zh-CN", locale: "zh-CN" });
      hookCallbacks[0]!(hookEvent);
      await flush();
      expect(notifications.length).toBe(2);
      expect(notifications[1]!.title).toContain("仅提醒");
      expect(notifications[1]!.body).toContain("还没有通过审查");
      expect(notifications[1]!.body).toContain(globalPolicyPath);
      expect(notifications[1]!.body).toContain("门禁放宽：新增或扩大了 skip 跳过规则");
      expect(notifications[1]!.body).not.toContain("gate-relaxation: skip rule added or broadened");

      const conflictGlobalPath = join(tmpDir, "global-conflict.yaml");
      writeFileSync(
        conflictGlobalPath,
        [
          "version: 1",
          "delegation:",
          "  enabled: false",
        ].join("\n") + "\n",
        "utf8",
      );
      const repoPolicyDir = join(repoDir, ".owlgate");
      mkdirSync(repoPolicyDir, { recursive: true });
      const repoPolicyPath = join(repoPolicyDir, "policy.yaml");
      writeFileSync(
        repoPolicyPath,
        [
          "version: 1",
          "delegation:",
          "  enabled: true",
        ].join("\n") + "\n",
        "utf8",
      );
      process.env["OWLGATE_GLOBAL_POLICY_PATH"] = conflictGlobalPath;

      const cliConflict = evaluateLocalReviewGate({ repoRoot: repoDir, event: "push", v1DbPath: join(tmpDir, "cli-conflict.sqlite") });
      expect(cliConflict.notifyTitle).toContain("Repo delegation override conflicts with global policy");
      expect(cliConflict.notifyTitle).not.toMatch(/[\u4e00-\u9fff]/);
      expect(cliConflict.notifyBody).toContain("cannot relax global delegation boundary");
      expect(cliConflict.notifyBody).not.toMatch(/[\u4e00-\u9fff]/);

      hookCallbacks[0]!(hookEvent);
      await flush();
      expect(notifications.length).toBe(3);
      expect(notifications[2]!.title).toContain("仅提醒");
      expect(notifications[2]!.body).toContain(repoPolicyPath);
      expect(notifications[2]!.body).toContain("不得放宽全局托管边界");
      expect(notifications[2]!.body).toContain("重新开启了 delegation.enabled");
      expect(notifications[2]!.body).not.toContain("cannot relax global delegation boundary");
      expect(notifications[2]!.body).not.toContain("gate-relaxation:");

      const multi = formatGateNotification(
        {
          notifyItems: [
            { kind: "invalid_layer", layer: "global", path: "/g.yaml", error: "Global policy /g.yaml cannot remove the L2 human escalation rule (INV-18)." },
            { kind: "relaxed_layer", layer: "primary_repo", path: "/p.yaml", relaxations: ["gate-relaxation: cross_family.reviewer weakened (require_cross -> any)"] },
            { kind: "delegation_conflict", blocking: true, error: "Repo policy /r.yaml cannot relax global delegation boundary: gate-relaxation: delegation.allowed_paths broadened beyond baseline" },
          ],
        },
        "zh-CN",
      );
      expect(multi?.title).toContain("多层");
      expect(multi?.body).toContain("全局策略 /g.yaml 不得移除 L2 人工审批规则（INV-18）");
      expect(multi?.body).toContain("owlgate config show");
      expect(multi?.body).toContain("cross_family.reviewer 约束弱化（require_cross -> any）");
      expect(multi?.body).toContain("仓库策略 /r.yaml 不得放宽全局托管边界");
      expect(multi?.body).toContain("delegation.allowed_paths 范围超出了基线限制");
      expect(multi?.body).not.toContain("cannot remove the L2");
      expect(multi?.body).not.toContain("gate-relaxation:");

      const invalidYamlZh = formatGateNotification(
        {
          notifyItems: [
            { kind: "invalid_policy_allow", error: "Invalid YAML syntax in /repo/.owlgate/policy.yaml: bad indentation of a mapping entry", includeTestHint: true },
          ],
        },
        "zh-CN",
      );
      expect(invalidYamlZh?.title).toContain("策略配置无效");
      expect(invalidYamlZh?.body).toContain("策略文件 /repo/.owlgate/policy.yaml 的 YAML 语法无效：bad indentation of a mapping entry");
      expect(invalidYamlZh?.body).toContain("owlgate policy test");

      const carryCombinedZh = formatGateNotification(
        {
          notifyItems: [
            { kind: "clean_sync_carry_forward", caseId: "rev-1234", sha7: "abc1234" },
            { kind: "relaxed_layer", layer: "global", path: "/g.yaml", relaxations: ["gate-relaxation: skip rule added or broadened"] },
          ],
        },
        "zh-CN",
      );
      expect(carryCombinedZh?.title).toContain("abc1234");
      expect(carryCombinedZh?.body).toContain("rev-1234");
      expect(carryCombinedZh?.body).toContain("门禁放宽：新增或扩大了 skip 跳过规则");
      expect(carryCombinedZh?.body).not.toContain("gate-relaxation:");

      const carryEn = formatGateNotification(
        { notifyItems: [{ kind: "clean_sync_carry_forward", caseId: "rev-1234", sha7: "abc1234" }] },
        "en",
      );
      expect(carryEn?.title).toContain("abc1234");
      expect(carryEn?.body).toContain("rev-1234");
      expect(carryEn?.body).not.toMatch(/[\u4e00-\u9fff]/);
    } finally {
      if (prevGlobalEnv === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobalEnv;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("emits and preserves structured delegation and guidance reason/hint codes end-to-end while keeping legacy raw fallback (F3)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f3-i18n-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const store = new SqliteV1Store(dbPath);
      const nowMs = Date.parse("2026-12-10T10:00:00.000Z");
      store.grantDelegationLease({
        leaseId: "lease-42",
        scopeType: "global",
        repo: null,
        maxDecisions: 10,
        usedDecisions: 3,
        grantedAt: new Date(nowMs - 60_000).toISOString(),
        expiresAt: new Date(nowMs + 3_600_000).toISOString(),
        revokedAt: null,
      });

      const policy: OwlGatePolicy = {
        version: 1,
        roles: { oracle: [], reviewer: [] },
        rules: [{ default: true, then: { action: "review" } }],
      };

      const syncView = syncAndResolveDelegationSync({ store, policy, nowMs });
      const asyncView = await syncAndResolveDelegation({ store, policy, nowMs, runScript: false });
      store.close();

      for (const view of [syncView, asyncView]) {
        expect(view.reasonCode).toBe("lease_active");
        expect(view.reasonParams).toEqual({ leaseId: "lease-42", remaining: 7, max: 10 });
        expect(formatDelegationReason(view, "en")).toContain("lease-42");
        expect(formatDelegationReason(view, "en")).toContain("7/10");
        expect(formatDelegationReason(view, "zh-CN")).toContain("lease-42");
        expect(formatDelegationReason(view, "zh-CN")).toContain("7/10");
        expect(formatDelegationReason(view, "zh-CN")).toContain("托管中");
      }

      const partialAgent = summarizeAgentGuidanceStatus({
        id: "antigravity",
        name: "Antigravity",
        guidanceEnabled: true,
        configPaths: [
          { path: "/a", installed: true },
          { path: "/b", installed: false },
        ],
      });
      expect(partialAgent.reasonCode).toBe("partial");
      expect(partialAgent.reasonParams).toEqual({ installed: 1, total: 2 });
      expect(partialAgent.actionHintCode).toBe("partial");
      expect(partialAgent.actionHintParams).toEqual({ id: "antigravity" });
      expect(formatGuidanceAgentReason(partialAgent, "en")).toContain("1/2");
      expect(formatGuidanceAgentReason(partialAgent, "zh-CN")).toContain("1/2");
      expect(formatGuidanceAgentActionHint(partialAgent, "en")).toContain("owlgate guidance install --agent antigravity");
      expect(formatGuidanceAgentActionHint(partialAgent, "zh-CN")).toContain("owlgate guidance install --agent antigravity");

      const modernRunRemote = vi.fn(async (_env: string, args: readonly string[]) => {
        if (args[0] === "guidance") {
          return {
            ok: true,
            output: {
              schema_version: 1 as const,
              ok: true,
              command: "guidance",
              protocol_version: 1,
              data: {
                enabled: true,
                agents: [
                  {
                    id: "codex",
                    name: "Codex",
                    supported: true,
                    state: "needs_trust",
                    reason: "Installed, awaiting Codex hook trust",
                    reasonCode: "needs_trust",
                    actionHint: "Run /hooks in Codex",
                    actionHintCode: "needs_trust",
                    configPaths: [{ path: "/c", installed: true, trusted: false }],
                  },
                ],
              },
            },
          };
        }
        return {
          ok: true,
          output: {
            schema_version: 1 as const,
            ok: true,
            command: "status",
            protocol_version: 1,
            data: {
              cliVersion: "3.2.2",
              presence: "resting",
              paused: false,
              pipelines: [],
              delegation: {
                presence: "resting",
                route: "lease",
                reason: "Active lease lease-99 (remaining budget 4/5)",
                reasonCode: "lease_active",
                reasonParams: { leaseId: "lease-99", remaining: 4, max: 5 },
                allowOracleDecide: true,
                enabled: true,
                activeLease: {
                  leaseId: "lease-99",
                  scopeType: "global",
                  repo: null,
                  maxDecisions: 5,
                  usedDecisions: 1,
                  grantedAt: "2026-12-10T00:00:00.000Z",
                  expiresAt: "2026-12-10T08:00:00.000Z",
                },
              },
            },
          },
        };
      });

      const snap = await buildPairedEnvSnapshot("Gcp", {
        hostId: "env:Gcp",
        hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
        repoRoot: null,
        ops: { runRemote: modernRunRemote, listRepos: async () => [] },
      });
      expect(snap.delegation?.reasonCode).toBe("lease_active");
      expect(snap.delegation?.reasonParams).toEqual({ leaseId: "lease-99", remaining: 4, max: 5 });
      expect(formatDelegationReason(snap.delegation!, "zh-CN")).toContain("lease-99");
      expect(formatDelegationReason(snap.delegation!, "zh-CN")).toContain("4/5");

      const remoteGuidance = await loadRemoteGuidanceStatus("Gcp", { runRemote: modernRunRemote });
      expect(remoteGuidance.ok).toBe(true);
      const codexAg = remoteGuidance.status!.agents[0]!;
      expect(codexAg.reasonCode).toBe("needs_trust");
      expect(codexAg.actionHintCode).toBe("needs_trust");
      expect(formatGuidanceAgentReason(codexAg, "zh-CN")).toContain("等待用户首次确认信任");
      expect(formatGuidanceAgentActionHint(codexAg, "zh-CN")).toContain("/hooks");

      const legacyDelegation = {
        reason: "Custom legacy remote delegation message #77",
      };
      expect(formatDelegationReason(legacyDelegation, "zh-CN")).toBe("Custom legacy remote delegation message #77");
      expect(formatDelegationReason(legacyDelegation, "en")).toBe("Custom legacy remote delegation message #77");

      const legacyGuidanceAgent = {
        id: "codex",
        state: "needs_trust" as const,
        reason: "Legacy host specific trust notice",
        actionHint: "Run legacy /hooks approval on old remote CLI",
        configPaths: [],
      };
      expect(formatGuidanceAgentReason(legacyGuidanceAgent, "zh-CN")).toBe("Legacy host specific trust notice");
      expect(formatGuidanceAgentActionHint(legacyGuidanceAgent, "zh-CN")).toBe("Run legacy /hooks approval on old remote CLI");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces design-system §8 status words, terminology unification, static m.<key> coverage, and 360px single-line label length", () => {
    const repoRoot = resolve(import.meta.dirname, "../..");
    const en = JSON.parse(readFileSync(join(repoRoot, "messages/en.json"), "utf8")) as Record<string, string>;
    const zh = JSON.parse(readFileSync(join(repoRoot, "messages/zh-CN.json"), "utf8")) as Record<string, string>;
    const keys = Object.keys(en).filter((k) => k !== "$schema").sort();

    const DESIGN_SYSTEM_STATUS_WHITELIST: Readonly<Record<string, readonly [string, string]>> = {
      status_approve: ["Approve", "批准"],
      status_block: ["Block", "拦截"],
      status_decided: ["Decided", "已决策"],
      status_decided_opt: ["Chose {option}", "选 {option}"],
      status_error: ["Error", "出错"],
      status_human: ["Human", "需人工"],
      status_idle: ["No runs", "无记录"],
      status_not_worth: ["Not worth it", "不值得做"],
      status_pass: ["Pass", "放行"],
      status_revise: ["Revise", "打回"],
      status_ruled: ["Ruled", "已裁决"],
      status_running: ["Running", "进行中"],
      status_unconfirmed: ["Unconfirmed", "状态未确认"],
      status_skipped: ["Skipped", "跳过"],
      status_tampered: ["Tampered", "被篡改"],
    };
    for (const [k, [expectedEn, expectedZh]] of Object.entries(DESIGN_SYSTEM_STATUS_WHITELIST)) {
      expect(en[k], `${k} (en)`).toBe(expectedEn);
      expect(zh[k], `${k} (zh-CN)`).toBe(expectedZh);
    }
    for (const k of keys.filter((key) => key.startsWith("status_"))) {
      expect(Object.prototype.hasOwnProperty.call(DESIGN_SYSTEM_STATUS_WHITELIST, k), `unlisted status key ${k}`).toBe(true);
    }

    const DESIGN_SYSTEM_STEP_WHITELIST: Readonly<Record<string, readonly [string, string]>> = {
      step_arbitrate: ["Arbitrate", "仲裁"],
      step_decide: ["Decide", "决策"],
      step_plan: ["Plan", "方案"],
      step_review: ["Review R{round}", "审查 R{round}"],
    };
    for (const [k, [expectedEn, expectedZh]] of Object.entries(DESIGN_SYSTEM_STEP_WHITELIST)) {
      expect(en[k], `${k} (en)`).toBe(expectedEn);
      expect(zh[k], `${k} (zh-CN)`).toBe(expectedZh);
    }

    const collectPluginSourceFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const name of readdirSync(dir).sort()) {
        if (name === "generated") continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) out.push(...collectPluginSourceFiles(full));
        else if (/\.(?:ts|tsx)$/.test(name)) out.push(full);
      }
      return out;
    };
    const pluginSources = collectPluginSourceFiles(join(repoRoot, "src/apps/plugin"));
    const referencedKeys = new Set<string>();
    for (const file of pluginSources) {
      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(/\bm\.([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
        if (match[1]) referencedKeys.add(match[1]);
      }
    }
    const deadKeys = keys.filter((k) => !referencedKeys.has(k));
    expect(deadKeys, "unreferenced message keys (every key must have a static m.<key> reference)").toEqual([]);

    const BANNED_CATALOG_JARGON: readonly RegExp[] = [
      /\bcaseId\b/,
      /\bcase_id\b/,
      /\bbase_sha\b/,
      /\bPEP\b/,
      /\bUpheld\b/,
      /\bRubric slug\b/i,
      /policy\/l2-rules\.yaml/,
    ];
    const BANNED_BARE_STATE_COPY = /^(?:暂无记录|No logs yet|读取中…|Loading…)[。.…]?$/;
    const WORKTREE_REFERENT_ZH_KEYS = [
      "scope_worktree",
      "timeline_host_subtitle",
      "timeline_project_subtitle",
      "worker_config_missing_repo",
      "worker_config_missing_repo_save",
      "worker_decision_reason_worktree_unverified",
    ] as const;

    const violations: string[] = [];
    for (const k of keys) {
      const enVal = en[k]!;
      const zhVal = zh[k]!;
      if (/[!！]/.test(enVal) || /[!！]/.test(zhVal)) violations.push(`${k}: exclamation mark forbidden by §8`);
      const enProse = enVal.replace(/\{[A-Za-z_][A-Za-z0-9_]*\}/g, "");
      const zhProse = zhVal.replace(/\{[A-Za-z_][A-Za-z0-9_]*\}/g, "");
      for (const re of BANNED_CATALOG_JARGON) {
        if (re.test(enProse)) violations.push(`${k} (en): banned internal jargon ${re}`);
        if (re.test(zhProse)) violations.push(`${k} (zh-CN): banned internal jargon ${re}`);
      }
      if (BANNED_BARE_STATE_COPY.test(enVal) || BANNED_BARE_STATE_COPY.test(zhVal)) {
        violations.push(`${k}: bare §9 empty/loading placeholder without context`);
      }
      if (/配额|决策额度/.test(zhVal)) violations.push(`${k} (zh-CN): use 额度 for Agent quota and 次数 for lease limit`);
      if (/\b(?:decision quota|remaining quota)\b/i.test(enVal)) violations.push(`${k} (en): use decisions left / decision limit for lease budget`);
      if (/\bPaired env\b/.test(enVal) || /配对环境/.test(zhVal)) violations.push(`${k}: use Paired host / 配对主机`);
      if (/保存或撤销/.test(zhVal)) violations.push(`${k} (zh-CN): use 保存或放弃修改`);
      if (/\bReviewing plan\b/.test(enVal) || /方案评审中|审查运行中/.test(zhVal)) violations.push(`${k}: use Planning / 方案中 and Reviewing / 审查中`);
      if (/代决|代理决策/.test(zhVal)) violations.push(`${k} (zh-CN): use 托管 / 决策 instead of 代决 / 代理决策`);
      if (/审核/.test(zhVal)) violations.push(`${k} (zh-CN): use 审查 instead of 审核`);
      if (/休息托管|当前托管/.test(zhVal)) violations.push(`${k} (zh-CN): unify delegation state on 托管中`);
      if (/服务器主机/.test(zhVal)) violations.push(`${k} (zh-CN): use 主机 instead of 服务器主机`);
      if (/阻断全修/.test(zhVal)) violations.push(`${k} (zh-CN): use §6.6 修 {count} instead of 阻断全修`);
      if (/最后成功|最近通信/.test(zhVal) || /\blast OK\b/i.test(enProse)) {
        violations.push(`${k}: unify stale/sync copy on last synced / 最后同步 and Last sync / 上次同步`);
      }
      if (/默认放行/.test(zhVal) || /\bpass by default\b/i.test(enProse)) {
        violations.push(`${k}: avoid ambiguous pass-by-default wording in quota copy`);
      }
      if (/运行一次后恢复/.test(zhVal) || /\brun once to refresh\b/i.test(enProse)) {
        violations.push(`${k}: stale-token hint must name what to run before refreshing`);
      }
    }
    for (const k of ["statusbar_tip_gates_running"] as const) {
      if (/运行中/.test(zh[k] ?? "")) violations.push(`${k} (zh-CN): gate progress must use 进行中, not 运行中`);
    }
    for (const k of WORKTREE_REFERENT_ZH_KEYS) {
      const zhVal = zh[k] ?? "";
      if (/工作区/.test(zhVal) || !/worktree/.test(zhVal)) {
        violations.push(`${k} (zh-CN): git worktree copy must use "worktree", not "工作区"`);
      }
    }
    // Normative §6.6 / §6.9 copy and cross-key terminology parity
    expect(en["header_status_delegated_rem"]).toBe("Delegated · {rem}");
    expect(zh["header_status_delegated_rem"]).toBe("托管中 · 剩 {rem}");
    expect(zh["timeline_inline_all_fixed"]).toBe("修 {count}");
    expect(zh["timeline_brief_pass_fixed"]).toBe("放行 · 修 {count}");
    expect(zh["common_undo"]).toBe(zh["settings_discard_btn"]);
    expect(en["common_undo"]).toBe(en["settings_discard_btn"]);
    expect(zh["statusbar_delegated_rem"]).toBe(`OwlGate · ${zh["header_status_delegated_rem"]}`);
    expect(en["statusbar_delegated_rem"]).toBe(`OwlGate · ${en["header_status_delegated_rem"]}`);
    expect(zh["delegation_script_state_resting"]).toBe(zh["header_status_delegated"]);
    expect(en["delegation_script_state_resting"]).toBe(en["header_status_delegated"]);
    expect(en["notice_stale_title_prior"]).toBe(en["system_conn_stale_last"]);
    expect(zh["notice_stale_title_prior"]).toBe(zh["system_conn_stale_last"]);
    expect(en["timeline_stale_prior"]).toBe(en["system_conn_stale_last"]);
    expect(zh["timeline_stale_prior"]).toBe(zh["system_conn_stale_last"]);
    expect(en["system_conn_last_contact"]).toBe(en["timeline_last_sync"]);
    expect(zh["system_conn_last_contact"]).toBe(zh["timeline_last_sync"]);
    expect(violations).toEqual([]);

    const SINGLE_LINE_KEY_RE =
      /^(?:common_(?!operation_failed$|paired_env$|unknown_time$)|scope_|header_status_|settings_tab_|settings_loop_.*_label$|rubrics_builtin_.*_title$|timeline_btn_|footer_|.*_btn$|.*_switch$)/;
    const SINGLE_LINE_EXTRA_KEYS = new Set([
      "delegation_allow_repo",
      "delegation_custom_script_label",
      "delegation_custom_tz_label",
      "delegation_drawer_title",
      "delegation_quiet_window_label",
      "delegation_section_title",
      "delegation_tz_label",
      "guidance_card_title",
      "quota_section_title",
      "rubrics_baseline_title",
      "rubrics_new_template",
      "rubrics_title",
      "settings_add_candidate",
      "settings_badge_title",
      "settings_clear_overrides",
      "settings_loop_title",
      "system_conn_title",
      "system_diag_title",
      "system_env_title",
      "header_host_follow",
      "system_version_title",
    ]);
    const MAX_SINGLE_LINE_EN_CHARS = 32;
    const overlongLabels: string[] = [];
    for (const k of keys) {
      if (!SINGLE_LINE_KEY_RE.test(k) && !SINGLE_LINE_EXTRA_KEYS.has(k)) continue;
      const sampleEn = en[k]!.replace(/\{[A-Za-z_][A-Za-z0-9_]*\}/g, "2h30m");
      if (sampleEn.length > MAX_SINGLE_LINE_EN_CHARS) {
        overlongLabels.push(`${k} (${sampleEn.length} > ${MAX_SINGLE_LINE_EN_CHARS}): "${en[k]}"`);
      }
    }
    expect(overlongLabels).toEqual([]);
  });
});
