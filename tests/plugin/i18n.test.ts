import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import type { OrcaWorkerApi } from "orca/worker";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatLocalHostLabel,
  formatRelativeTimeCompact,
  normalizeLocale,
  resolveLocale,
  shouldUseNativeRelativeTime,
} from "../../src/apps/plugin/i18n/index.js";
import type { PolicySummaryView, V1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";
import { createPluginWorker, deactivate } from "../../src/apps/plugin/worker.js";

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
});
