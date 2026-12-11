import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import type { OrcaToolBeforeEvent, OrcaWorkerApi } from "orca/worker";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { syncAndResolveDelegation, syncAndResolveDelegationSync } from "../../src/apps/shared/delegation-state.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";
import { formatGateNotification } from "../../src/apps/plugin/hook.js";
import {
  formatLocalHostLabel,
  formatRelativeTimeCompact,
  normalizeLocale,
  resolveLocale,
  shouldUseNativeRelativeTime,
} from "../../src/apps/plugin/i18n/index.js";
import { jumpPairedEnvViaCli } from "../../src/apps/plugin/orca-env.js";
import {
  formatDelegationReason,
  formatGuidanceAgentActionHint,
  formatGuidanceAgentReason,
} from "../../src/apps/plugin/panel/format.js";
import {
  buildPairedEnvSnapshot,
  formatDecisionReviewOutcome,
  loadRemoteGuidanceStatus,
  reviewRemoteDelegationDecision,
} from "../../src/apps/plugin/remote-host-service.js";
import type { PolicySummaryView, V1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { formatCodexTrustReceipt, summarizeAgentGuidanceStatus } from "../../src/kernel/guidance.js";

interface VNode {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
}

let cachedPanelCode: string | null = null;
function getPanelCode(): string {
  if (cachedPanelCode) return cachedPanelCode;
  const out = buildSync({
    entryPoints: [join(process.cwd(), "src/apps/plugin/panel.tsx")],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    external: ["orca", "react/jsx-runtime"],
  });
  cachedPanelCode = out.outputFiles[0]!.text;
  return cachedPanelCode;
}

function collectText(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).filter(Boolean).join(" ");
  if (typeof node === "object" && "type" in (node as Record<string, unknown>)) {
    const vn = node as VNode;
    if (typeof vn.type === "function") {
      return collectText((vn.type as (p: Record<string, unknown>) => unknown)(vn.props ?? {}));
    }
    const parts: string[] = [];
    for (const k of ["title", "label", "description"]) {
      if (typeof vn.props?.[k] === "string" && vn.props[k]) parts.push(vn.props[k] as string);
    }
    const ch = collectText(vn.props?.["children"]);
    if (ch) parts.push(ch);
    return parts.join(" ");
  }
  return "";
}

function findNodes(node: unknown, pred: (n: VNode) => boolean, out: VNode[] = []): VNode[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, pred, out);
    return out;
  }
  if ("type" in (node as Record<string, unknown>)) {
    const vn = node as VNode;
    if (typeof vn.type === "function") {
      findNodes((vn.type as (p: Record<string, unknown>) => unknown)(vn.props ?? {}), pred, out);
      return out;
    }
    if (pred(vn)) out.push(vn);
    if (vn.props?.["children"] !== undefined) findNodes(vn.props["children"], pred, out);
  }
  return out;
}

