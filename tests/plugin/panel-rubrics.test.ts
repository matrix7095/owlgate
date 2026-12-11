import { join } from "node:path";
import { buildSync } from "esbuild";
import { describe, expect, it } from "vitest";
import {
  computeRubricsBudgetSummary, diffRubricsPatch, formatRubricsSectionSummary, groupRubricsCatalog,
  normalizeRubricsDraft, rebaseRubricsDraft,
} from "../../src/apps/plugin/panel/rubrics.js";
import type { PolicySummaryView, RubricCatalogItemView, V1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";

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
    for (const k of ["title", "label", "description", "code"]) {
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

function mountPanel(
  requests: Record<string, (payload?: unknown) => unknown>,
  locale: "zh-CN" | "en" = "zh-CN",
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
    env: { locale, theme: { colorScheme: "dark" }, client: "desktop" },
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
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

const SAMPLE_CATALOG: readonly RubricCatalogItemView[] = [
  { id: "owlgate/reviewer-lean-diff", namespace: "owlgate", version: 1, description: "Lean diff check", roles: ["reviewer"], stages: ["review"], paths: ["**/*"], defaultEnforcement: "advisory", estimatedTokens: 150, sourcePath: "policy/rubrics/reviewer-lean-diff.md", hasPrecheck: false, preview: "### Lean\nFlag over-engineering." },
  { id: "owlgate/reviewer-new-comments", namespace: "owlgate", version: 1, description: "Audit newly added comments", roles: ["reviewer"], stages: ["review"], paths: ["**/*.ts"], defaultEnforcement: "advisory", estimatedTokens: 140, sourcePath: "policy/rubrics/reviewer-new-comments.md", hasPrecheck: true, preview: "### Comments\nAudit new comments." },
  { id: "owlgate/oracle-plan-sharpen", namespace: "owlgate", version: 1, description: "Sharpen plans", roles: ["oracle"], stages: ["plan"], paths: ["**/*"], defaultEnforcement: "advisory", estimatedTokens: 130, sourcePath: "policy/rubrics/oracle-plan-sharpen.md", hasPrecheck: false, preview: "### Plan\nPressure-test assumptions." },
  { id: "repo/adr-discipline", namespace: "repo", version: 1, description: "ADR check", roles: ["oracle", "reviewer"], stages: ["plan", "review"], paths: ["src/ports/**"], defaultEnforcement: "advisory", estimatedTokens: 110, sourcePath: ".owlgate/rubrics/adr-discipline.md", hasPrecheck: false, preview: "### ADR\nRequire ADR for port changes." },
];

const BASE_POLICY: PolicySummaryView = {
  source: "global",
  path: "/home/dev/.config/owlgate/policy.yaml",
  layers: { global: "/home/dev/.config/owlgate/policy.yaml", repo: null },
  fieldSources: {},
  hashes: { global: "g-1", repo: null },
  crossFamily: { reviewer: "prefer_cross", oracle: "prefer_cross" },
  review: { arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30 },
  rubrics: { max_tokens_per_stage: 800, items: {} },
  oracleCandidates: [{ agent: "claude", model: "claude-opus-5-5", effort: "high" }],
  reviewerCandidates: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
  rules: [{ index: 0, when: "default", then: "review", title: "Default", actionLabel: "Review", actionTone: "success" }],
};

function makeSnapshot(hostId: string): V1PanelSnapshot {
  return {
    hostId,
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
    localCliPath: "/usr/local/bin/owlgate",
    connection: hostId === "local" ? "local" : "paired",
    presence: "online",
    paused: false,
    pipelines: [],
    policy: BASE_POLICY,
    globalPolicy: BASE_POLICY,
    rubricsCatalog: SAMPLE_CATALOG,
    refreshedAt: "2026-12-10T00:00:00.000Z",
  };
}

describe("Orca panel rubrics helpers & bilingual formatting", () => {
  it("groups rubrics by Reviewer built-in, Oracle built-in, and Custom tiers", () => {
    const g = groupRubricsCatalog(SAMPLE_CATALOG);
    expect(g.reviewerBuiltin.map((r) => r.id)).toEqual(["owlgate/reviewer-lean-diff", "owlgate/reviewer-new-comments"]);
    expect(g.oracleBuiltin.map((r) => r.id)).toEqual(["owlgate/oracle-plan-sharpen"]);
    expect(g.custom.map((r) => r.id)).toEqual(["repo/adr-discipline"]);
  });

  it("computes max-stage token budget, formats bilingual summaries, diffs patches, and rebases concurrent edits", () => {
    const base = normalizeRubricsDraft({ max_tokens_per_stage: 800, items: {} });
    const stats = computeRubricsBudgetSummary(SAMPLE_CATALOG, base);
    expect(stats.activeCount).toBe(4);
    expect(stats.maxStageTokens).toBe(400);
    expect(stats.overBudget).toBe(false);

    expect(formatRubricsSectionSummary(SAMPLE_CATALOG, base, "en")).toBe("4 active · 400/800 tok");
    expect(formatRubricsSectionSummary(SAMPLE_CATALOG, base, "zh-CN")).toBe("4 启用 · 400/800 tok");

    const edited = {
      ...base,
      items: { "owlgate/reviewer-new-comments": { enforcement: "blocking" as const } },
    };
    const patch = diffRubricsPatch(edited, base);
    expect(patch).toEqual({ items: { "owlgate/reviewer-new-comments": { enforcement: "blocking" } } });

    const nextServerBase = normalizeRubricsDraft({
      max_tokens_per_stage: 900,
      items: { "owlgate/oracle-plan-sharpen": { enforcement: "off" } },
    });
    const rebased = rebaseRubricsDraft(edited, base, nextServerBase);
    expect(rebased.maxTokensPerStage).toBe(900);
    expect(rebased.items["owlgate/reviewer-new-comments"]?.enforcement).toBe("blocking");
    expect(rebased.items["owlgate/oracle-plan-sharpen"]?.enforcement).toBe("off");
  });

  it("renders Rubrics directly after Oracle in both en and zh-CN, supports in-place enforcement save without danger tones, and degrades on remote hosts", async () => {
    for (const locale of ["zh-CN", "en"] as const) {
      const snap = makeSnapshot("local");
      const savedPatches: unknown[] = [];
      const { Panel, setup } = mountPanel(
        {
          "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate", branch: "main" }),
          "v1.snapshot": () => snap,
          "v1.config.show": (p) => ({ ok: true, scope: (p as { scope?: string })?.scope ?? "global", policy: BASE_POLICY, rubricsCatalog: SAMPLE_CATALOG }),
          "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
          "v1.quotas.list": () => ({ ok: true, hostId: "local", agents: [] }),
          "v1.config.save": (payload) => {
            savedPatches.push(payload);
            return { ok: true, message: "Saved", policy: BASE_POLICY, snapshot: snap };
          },
        },
        locale,
        { panelTab: "settings", settingsTab: "review", settingsScope: "/repo", activeHost: "local" },
      );
      setup({ subscriptions: [] });
      await flush();

      let tree = Panel();
      const fullText = collectText(tree);
      const rubricsTitle = locale === "zh-CN" ? "准则" : "Rubrics";
      const oracleLabel = locale === "zh-CN" ? "Oracle 方案 · 决策 · 仲裁" : "Oracle Plan · Decide · Arbitrate";
      const idxOracle = fullText.indexOf(oracleLabel);
      const idxRubrics = fullText.indexOf(rubricsTitle);
      expect(idxOracle).toBeGreaterThan(-1);
      expect(idxRubrics).toBeGreaterThan(idxOracle);

      const collapsibles = findNodes(tree, (n) => n.type === "Collapsible");
      const titles = collapsibles.map((c) => String(c.props["title"] ?? ""));
      expect(titles[0]).toBe(rubricsTitle);

      const rubricsSection = collapsibles[0]!;
      const sectionText = collectText(rubricsSection);
      expect(sectionText).toContain(locale === "zh-CN" ? "系统底座" : "Core baseline");
      expect(sectionText).toContain("lean-diff");
      expect(sectionText).toContain("plan-sharpen");
      expect(sectionText).toContain("repo/adr-discipline");
      expect(sectionText).toContain(locale === "zh-CN" ? "+ 新建准则模板" : "+ New rubric template");

      const dangerNodes = findNodes(rubricsSection, (n) => n.props["tone"] === "danger");
      expect(dangerNodes).toHaveLength(0);

      // Expand a rubric row in-place and switch to blocking, then save
      const expandBtn = findNodes(
        rubricsSection,
        (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n).includes("new-comments"),
      )[0];
      expect(expandBtn).toBeDefined();
      (expandBtn!.props["onPress"] as () => void)();
      await flush();

      tree = Panel();
      const updatedRubrics = findNodes(tree, (n) => n.type === "Collapsible" && n.props["title"] === rubricsTitle)[0]!;
      const blockingBtn = findNodes(
        updatedRubrics,
        (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === (locale === "zh-CN" ? "阻断" : "Blocking"),
      )[0];
      expect(blockingBtn).toBeDefined();
      (blockingBtn!.props["onPress"] as () => void)();
      await flush();

      tree = Panel();
      const saveBtn = findNodes(
        tree,
        (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === (locale === "zh-CN" ? "保存" : "Save"),
      )[0];
      expect(saveBtn).toBeDefined();
      (saveBtn!.props["onPress"] as () => void)();
      await flush();

      expect(savedPatches).toHaveLength(1);
      expect((savedPatches[0] as { patch?: { rubrics?: unknown } }).patch?.rubrics).toEqual({
        items: { "owlgate/reviewer-new-comments": { enforcement: "blocking" } },
      });
    }

    // Remote paired host degrades custom rubric creation cleanly to read-only local-only notice
    const remoteSnap = makeSnapshot("env:Gcp");
    const { Panel: RemotePanel, setup: remoteSetup } = mountPanel(
      {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate", branch: "main" }),
        "v1.snapshot": () => remoteSnap,
        "v1.config.show": (p) => ({ ok: true, scope: (p as { scope?: string })?.scope ?? "global", policy: BASE_POLICY, rubricsCatalog: SAMPLE_CATALOG }),
        "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
        "v1.quotas.list": () => ({ ok: true, hostId: "env:Gcp", agents: [] }),
      },
      "en",
      { panelTab: "settings", settingsTab: "review", settingsScope: "/repo", activeHost: "env:Gcp" },
    );
    remoteSetup({ subscriptions: [] });
    await flush();

    const remoteTree = RemotePanel();
    const remoteRubrics = findNodes(remoteTree, (n) => n.type === "Collapsible" && n.props["title"] === "Rubrics")[0]!;
    const remoteCreateBtns = findNodes(
      remoteRubrics,
      (n) => n.type === "Button" && collectText(n).includes("+ New rubric template"),
    );
    expect(remoteCreateBtns).toHaveLength(0);
    expect(collectText(remoteRubrics)).toContain("Available on local host only");
  });
});
