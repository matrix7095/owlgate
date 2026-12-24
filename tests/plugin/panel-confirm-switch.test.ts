import { describe, expect, it } from "vitest";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { applyPatchOptimistically } from "../../src/apps/plugin/panel/policy/optimistic.js";
import { buildDraftFromPolicy, GLOBAL_SCOPE } from "../../src/apps/plugin/panel/policy/draft.js";
import { validateConfigDraft } from "../../src/apps/plugin/panel/policy/validate.js";
import { mergePolicySavePatch, patchedPolicyKeys, subtractPolicySavePatch } from "../../src/apps/plugin/policy/patch.js";
import { emptyPolicySummary, policyObjectToSummaryView } from "../../src/apps/plugin/policy/summary.js";
import { type PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import { type RubricCatalogItemView, type V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, pickHostRow } from "./helpers/panel-harness.js";
import { mergeGlobalIntoRepoPolicy } from "../../src/apps/plugin/worker.js";

const policy = (oracle?: { confirm_plans: boolean }) =>
  ({ version: 1, roles: { oracle: [], reviewer: [] }, rules: [], ...(oracle ? { oracle } : {}) }) as unknown as OwlGatePolicy;
const view = (on: boolean | undefined, source: "repo" | "global" = "global") => policyObjectToSummaryView(policy(on === undefined ? undefined : { confirm_plans: on }), source, "/p.yaml");

describe("confirm-plans switch in the settings panel", () => {
  it("reads the saved value and keeps false for absent values and empty summaries", () => {
    expect(view(true).oracle).toEqual({ confirm_plans: true });
    expect(view(undefined).oracle).toEqual({ confirm_plans: false });
    expect(emptyPolicySummary("default", "").oracle).toEqual({ confirm_plans: false });
    expect(buildDraftFromPolicy(view(true), "@global", "local").confirmPlans).toBe(true);
  });

  it("saves only a changed switch and applies explicit true and false optimistically", () => {
    const base = view(true);
    const draft = buildDraftFromPolicy(base, "@global", "local");
    const unchanged = validateConfigDraft(draft, base);
    expect(unchanged.ok && unchanged.patch.oracle).toBeFalsy();
    const off = validateConfigDraft({ ...draft, confirmPlans: false }, base);
    expect(off.ok && off.patch).toEqual({ oracle: { confirm_plans: false } });
    const applied = applyPatchOptimistically(base, { oracle: { confirm_plans: false } }, "repo");
    expect(applied.oracle).toEqual({ confirm_plans: false });
    expect(applied.fieldSources?.["oracle.confirm_plans"]).toBe("repo");
    expect(buildDraftFromPolicy(applied, "/repo", "local").confirmPlans).toBe(false);
    expect(applyPatchOptimistically(view(false), { oracle: { confirm_plans: true } }, "global").oracle).toEqual({ confirm_plans: true });
  });

  it("tracks the key through retry patches and keeps a repo false over a global true", () => {
    expect(patchedPolicyKeys({ oracle: { confirm_plans: true } })).toEqual(["oracle.confirm_plans"]);
    expect(subtractPolicySavePatch({ oracle: { confirm_plans: true }, review: { max_rounds: 8 } }, { review: { max_rounds: 9 } })).toEqual({ oracle: { confirm_plans: true } });
    expect(subtractPolicySavePatch({ oracle: { confirm_plans: true } }, { oracle: { confirm_plans: false } })).toEqual({});
    expect(mergePolicySavePatch({ oracle: { confirm_plans: true } }, { review: { max_rounds: 7 } })).toEqual({ oracle: { confirm_plans: true }, review: { max_rounds: 7 } });

    const repo: PolicySummaryView = { ...view(false, "repo"), hashes: { global: "g1", repo: "r1" }, fieldSources: { "oracle.confirm_plans": "repo" } };
    const global: PolicySummaryView = { ...view(true), hashes: { global: "g2", repo: null }, fieldSources: { "oracle.confirm_plans": "global" } };
    expect(mergeGlobalIntoRepoPolicy(repo, global)?.oracle).toEqual({ confirm_plans: false });
    expect(mergeGlobalIntoRepoPolicy({ ...repo, fieldSources: { "oracle.confirm_plans": "global" } }, global)?.oracle).toEqual({ confirm_plans: true });
  });
});

const ZH_LABEL = "改代码前确认方案";
const openSettings = async (opts: { host?: string; cli?: string; scope?: string; policy?: (p: PolicySummaryView) => PolicySummaryView; catalog?: readonly RubricCatalogItemView[]; afterUnset?: (p: PolicySummaryView) => PolicySummaryView; createTemplate?: () => Promise<unknown> } = {}) => {
  const sc = loadPanelCheckScenarios()["settings_policy"]!;
  const base = sc.requests!["v1.snapshot"] as V1PanelSnapshot;
  const shown = (sc.requests!["v1.config.show"] as { policy: PolicySummaryView }).policy;
  let current = opts.policy ? opts.policy(shown) : shown;
  const snap = (p?: { hostId?: string }): V1PanelSnapshot => ({
    ...base, hostId: p?.hostId ?? "local", cliVersion: opts.cli ?? base.cliVersion,
    ...(base.policy && opts.policy ? { policy: opts.policy(base.policy) } : {}),
    ...(opts.catalog ? { rubricsCatalog: opts.catalog } : {}),
  });
  const h = mountPanel({
    initialStorage: { ...sc.storage, ...(opts.scope ? { settingsScope: opts.scope } : {}) },
    requests: {
      ...sc.requests, "v1.snapshot": snap,
      ...(opts.createTemplate ? { "v1.rubrics.createTemplate": opts.createTemplate } : {}),
      "v1.config.show": () => ({ ok: true, scope: "repo", policy: current }),
      ...(opts.afterUnset ? { "v1.config.unset": () => { current = opts.afterUnset!(shown); return { ok: true, policy: current, snapshot: snap() }; } } : {}),
    },
  });
  h.setup(); await h.flush();
  if (opts.host && opts.host !== "local") { pickHostRow(h, opts.host.replace(/^env:/, "")); await h.flush(); }
  return h;
};
const view2 = (h: { render: (label?: string) => unknown }) => h.render("settings");
const confirmSwitch = (panel: unknown) => findNodes(panel, (n) => n.type === "Switch" && n.props["label"] === ZH_LABEL)[0]!;
const section = (h: ReturnType<typeof mountPanel>) =>
  findNodes(view2(h), (n) => n.type === "Collapsible" && n.props["title"] === "准则")[0]!;
const select = (h: ReturnType<typeof mountPanel>, label: string) =>
  h.press(findNodes(section(h), (n) => n.type === "Button" && collectText(n) === label)[0]!);

describe("confirm-plans switch, mounted", () => {
  it.each([["/repo"], [GLOBAL_SCOPE]])("is read-only with an upgrade hint on a remote host with an older CLI (%s)", async (scope) => {
    const old = await openSettings({ host: "env:Gcp", cli: "1.9.0", scope });
    try {
      select(old, "Oracle");
      expect(confirmSwitch(view2(old)).props["disabled"]).toBe(true);
      expect(collectText(view2(old))).toContain("Gcp 的 CLI 版本过旧，升级后才能在这里切换。");
    } finally { old.dispose(); }
    for (const [host, cli] of [["env:Gcp", "1.10.5"], ["local", "1.9.0"]] as const) {
      const ok = await openSettings({ host, cli, scope });
      try {
        select(ok, "Oracle");
        expect(confirmSwitch(view2(ok)).props["disabled"]).toBe(false);
        expect(collectText(view2(ok))).not.toContain("CLI 版本过旧，升级后才能在这里切换");
      } finally { ok.dispose(); }
    }
  });

  it("keeps confirmation available without a catalog and preserves unsaved edits when switching groups", async () => {
    const h = await openSettings({ catalog: [], scope: GLOBAL_SCOPE });
    try {
      expect(section(h).props["defaultOpen"]).toBe(false);
      expect(confirmSwitch(view2(h))).toBeUndefined();
      select(h, "Oracle");
      expect(collectText(section(h))).not.toContain("新建准则模板");
      expect(findNodes(section(h), (n) => n.type === "Row" && Boolean(confirmSwitch(n)))).toHaveLength(0);
      h.change(confirmSwitch(view2(h)), true);
      select(h, "共用");
      expect(section(h).props["description"]).toBe("0 条启用 · 改前需确认");
      expect(confirmSwitch(view2(h))).toBeUndefined();
      select(h, "Oracle");
      expect(confirmSwitch(view2(h)).props["checked"]).toBe(true);
      expect(h.requestsSent.some((r) => r.method === "v1.config.save")).toBe(false);
    } finally { h.dispose(); }
  });

  it("keeps group and detail choices local to the selected scope without creating a draft", async () => {
    const h = await openSettings({ scope: "/repo" });
    try {
      select(h, "Oracle");
      h.press(findNodes(section(h), (n) => n.type === "IconButton" && n.props["label"] === "方案确认说明")[0]!);
      expect(collectText(section(h))).toContain("先出方案");
      h.press(findNodes(view2(h), (n) => n.type === "Button" && collectText(n) === "全局默认")[0]!);
      await h.flush();
      expect(confirmSwitch(view2(h))).toBeUndefined();
      select(h, "Oracle");
      expect(collectText(section(h))).not.toContain("先出方案");
      expect(h.requestsSent.some((r) => r.method === "v1.config.save")).toBe(false);
    } finally { h.dispose(); }
  });

  it("keeps the new scope's tab, details and input when a template reply arrives late", async () => {
    const reply = Promise.withResolvers<{ ok: boolean }>();
    const h = await openSettings({ scope: "/repo", catalog: SEVEN, createTemplate: () => reply.promise });
    const input = () => findNodes(section(h), (n) => n.type === "Input")[0]!;
    try {
      select(h, "+ 新建准则模板");
      h.change(input(), "old-rule");
      select(h, "创建");
      expect(h.requestsSent.some((r) => r.method === "v1.rubrics.createTemplate")).toBe(true);
      h.press(findNodes(view2(h), (n) => n.type === "Button" && collectText(n) === "全局默认")[0]!);
      await h.flush();
      select(h, "Oracle");
      h.press(findNodes(section(h), (n) => n.type === "IconButton" && n.props["label"] === "方案确认说明")[0]!);
      select(h, "+ 新建准则模板");
      h.change(input(), "new-rule");
      reply.resolve({ ok: true });
      await h.flush();
      expect(confirmSwitch(view2(h))).toBeDefined();
      expect(collectText(section(h))).toContain("先出方案");
      expect(input().props["value"]).toBe("new-rule");
    } finally { h.dispose(); }
  });

  it("resets only its own repo override", async () => {
    const withOverride = (p: PolicySummaryView): PolicySummaryView => ({ ...p, oracle: { confirm_plans: true }, fieldSources: { ...p.fieldSources, "oracle.confirm_plans": "repo" } });
    const after = (p: PolicySummaryView): PolicySummaryView => ({ ...p, oracle: { confirm_plans: false } });
    const h = await openSettings({ policy: withOverride, afterUnset: after });
    try {
      select(h, "Oracle");
      expect(confirmSwitch(view2(h)).props["checked"]).toBe(true);
      expect(collectText(view2(h))).toContain("本仓库覆盖 4 项");
      const reset = findNodes(section(h), (n) => n.type === "Button" && collectText(n).includes("仓库覆盖"))[0]!;
      h.press(reset); await h.flush();
      const unset = h.requestsSent.filter((r) => r.method === "v1.config.unset");
      expect(unset).toHaveLength(1);
      expect((unset[0]!.payload as { keys: string[] }).keys).toEqual(["oracle.confirm_plans"]);
      expect(confirmSwitch(view2(h)).props["checked"]).toBe(false);
      expect(collectText(view2(h))).toContain("本仓库覆盖 3 项");
    } finally { h.dispose(); }
  });
});

const rubric = (id: string, stages: readonly string[], tokens: number): RubricCatalogItemView => ({
  id: `owlgate/${id}`, namespace: "owlgate", version: 1, description: id, roles: stages.includes("review") ? ["reviewer"] : ["oracle"], stages,
  paths: ["**/*"], defaultEnforcement: "advisory", estimatedTokens: tokens, sourcePath: `policy/rubrics/${id}.md`, hasPrecheck: false, preview: id,
} as RubricCatalogItemView);
// Seven rubrics whose per-stage totals match the owner's repo: review 793, plan 533, decide 370.
const SEVEN = [
  rubric("lean", ["review"], 150), rubric("comments", ["review"], 143), rubric("adr", ["review", "plan"], 130),
  rubric("ledger", ["review", "plan", "decide"], 272), rubric("behavior", ["review", "decide"], 98),
  rubric("sharpen", ["plan"], 131), rubric("premortem", ["decide"], 0),
];

describe("per-stage rubric budget, mounted", () => {
  it("keeps the stage warning visible across groups and shows numbers only on demand", async () => {
    const h = await openSettings({ catalog: SEVEN, policy: (p) => ({ ...p, rubrics: { max_tokens_per_stage: 800, items: {} } }) });
    try {
      const toggleUsage = () => h.press(findNodes(section(h), (n) => n.type === "ListItem" && collectText(n).includes("用量详情"))[0]!);
      expect(collectText(section(h))).toContain("7 条启用");
      for (const label of ["Reviewer", "Oracle", "共用"]) {
        select(h, label);
        expect(collectText(section(h))).toContain("审查用量接近上限");
        expect(collectText(section(h))).not.toContain("/800");
      }
      toggleUsage();
      const text = collectText(section(h));
      for (const row of ["审查 793/800 tok", "方案 533/800 tok", "决策 370/800 tok", "系统底座"]) expect(text).toContain(row);
      toggleUsage();
      expect(collectText(section(h))).not.toContain("/800");
    } finally { h.dispose(); }
    const one = await openSettings({ catalog: [rubric("lean", ["review"], 150)] });
    try {
      expect(collectText(section(one))).not.toContain("接近上限");
      expect(collectText(section(one))).not.toContain("150/");
    } finally { one.dispose(); }
  });
});
