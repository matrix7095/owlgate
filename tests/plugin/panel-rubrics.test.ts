import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPairedEnvSnapshot } from "../helpers/paired-host.js";
import { createStarterRubricFile, formatRubricCatalogViews, loadRubricCatalog } from "../../src/adapters/fs/rubrics.js";
import { computeRubricsBudgetSummary, diffRubricsPatch, findDuplicateCustomRubricSlugs, formatRubricDisplay, formatRubricsBudgetHint, formatRubricsSectionSummary, groupRubricsCatalog, normalizeRubricsDraft, rebaseRubricsDraft } from "../../src/apps/plugin/panel/policy/rubrics.js";
import type { PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import type { RubricCatalogItemView, V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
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
  it("groups by actual roles, regardless of origin or role order, without duplicate switches", () => {
    const ledger = { ...SAMPLE_CATALOG[3]!, id: "owlgate/responsibility-ledger", namespace: "owlgate" as const, roles: ["reviewer", "oracle"] as const };
    const custom = { ...SAMPLE_CATALOG[0]!, id: "user/check", namespace: "user" as const };
    const g = groupRubricsCatalog([...SAMPLE_CATALOG, ledger, custom]);
    expect(g.reviewer.map((r) => r.id)).toEqual(["owlgate/reviewer-lean-diff", "owlgate/reviewer-new-comments", "user/check"]);
    expect(g.oracle.map((r) => r.id)).toEqual(["owlgate/oracle-plan-sharpen"]);
    expect(g.shared.map((r) => r.id)).toEqual(["repo/adr-discipline", "owlgate/responsibility-ledger"]);
  });

  it("reports only the highest severity across the full catalog and combines tied stages", () => {
    const base = normalizeRubricsDraft({ max_tokens_per_stage: 800, items: {} });
    const hint = (review: number, plan: number) => formatRubricsBudgetHint(computeRubricsBudgetSummary([
      { ...SAMPLE_CATALOG[0]!, estimatedTokens: review }, { ...SAMPLE_CATALOG[2]!, estimatedTokens: plan },
      SAMPLE_CATALOG[3]!,
    ], base), "zh-CN");
    expect(hint(609, 0)).toBeNull();
    expect(hint(610, 620)).toBe("审查、方案用量接近上限");
    expect(hint(610, 690)).toBe("方案用量达到上限");
    expect(hint(691, 690)).toBe("审查用量超过上限");
    expect(hint(691, 693)).toBe("审查、方案用量超过上限");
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

    const behavior = { ...SAMPLE_CATALOG[0]!, id: "owlgate/reviewer-behavior" };
    expect(formatRubricDisplay(behavior, "zh-CN").title).toBe("检查改动影响");
    expect(formatRubricDisplay(behavior, "en").title).toBe("Check affected callers");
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

    expect(stats.byStage.map((s) => s.stage)).toEqual(["review", "plan"]);
    expect(formatRubricsSectionSummary(stats.activeCount, false, "en")).toBe("4 active · Plan confirmation off");
    expect(formatRubricsSectionSummary(stats.activeCount, true, "zh-CN")).toBe("4 条启用 · 改前需确认");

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
        expect(sectionText).not.toContain(locale === "zh-CN" ? "系统底座" : "Core baseline");
        expect(sectionText).toContain(locale === "zh-CN" ? "减少过度设计" : "Avoid over-engineering");
        expect(sectionText).toContain(locale === "zh-CN" ? "挑出死代码、多余封装与重复造轮子" : "Flag dead code, extra abstractions, and duplicate helpers");
        const oracleTitle = locale === "zh-CN" ? "确保方案精简可测" : "Keep plans lean & testable";
        expect(sectionText).not.toContain(oracleTitle);
        expect(sectionText).not.toContain("adr-discipline");
        const select = (label: string) => {
          const section = () => findNodes(h.render(), (n) => n.type === "Collapsible" && n.props["title"] === rubricsTitle)[0]!;
          h.press(findNodes(section(), (n) => n.type === "Button" && collectText(n) === label)[0]!);
          return collectText(section());
        };
        expect(select("Oracle")).toContain(oracleTitle);
        const shared = select(locale === "zh-CN" ? "共用" : "Shared");
        expect(shared).toContain("adr-discipline");
        expect(shared).toContain("ADR check");
        expect(shared).not.toContain(oracleTitle);
        expect(select("Reviewer")).toBe(sectionText);
        expect(savedPatches).toEqual([]);
        expect(sectionText).toContain(locale === "zh-CN" ? "+ 新建准则模板" : "+ New rubric template");

        const rubricSwitches = findNodes(rubricsSection, (n) => n.type === "Switch");
        expect(rubricSwitches).toHaveLength(2);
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

    const parsed = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp", hosts: [],
      ops: {
        listRepos: async () => [],
        runRemote: async () => ({ ok: true, output: {
          ok: true, schema_version: 1, protocol_version: 1, command: "status",
          data: { rubricsCatalog: [
            { id: "repo/missing", namespace: "repo" },
            { id: "repo/unknown", namespace: "repo", roles: ["future"] },
            SAMPLE_CATALOG[3],
          ] },
        } }),
      },
    });
    const remoteSnap = { ...makeSnapshot("env:Gcp"), rubricsCatalog: parsed.rubricsCatalog ?? [] };
    const remote = mountPanel({
      requests: {
        "v1.workspaceHost": () => ({ hostId: "env:Gcp", workspaceId: "ws-1", repoRoot: "/repo", worktreePath: "/repo", displayName: "owlgate", branch: "main" }),
        "v1.snapshot": () => remoteSnap,
        "v1.config.show": (p: unknown) => ({ ok: true, scope: (p as { scope?: string })?.scope ?? "global", policy: BASE_POLICY, rubricsCatalog: remoteSnap.rubricsCatalog }),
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
      expect(collectText(remoteRubrics)).toContain("Unknown role");
      remote.press(findNodes(remoteRubrics, (n) => n.type === "Button" && collectText(n) === "Shared")[0]!);
      const shared = remote.render("rubrics:shared");
      for (const id of ["repo/missing", "repo/unknown", "repo/adr-discipline"]) {
        expect(findNodes(shared, (n) => n.type === "List" && n.props["label"] === `rubric:${id}`)).toHaveLength(1);
      }
    } finally {
      remote.dispose();
    }
  });

  it("routes local rubric template creation and open-file actions through the scope-resolved repository across primary-bound, child-bound, and distinct repo selections (F1)", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-panel-rubrics-f1-"));
    try {
      const primaryRoot = join(tmp, "repos", "app");
      const childWorktree = join(tmp, "worktrees", "app-fix");
      const otherRoot = join(tmp, "repos", "other");
      const otherAlias = join(tmp, "worktrees", "other-wt");
      mkdirSync(primaryRoot, { recursive: true });
      mkdirSync(otherRoot, { recursive: true });
      mkdirSync(otherAlias, { recursive: true });
      execFileSync("git", ["init", "-q"], { cwd: primaryRoot });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: primaryRoot });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: primaryRoot });
      writeFileSync(join(primaryRoot, "README.md"), "hi\n", "utf8");
      execFileSync("git", ["add", "README.md"], { cwd: primaryRoot });
      execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: primaryRoot });
      execFileSync("git", ["worktree", "add", "-q", "-b", "fix", childWorktree], { cwd: primaryRoot });
      const realPrimary = realpathSync(primaryRoot);
      const realChild = realpathSync(childWorktree);
      const inherited = createStarterRubricFile(realPrimary, "adr-discipline");
      expect(inherited.ok).toBe(true);
      expect(existsSync(join(realChild, ".owlgate", "rubrics"))).toBe(false);

      const loadViews = (repoRoot: string): readonly RubricCatalogItemView[] =>
        formatRubricCatalogViews(loadRubricCatalog({ repoRoot, repoMode: "worktree", ignoreGlobal: true }).docs);

      const runCase = async (cfg: {
        readonly label: string;
        readonly repos: V1PanelSnapshot["repos"];
        readonly settingsScope: string;
        readonly slug: string;
        readonly realCreate?: boolean;
        readonly followWorkspace?: boolean;
      }) => {
        let currentCatalog = loadViews(realChild);
        const makeSnap = (): V1PanelSnapshot => ({
          ...makeSnapshot("local"),
          repos: cfg.repos,
          repoRoot: realChild,
          rubricsCatalog: currentCatalog,
        });
        const openCalls: Array<{ readonly worktreePath?: string; readonly file?: string }> = [];
        const createCalls: Array<{ readonly repoRoot?: string; readonly slug?: string }> = [];
        const h = mountPanel({
          requests: {
            "v1.workspaceHost": () => ({ hostId: "local", workspaceId: "ws-1", repoRoot: realChild, worktreePath: realChild, displayName: "app-fix", branch: "fix" }),
            "v1.snapshot": () => makeSnap(),
            "v1.config.show": (p: unknown) => ({ ok: true, scope: (p as { scope?: string })?.scope ?? "global", policy: BASE_POLICY, rubricsCatalog: currentCatalog }),
            "v1.models.list": () => ({ ok: true, hostId: "local", models: [] }),
            "v1.quotas.list": () => ({ ok: true, hostId: "local", agents: [] }),
            "v1.openFile": (p: unknown) => {
              openCalls.push(p as { worktreePath?: string; file?: string });
              return { ok: false, message: "No workspace for this file" };
            },
            "v1.rubrics.createTemplate": (p: unknown) => {
              const req = p as { repoRoot?: string; slug?: string };
              createCalls.push(req);
              if (cfg.realCreate && req.repoRoot && req.slug) {
                const created = createStarterRubricFile(req.repoRoot, req.slug);
                expect(created.ok).toBe(true);
                currentCatalog = loadViews(realChild);
              }
              return { ok: true, id: `repo/${req.slug ?? cfg.slug}`, snapshot: makeSnap() };
            },
          },
          locale: "en",
          initialStorage: {
            panelTab: "settings",
            settingsTab: "review",
            settingsScope: cfg.settingsScope,
            activeHost: "local",
            ...(cfg.followWorkspace !== undefined ? { followWorkspace: cfg.followWorkspace } : {}),
          },
        });
        try {
          h.setup();
          await flush();
          let tree = h.render(`f1:${cfg.label}:init`);
          const rubricsSection = findNodes(tree, (n) => n.type === "Collapsible" && n.props["title"] === "Rubrics")[0]!;
          const customRow = findNodes(
            rubricsSection,
            (n) => n.type === "ListItem" && typeof n.props["onPress"] === "function" && collectText(n).includes("adr-discipline"),
          )[0]!;
          expect(customRow).toBeDefined();
          h.press(customRow);
          await flush();

          tree = h.render(`f1:${cfg.label}:expanded`);
          const openBtn = findNodes(
            tree,
            (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === "Open file",
          )[0]!;
          expect(openBtn).toBeDefined();
          h.press(openBtn);
          await flush();
          expect(collectText(h.render(`f1:${cfg.label}:open-failed`))).toContain("No workspace for this file");

          const newBtn = findNodes(
            tree,
            (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === "+ New rubric template",
          )[0]!;
          expect(newBtn).toBeDefined();
          h.press(newBtn);
          await flush();

          tree = h.render(`f1:${cfg.label}:new-open`);
          const slugInput = findNodes(
            tree,
            (n) => n.type === "Input" && typeof n.props["onChange"] === "function" && String(n.props["placeholder"] ?? "").includes("sql-safety"),
          )[0]!;
          expect(slugInput).toBeDefined();
          (slugInput.props["onChange"] as (v: string) => void)(cfg.slug);
          await flush();

          tree = h.render(`f1:${cfg.label}:slug-typed`);
          const createBtn = findNodes(
            tree,
            (n) => n.type === "Button" && typeof n.props["onPress"] === "function" && collectText(n) === "Create",
          )[0]!;
          expect(createBtn).toBeDefined();
          h.press(createBtn);
          await flush();

          const finalTree = h.render(`f1:${cfg.label}:after-create`);
          return { openCalls, createCalls, finalText: collectText(finalTree) };
        } finally {
          h.dispose();
        }
      };

      const primaryBound = await runCase({
        label: "primary-bound-global",
        repos: [{ path: realPrimary, name: "app", aliasPaths: [realChild], hasOverride: false }],
        settingsScope: "__global__",
        slug: "sql-safety",
        realCreate: true,
      });
      expect(primaryBound.openCalls[0]?.worktreePath).toBe(realPrimary);
      expect(primaryBound.createCalls[0]?.repoRoot).toBe(realPrimary);
      expect(existsSync(join(realChild, ".owlgate", "rubrics"))).toBe(false);
      expect(existsSync(join(realPrimary, ".owlgate", "rubrics", "sql-safety.md"))).toBe(true);
      expect(primaryBound.finalText).toContain("adr-discipline");
      expect(primaryBound.finalText).toContain("sql-safety");

      const childBound = await runCase({
        label: "child-bound-global",
        repos: [{ path: realChild, name: "app-fix", aliasPaths: [realPrimary], hasOverride: false }],
        settingsScope: "__global__",
        slug: "child-check",
      });
      expect(childBound.openCalls[0]?.worktreePath).toBe(realChild);
      expect(childBound.createCalls[0]?.repoRoot).toBe(realChild);

      const distinctSelected = await runCase({
        label: "distinct-selected-repo",
        repos: [
          { path: realPrimary, name: "app", aliasPaths: [realChild], hasOverride: false },
          { path: otherRoot, name: "other", aliasPaths: [otherAlias], hasOverride: false },
        ],
        settingsScope: otherAlias,
        slug: "other-check",
        followWorkspace: false,
      });
      expect(distinctSelected.openCalls[0]?.worktreePath).toBe(otherRoot);
      expect(distinctSelected.createCalls[0]?.repoRoot).toBe(otherRoot);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
