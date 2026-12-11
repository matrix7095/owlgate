import { describe, expect, it } from "vitest";
import {
  computeRubricsBudgetSummary, diffRubricsPatch, findDuplicateCustomRubricSlugs, formatRubricDisplay,
  formatRubricsSectionSummary, groupRubricsCatalog, normalizeRubricsDraft, rebaseRubricsDraft,
} from "../../src/apps/plugin/panel/rubrics.js";
import type { PolicySummaryView, RubricCatalogItemView, V1PanelSnapshot } from "../../src/apps/plugin/v1-panel-service.js";
import { collectText, findNodes, flushMicrotasks as flush, mountPanel, type VNode } from "./helpers/panel-harness.js";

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

  it("formats purpose-first bilingual rubric titles, disambiguates duplicate custom slugs, and falls back for blank descriptions", () => {
    expect(formatRubricDisplay(SAMPLE_CATALOG[0]!, "zh-CN")).toEqual({
      title: "减少过度设计",
      description: "挑出死代码、多余封装与重复造轮子",
    });
    expect(formatRubricDisplay(SAMPLE_CATALOG[1]!, "en")).toEqual({
      title: "Trim noisy comments",
      description: "Flag redundant, obsolete, or workaround comments in new code",
    });
    expect(formatRubricDisplay(
      { id: "owlgate/oracle-decide-premortem", namespace: "owlgate", description: "raw" },
      "zh-CN",
    ).title).toBe("确保决策可回滚");

    const customCollision = [
      { id: "repo/sql-safety", namespace: "repo" as const, description: "Check repo SQL" },
      { id: "user/sql-safety", namespace: "user" as const, description: "   " },
    ];
    const dupes = findDuplicateCustomRubricSlugs(customCollision);
    expect(dupes.has("sql-safety")).toBe(true);
    expect(formatRubricDisplay(customCollision[0]!, "zh-CN", dupes)).toEqual({
      title: "sql-safety · 本仓库",
      description: "Check repo SQL",
    });
    expect(formatRubricDisplay(customCollision[1]!, "zh-CN", dupes)).toEqual({
      title: "sql-safety · 全局",
      description: "user/sql-safety",
    });
    expect(formatRubricDisplay(customCollision[0]!, "en", dupes).title).toBe("sql-safety · Repo");
    expect(formatRubricDisplay(customCollision[1]!, "en", dupes).title).toBe("sql-safety · Global");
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
      const h = mountPanel({
        requests: {
          "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate", branch: "main" }),
          "v1.snapshot": () => snap,
          "v1.config.show": (p: unknown) => ({ ok: true, scope: (p as { scope?: string })?.scope ?? "global", policy: BASE_POLICY, rubricsCatalog: SAMPLE_CATALOG }),
          "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
          "v1.quotas.list": () => ({ ok: true, hostId: "local", agents: [] }),
          "v1.config.save": (payload: unknown) => {
            savedPatches.push(payload);
            return { ok: true, message: "Saved", policy: BASE_POLICY, snapshot: snap };
          },
        },
        locale,
        initialStorage: { panelTab: "settings", settingsTab: "review", settingsScope: "/repo", activeHost: "local" },
      });
      try {
        h.setup();
        await flush();

        let tree = h.render(`rubrics:${locale}:initial`);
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
        expect(sectionText).toContain(locale === "zh-CN" ? "减少过度设计" : "Avoid over-engineering");
        expect(sectionText).toContain(locale === "zh-CN" ? "挑出死代码、多余封装与重复造轮子" : "Flag dead code, extra abstractions, and duplicate helpers");
        expect(sectionText).toContain(locale === "zh-CN" ? "确保方案精简可测" : "Keep plans lean & testable");
        expect(sectionText).toContain("adr-discipline");
        expect(sectionText).toContain("ADR check");
        expect(sectionText).toContain(locale === "zh-CN" ? "+ 新建准则模板" : "+ New rubric template");

        // Design-system rule 8.1: Switch labels must never expose raw namespaced IDs and Switch must never live inside NoShrink
        const rubricSwitches = findNodes(rubricsSection, (n) => n.type === "Switch");
        expect(rubricSwitches.length).toBe(SAMPLE_CATALOG.length);
        for (const sw of rubricSwitches) {
          expect(String(sw.props["label"] ?? "")).not.toMatch(/^(owlgate|repo|user)\//);
        }
        const hasSwitchInsideNoShrink = (node: unknown, insideNoShrink: boolean): boolean => {
          if (node === null || node === undefined || typeof node !== "object") return false;
          if (Array.isArray(node)) return node.some((c) => hasSwitchInsideNoShrink(c, insideNoShrink));
          const v = node as VNode;
          if (v.type === "Switch" && insideNoShrink) return true;
          const nextNoShrink = insideNoShrink || (v.type === "Box" && v.props["shrink"] === false);
          return hasSwitchInsideNoShrink(v.props?.["children"], nextNoShrink);
        };
        expect(hasSwitchInsideNoShrink(rubricsSection, false)).toBe(false);

        const dangerNodes = findNodes(rubricsSection, (n) => n.props["tone"] === "danger");
        expect(dangerNodes).toHaveLength(0);

        // Expand a rubric row in-place via its pressable ListItem and switch to blocking, then save
        const newCommentsDesc = locale === "zh-CN"
          ? "挑出废话、过时说明与掩盖隐患的新增注释"
          : "Flag redundant, obsolete, or workaround comments in new code";
        const expandRow = findNodes(
          rubricsSection,
          (n) => n.type === "ListItem" && typeof n.props["onPress"] === "function" && collectText(n).includes(newCommentsDesc),
        )[0];
        expect(expandRow).toBeDefined();
        const descTextNode = findNodes(expandRow!, (n) => n.type === "Text" && collectText(n) === newCommentsDesc)[0];
        expect(descTextNode?.props["truncate"]).toBeUndefined();
        h.press(expandRow!);
        await flush();

        tree = h.render(`rubrics:${locale}:expanded`);
        const updatedRubrics = findNodes(tree, (n) => n.type === "Collapsible" && n.props["title"] === rubricsTitle)[0]!;
        expect(collectText(updatedRubrics)).toContain("owlgate/reviewer-new-comments");
        const blockingBtn = findNodes(
          updatedRubrics,
          (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === (locale === "zh-CN" ? "阻断" : "Blocking"),
        )[0];
        expect(blockingBtn).toBeDefined();
        h.press(blockingBtn!);
        await flush();

        tree = h.render(`rubrics:${locale}:blocking-selected`);
        const saveBtn = findNodes(
          tree,
          (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === (locale === "zh-CN" ? "保存" : "Save"),
        )[0];
        expect(saveBtn).toBeDefined();
        h.press(saveBtn!);
        await flush();

        expect(savedPatches).toHaveLength(1);
        expect((savedPatches[0] as { patch?: { rubrics?: unknown } }).patch?.rubrics).toEqual({
          items: { "owlgate/reviewer-new-comments": { enforcement: "blocking" } },
        });
      } finally {
        h.dispose();
      }
    }

    // Remote paired host degrades custom rubric creation cleanly to read-only local-only notice
    const remoteSnap = makeSnapshot("env:Gcp");
    const remote = mountPanel({
      requests: {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate", branch: "main" }),
        "v1.snapshot": () => remoteSnap,
        "v1.config.show": (p: unknown) => ({ ok: true, scope: (p as { scope?: string })?.scope ?? "global", policy: BASE_POLICY, rubricsCatalog: SAMPLE_CATALOG }),
        "v1.models.list": () => ({ ok: true, hostId: "env:Gcp", models: [] }),
        "v1.quotas.list": () => ({ ok: true, hostId: "env:Gcp", agents: [] }),
      },
      locale: "en",
      initialStorage: { panelTab: "settings", settingsTab: "review", settingsScope: "/repo", activeHost: "env:Gcp" },
    });
    try {
      remote.setup();
      await flush();

      const remoteTree = remote.render("rubrics:remote");
      const remoteRubrics = findNodes(remoteTree, (n) => n.type === "Collapsible" && n.props["title"] === "Rubrics")[0]!;
      const remoteCreateBtns = findNodes(
        remoteRubrics,
        (n) => n.type === "Button" && collectText(n).includes("+ New rubric template"),
      );
      expect(remoteCreateBtns).toHaveLength(0);
      expect(collectText(remoteRubrics)).toContain("Available on local host only");
    } finally {
      remote.dispose();
    }
  });
});