function mountPanelWithEnv(
  envLocale: string,
  requests: Record<string, (payload?: unknown) => unknown>,
  initialStorage: Record<string, unknown> = {},
) {
  const storage = new Map<string, unknown>(Object.entries(initialStorage));
  const pluginStore = new Map<string, unknown>();
  const fakeOrca = {
    atom: <T,>(kOrInit: unknown, init?: T, opts?: { readonly persist?: string }) => {
      const persist = typeof kOrInit === "string" ? opts?.persist : undefined;
      let val: unknown = init === undefined ? kOrInit : init;
      if (typeof kOrInit === "string") {
        if (persist === "plugin" && pluginStore.has(kOrInit)) val = structuredClone(pluginStore.get(kOrInit));
        else if (persist !== "plugin" && storage.has(kOrInit)) val = structuredClone(storage.get(kOrInit));
      }
      return { value: val, key: typeof kOrInit === "string" ? kOrInit : undefined, persist };
    },
    read: <T,>(a: { value: T }) => a.value,
    set: <T,>(a: { value: T; key?: string; persist?: string }, v: T) => {
      a.value = v;
      if (a.key) {
        if (a.persist === "plugin") pluginStore.set(a.key, structuredClone(v));
        else if (a.persist === "storage") storage.set(a.key, structuredClone(v));
      }
    },
    env: { locale: envLocale, theme: { colorScheme: "dark" }, client: "desktop" },
    plugin: {
      request: async (method: string, payload?: unknown) => requests[method]?.(payload) ?? null,
      on: () => ({ dispose() {} }),
    },
    Badge: "Badge", Box: "Box", Button: "Button", Callout: "Callout", Card: "Card", Code: "Code",
    CodeView: "CodeView", Collapsible: "Collapsible", EmptyState: "EmptyState", Field: "Field",
    Heading: "Heading", IconButton: "IconButton", Image: "Image", Input: "Input", KeyValue: "KeyValue",
    List: "List", ListItem: "ListItem", RelativeTime: "RelativeTime", Row: "Row", Select: "Select",
    Separator: "Separator", Skeleton: "Skeleton", Spinner: "Spinner", Stack: "Stack", Switch: "Switch",
    Tab: "Tab", Tabs: "Tabs", Text: "Text", Toolbar: "Toolbar",
  };
  const jsxRuntime = {
    jsx: (type: unknown, props: Record<string, unknown>) => ({ type, props: props ?? {} }),
    jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props: props ?? {} }),
    Fragment: ({ children }: { children?: unknown }) => children,
  };
  const mod = { exports: {} as Record<string, unknown> };
  const fn = new Function("require", "module", "exports", getPanelCode());
  fn(
    (id: string) => {
      if (id === "orca") return fakeOrca;
      if (id === "react/jsx-runtime") return jsxRuntime;
      throw new Error(`Unexpected require: ${id}`);
    },
    mod,
    mod.exports,
  );
  return {
    Panel: mod.exports["default"] as () => unknown,
    setup: mod.exports["setup"] as (ctx: { subscriptions: unknown[] }) => void,
    storage,
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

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

    // Initial auto -> en-US renders English Settings -> Host & System with Language selector
    const enTree = h.Panel();
    const enText = collectText(enTree);
    expect(enText).toContain("Host & System");
    expect(enText).toContain("Policy");
    expect(enText).toContain("Connection");
    expect(enText).toContain("Language");
    expect(enText).toContain("Agent Auto-Guidance");
    expect(enText).toContain("Worktree status badge");
    expect(setLocaleCalls[0]).toEqual({ preference: "auto", locale: "en" });

    // Switch Language Select to zh-CN -> persists panel.locale in plugin storage and re-renders Chinese immediately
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
    expect(zhText).toContain("Agent 自动提醒");
    expect(zhText).toContain("工作区状态图标");

    // Switch to Settings -> Policy in English and verify Policy tab rendered tree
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
    expect(policyText).toContain("Quota Floor");
    expect(policyText).toContain("Loop & Rotation");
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

      // Switching worker locale to zh-CN updates statusBar immediately and persists to storage
      const localeRes = (await handlers.get("v1.setLocale")!({ preference: "zh-CN", locale: "zh-CN" })) as { ok: boolean; locale: string };
      expect(localeRes).toEqual({ ok: true, locale: "zh-CN" });
      expect(storage.get("locale:v1")).toEqual({ preference: "zh-CN", locale: "zh-CN" });
      expect(statusBarCalls.at(-1)).toMatchObject({ text: "OwlGate · 已暂停", tone: "warning" });

      // Paired remote CLI call NEVER includes any locale or --lang flag
      await handlers.get("v1.snapshot")!({ hostId: "env:Gcp", force: true });
      expect(remoteArgs.length).toBeGreaterThan(0);
      for (const argv of remoteArgs) {
        expect(argv.some((a) => /--lang|locale|zh-CN/i.test(a))).toBe(false);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("localizes worker action receipts, request locale overrides, codex trust receipts, and paired jump/decision outcomes (F1)", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "owlgate-f1-i18n-"));
    try {
      const dbPath = join(tmpDir, "v1.sqlite");
      const store = new SqliteV1Store(dbPath);
      const nowIso = "2026-12-10T10:00:00.000Z";
      for (const caseId of ["dec-local-1", "dec-local-2"]) {
        store.upsertCase({
          caseId,
          role: "oracle",
          kind: "decide",
          repo: "/repo",
          branch: "main",
          worktreePath: "/repo",
          status: "decided",
          round: 1,
          baseSha: null,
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
      store.close();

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

      const runRemote = vi.fn(async (_env: string, args: readonly string[]) => {
        if (args[0] === "decide-review") {
          const caseId = args[1] ?? "dec-remote";
          if (args.includes("--accept")) {
            return { ok: true, output: { schema_version: 1 as const, ok: true, command: "decide-review", protocol_version: 1, data: { caseId, status: "accepted" } } };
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
                  reason: "manual_only",
                  compensation: { kind: "manual_steps", summary: "Revert remote change", command: "git revert abc1234" },
                  nextCommand: "owlgate decide-review dec-remote-manual --accept",
                },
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
                agents: [],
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
        remoteOps: { runRemote, listRepos: async () => [] },
      })(api);

      // Worker stored locale defaults to en, but explicit request locale overrides it
      const pauseZh = (await handlers.get("v1.pause.set")!({ hostId: "local", paused: true, locale: "zh-CN" })) as { ok: boolean; message?: string };
      expect(pauseZh.ok).toBe(true);
      expect(pauseZh.message).toBe("已暂停新的审查与 Oracle 派发");
      const pauseEn = (await handlers.get("v1.pause.set")!({ hostId: "local", paused: false, locale: "en" })) as { ok: boolean; message?: string };
      expect(pauseEn.ok).toBe(true);
      expect(pauseEn.message).toBe("Resumed Reviewer & Oracle dispatch");

      // Local v1.delegation.reviewDecision accept in zh-CN & rollback manualRequired in en (preserving caseId)
      const localAcceptZh = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "local",
        caseId: "dec-local-1",
        action: "accept",
        locale: "zh-CN",
      })) as { ok: boolean; message?: string };
      expect(localAcceptZh.ok).toBe(true);
      expect(localAcceptZh.message).toBe("已采纳 dec-local-1");

      const localManualEn = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "local",
        caseId: "dec-local-2",
        action: "rollback",
        locale: "en",
      })) as { ok: boolean; error?: string; manualRequired?: boolean };
      expect(localManualEn.ok).toBe(false);
      expect(localManualEn.manualRequired).toBe(true);
      expect(localManualEn.error).toContain("Manual rollback required");
      expect(localManualEn.error).toContain("Revert config manually");

      // Paired v1.delegation.reviewDecision in en and zh-CN
      const pairedAcceptEn = (await handlers.get("v1.delegation.reviewDecision")!({
        hostId: "env:Gcp",
        caseId: "dec-remote-1",
        action: "accept",
        locale: "en",
      })) as { ok: boolean; message?: string };
      expect(pairedAcceptEn.ok).toBe(true);
      expect(pairedAcceptEn.message).toBe("Accepted dec-remote-1");

      const pairedAlreadyZh = await reviewRemoteDelegationDecision("Gcp", "dec-remote-done", "rollback", { runRemote, locale: "zh-CN" });
      expect(pairedAlreadyZh.ok).toBe(true);
      expect(pairedAlreadyZh.alreadyRolledBack).toBe(true);
      expect(pairedAlreadyZh.message).toContain("dec-remote-done");
      expect(pairedAlreadyZh.message).toContain("已回滚");

      const pairedManualZh = await reviewRemoteDelegationDecision("Gcp", "dec-remote-manual", "rollback", { runRemote, locale: "zh-CN" });
      expect(pairedManualZh.ok).toBe(false);
      expect(pairedManualZh.manualRequired).toBe(true);
      expect(pairedManualZh.error).toContain("需人工执行回滚");
      expect(pairedManualZh.error).toContain("git revert abc1234");
      expect(pairedManualZh.error).toContain("owlgate decide-review dec-remote-manual --accept");

      expect(formatDecisionReviewOutcome("dec-x", "rollback", { executed: true }, "en")?.message).toContain("dec-x");
      expect(formatDecisionReviewOutcome("dec-x", "rollback", { executed: true }, "zh-CN")?.message).toContain("dec-x");

      // Paired v1.guidance.action localizes CodexTrustReceipt while CLI formatCodexTrustReceipt stays English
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

      // Paired jumpPairedEnvViaCli localizes messages in both en and zh-CN preserving envName & raw error detail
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

      // Global policy keeps L2 human guard (INV-18) and relaxes default gate (action: skip) -> triggers relaxed_layer warning notification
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

      // CLI path MUST remain English-only
      const cliGate = evaluateLocalReviewGate({ repoRoot: repoDir, event: "push", v1DbPath: join(tmpDir, "cli.sqlite") });
      expect(cliGate.notifyTitle).toBeDefined();
      expect(cliGate.notifyTitle).not.toMatch(/[\u4e00-\u9fff]/);
      expect(cliGate.notifyBody).not.toMatch(/[\u4e00-\u9fff]/);
      expect(cliGate.notifyItems?.some((i) => i.kind === "relaxed_layer" && i.layer === "global")).toBe(true);

      // Worker agent.tool.before hook path emits notifications.show in saved worker locale (en -> zh-CN)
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

      // Default locale = en
      await handlers.get("v1.setLocale")!({ preference: "en", locale: "en" });
      hookCallbacks[0]!(hookEvent);
      await flush();
      expect(notifications.length).toBe(1);
      expect(notifications[0]!.title).not.toMatch(/[\u4e00-\u9fff]/);
      expect(notifications[0]!.body).toContain(globalPolicyPath);
      expect(notifications[0]!.body).not.toMatch(/[\u4e00-\u9fff]/);

      // Switch worker locale to zh-CN -> same hook triggers Chinese desktop notification
      await handlers.get("v1.setLocale")!({ preference: "zh-CN", locale: "zh-CN" });
      hookCallbacks[0]!(hookEvent);
      await flush();
      expect(notifications.length).toBe(2);
      expect(notifications[1]!.title).toContain("全局策略");
      expect(notifications[1]!.body).toContain(globalPolicyPath);

      // Unit coverage of all formatGateNotification variants in en & zh-CN
      const multi = formatGateNotification(
        {
          notifyItems: [
            { kind: "invalid_layer", layer: "global", path: "/g.yaml", error: "bad yaml" },
            { kind: "retired_key", key: "enforce", path: "/r.yaml" },
            { kind: "delegation_conflict", blocking: true, error: "conflict detail" },
          ],
        },
        "zh-CN",
      );
      expect(multi?.title).toContain("多层");
      expect(multi?.body).toContain("/g.yaml");
      expect(multi?.body).toContain("bad yaml");
      expect(multi?.body).toContain("/r.yaml");
      expect(multi?.body).toContain("conflict detail");

      const carryEn = formatGateNotification(
        { notifyItems: [{ kind: "clean_sync_carry_forward", caseId: "rev-1234", sha7: "abc1234" }] },
        "en",
      );
      const carryZh = formatGateNotification(
        { notifyItems: [{ kind: "clean_sync_carry_forward", caseId: "rev-1234", sha7: "abc1234" }] },
        "zh-CN",
      );
      expect(carryEn?.title).toContain("abc1234");
      expect(carryEn?.body).toContain("rev-1234");
      expect(carryZh?.title).toContain("abc1234");
      expect(carryZh?.body).toContain("rev-1234");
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
        expect(formatDelegationReason(view, "zh-CN")).toContain("租约");
      }

      // Guidance structured codes emitted by summarizeAgentGuidanceStatus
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

      // Paired remote snapshot & guidance decoding preserves structured codes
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
                supported: true,
                presence: "resting",
                route: "auto_decide",
                reason: "Active lease lease-99 (remaining budget 4/5)",
                reasonCode: "lease_active",
                reasonParams: { leaseId: "lease-99", remaining: 4, max: 5 },
                allowOracleDecide: true,
                enabled: true,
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

      // Legacy remote CLI omitting reasonCode / actionHintCode retains raw text verbatim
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
});
