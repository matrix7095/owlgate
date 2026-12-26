import { describe, expect, it } from "vitest";
import { patchToRestore, unrestorableKeys } from "../../src/apps/plugin/policy/restore.js";
import { applyPatchOptimistically } from "../../src/apps/plugin/panel/policy/optimistic.js";
import type { PolicySavePatch, PolicySummaryView } from "../../src/apps/plugin/views/policy.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel } from "./helpers/panel-harness.js";

/** A click that drops settings can be taken back, and a save that failed can be tried again. */

const scenario = () => loadPanelCheckScenarios()["settings_policy"]!;
const shownPolicy = () => (scenario().requests!["v1.config.show"] as { policy: PolicySummaryView }).policy;
const sources = (policy: PolicySummaryView, keys: readonly string[]): PolicySummaryView => ({ ...policy, fieldSources: Object.fromEntries(keys.map((key) => [key, "repo" as const])) });

describe("the change that brings the project's own values back", () => {
  const base = shownPolicy();
  const before: PolicySummaryView = {
    ...sources({
      ...base, crossFamily: { reviewer: "any", oracle: "prefer_cross" }, review: { ...base.review, max_rounds: 9 }, quota: { agents: { codex: { weekly: 20 } } },
      rubrics: { max_tokens_per_stage: 900, items: { tests: { enforcement: "blocking", paths: ["src/**"] } } }, oracle: { confirm_plans: true },
      delegation: { ...base.delegation!, enabled: false, quiet_window: null, allowed_paths: ["docs/**"] },
    }, ["cross_family.reviewer", "roles.reviewer", "review.max_rounds", "quota.agents.codex", "rubrics.max_tokens_per_stage", "rubrics.items.tests", "oracle.confirm_plans", "delegation.enabled", "delegation.quiet_window", "delegation.allowed_paths"]),
    rubricFieldSources: { tests: { enforcement: "repo", paths: "repo" } },
  };
  const keys = Object.keys(before.fieldSources!);

  it("holds every value that was dropped, and nothing that was inherited", () => {
    expect(unrestorableKeys(before, keys)).toEqual([]);
    expect(patchToRestore(before, keys)).toEqual({
      cross_family: { reviewer: "any" }, roles: { reviewer: before.reviewerCandidates }, review: { max_rounds: 9 }, quota: { agents: { codex: { weekly: 20 } } },
      rubrics: { max_tokens_per_stage: 900, items: { tests: { enforcement: "blocking", paths: ["src/**"] } } }, oracle: { confirm_plans: true },
      delegation: { enabled: false, quiet_window: null, allowed_paths: ["docs/**"] },
    });
    // One button resets two settings at once, also when the project has only one of them.
    expect(patchToRestore(before, ["roles.oracle", "cross_family.reviewer"])).toEqual({ cross_family: { reviewer: "any" } });
  });

  it("writes only the rubric subfields owned by the repo, and refuses to guess without provenance", () => {
    const onlyEnforcement: PolicySummaryView = { ...before, rubricFieldSources: { tests: { enforcement: "repo", paths: "global" } } };
    expect(patchToRestore(onlyEnforcement, ["rubrics.items.tests"])).toEqual({ rubrics: { items: { tests: { enforcement: "blocking" } } } });
    const onlyPaths: PolicySummaryView = { ...before, rubricFieldSources: { tests: { enforcement: "global", paths: "repo" } } };
    expect(patchToRestore(onlyPaths, ["rubrics.items.tests"])).toEqual({ rubrics: { items: { tests: { paths: ["src/**"] } } } });
    const { rubricFieldSources: _missing, ...legacy } = before;
    expect(unrestorableKeys(legacy, ["rubrics.items.tests"])).toEqual(["rubrics.items.tests"]);
    expect(patchToRestore(legacy, ["rubrics.items.tests"])).toBeNull();
  });

  it("offers nothing when the panel does not know one of the values", () => {
    const own = ["rules", "review.timeout_minutes", "review.max_rounds"], policy = sources(before, own);
    expect(unrestorableKeys(policy, own)).toEqual(["rules", "review.timeout_minutes"]);
    expect(patchToRestore(policy, own)).toBeNull();
    expect(unrestorableKeys(sources({ ...before, delegation: { ...before.delegation!, allowed_paths: null } }, ["delegation.allowed_paths"]), ["delegation.allowed_paths"])).toEqual(["delegation.allowed_paths"]);
    expect(patchToRestore(sources(before, []), ["review.max_rounds"])).toBeNull();
  });
});

async function openSettings(change: { readonly policy?: PolicySummaryView; readonly save?: (payload: { patch: PolicySavePatch }) => unknown; readonly unset?: () => unknown } = {}) {
  const sc = scenario(), first = change.policy ?? shownPolicy(), snapshot = sc.requests!["v1.snapshot"] as V1PanelSnapshot;
  let current = first;
  const h = mountPanel({
    initialStorage: { ...sc.storage, settingsScope: "/repo" },
    requests: {
      ...sc.requests, "v1.snapshot": { ...snapshot, ...(snapshot.policy ? { policy: first } : {}) }, "v1.config.show": () => ({ ok: true, scope: "repo", policy: current }),
      "v1.config.unset": change.unset ?? (() => {
        current = { ...first, fieldSources: {}, hashes: { global: "g", repo: null } };
        return { ok: true, policy: current };
      }),
      "v1.config.save": change.save ?? (({ patch }: { patch: PolicySavePatch }) => {
        current = applyPatchOptimistically(current, patch, "repo");
        return { ok: true, policy: current };
      }),
    },
  });
  h.setup(); await h.flush();
  return h;
}
type Harness = Awaited<ReturnType<typeof openSettings>>;
const button = (h: Harness, label: string) => findNodes(h.render("settings"), (n) => n.type === "Button" && collectText(n) === label)[0];
const press = async (h: Harness, label: string) => { h.press(button(h, label)!); await h.flush(); };
const input = (h: Harness, value: string) => findNodes(h.render("settings"), (n) => n.type === "Input" && n.props["value"] === value)[0];
const saves = (h: Harness) => h.requestsSent.filter(({ method }) => method === "v1.config.save").map(({ payload }) => payload as { patch: PolicySavePatch; expectHash?: string; scope: string });

describe("undo after the overrides are cleared", () => {
  it("writes the old values back with one click", async () => {
    const h = await openSettings();
    try {
      await press(h, "清除覆盖");
      expect(collectText(h.render("settings"))).toContain("已恢复继承全局设置");
      expect(button(h, "清除覆盖")).toBeUndefined();
      await press(h, "撤销");
      const own = Object.keys(shownPolicy().fieldSources!).filter((key) => shownPolicy().fieldSources![key] === "repo");
      expect(saves(h)).toHaveLength(1);
      expect(saves(h)[0]).toMatchObject({ scope: "repo", expectHash: "absent", patch: patchToRestore(shownPolicy(), own)! });
      expect(collectText(h.render("settings"))).toContain("已撤销，恢复了本仓库的设置");
      expect(button(h, "清除覆盖")).toBeDefined();
      expect(button(h, "撤销")).toBeUndefined();
    } finally { h.dispose(); }
  });

  it("goes away with the receipt and with the scope, and waits while there are unsaved edits", async () => {
    const h = await openSettings();
    try {
      await press(h, "清除覆盖");
      h.change(input(h, "6")!, "8");
      expect(button(h, "撤销")!.props["disabled"]).toBe(true);
      await press(h, "放弃修改");
      expect(button(h, "撤销")!.props["disabled"]).toBeFalsy();
      await press(h, "全局默认");
      expect(button(h, "撤销")).toBeUndefined();
    } finally { h.dispose(); }
  });

  it("says before the click what cannot come back, and then offers no undo", async () => {
    const policy = shownPolicy(), h = await openSettings({ policy: { ...policy, fieldSources: { ...policy.fieldSources, rules: "repo", "review.timeout_minutes": "repo" } } });
    try {
      expect(button(h, "清除覆盖")!.props["tooltip"]).toBe("这会把策略文件里的 rules、review.timeout_minutes 也删掉，这几项不能在这里撤销。");
      await press(h, "清除覆盖");
      expect(collectText(h.render("settings"))).toContain("已恢复继承全局设置");
      expect(button(h, "撤销")).toBeUndefined();
    } finally { h.dispose(); }
    const plain = await openSettings();
    try { expect(button(plain, "清除覆盖")!.props["tooltip"]).toBeUndefined(); } finally { plain.dispose(); }
  });

  it("restores only the repo-owned rubric subfields after Clear overrides -> Undo", async () => {
    const rubricId = "owlgate/reviewer-new-comments", key = `rubrics.items.${rubricId}`;
    const base = shownPolicy();
    const withRubric = (rubricFieldSources: NonNullable<PolicySummaryView["rubricFieldSources"]>): PolicySummaryView => ({
      ...base,
      fieldSources: { [key]: "repo" },
      rubricFieldSources,
      rubrics: { max_tokens_per_stage: 800, items: { [rubricId]: { enforcement: "advisory", paths: ["src/**"] } } },
    });

    const repoA = await openSettings({ policy: withRubric({ [rubricId]: { enforcement: "repo", paths: "repo" } }) });
    try {
      await press(repoA, "清除覆盖");
      await press(repoA, "撤销");
      expect(saves(repoA)[0]?.patch).toEqual({ rubrics: { items: { [rubricId]: { enforcement: "advisory", paths: ["src/**"] } } } });
    } finally { repoA.dispose(); }

    const repoB = await openSettings({ policy: withRubric({ [rubricId]: { enforcement: "repo", paths: "global" } }) });
    try {
      await press(repoB, "清除覆盖");
      await press(repoB, "撤销");
      expect(saves(repoB)[0]?.patch).toEqual({ rubrics: { items: { [rubricId]: { enforcement: "advisory" } } } });
    } finally { repoB.dispose(); }
  });

  it("warns on both Clear overrides and rubric SourceReset when rubric provenance is missing, and offers no undo", async () => {
    const rubricId = "owlgate/reviewer-new-comments", key = `rubrics.items.${rubricId}`;
    const base = shownPolicy();
    const legacyPolicy: PolicySummaryView = {
      ...base,
      fieldSources: { ...base.fieldSources, [key]: "repo" },
      rubrics: { max_tokens_per_stage: 800, items: { [rubricId]: { enforcement: "advisory", paths: ["src/**"] } } },
    };
    const h = await openSettings({ policy: legacyPolicy });
    try {
      expect(button(h, "清除覆盖")!.props["tooltip"]).toBe(`这会把策略文件里的 ${key} 也删掉，这几项不能在这里撤销。`);
      const rubricRow = findNodes(h.render("settings"), (n) => n.type === "List" && n.props["label"] === `rubric:${rubricId}`)[0]!;
      const item = findNodes(rubricRow, (n) => n.type === "ListItem" && typeof n.props["onPress"] === "function")[0]!;
      h.press(item); await h.flush();
      const resetBtns = findNodes(h.render("settings"), (n) => n.type === "Button" && collectText(n) === "仓库覆盖 ↺" && String(n.props["tooltip"] ?? "").includes(key));
      expect(resetBtns).toHaveLength(1);
      h.press(resetBtns[0]!); await h.flush();
      expect(collectText(h.render("settings"))).toContain("已恢复继承全局设置");
      expect(button(h, "撤销")).toBeUndefined();
    } finally { h.dispose(); }
  });

  it("offers nothing when the host refused", async () => {
    const h = await openSettings({ unset: () => ({ ok: false, error: "disk full" }) });
    try {
      await press(h, "清除覆盖");
      expect(collectText(h.render("settings"))).toContain("disk full");
      expect(button(h, "撤销")).toBeUndefined();
    } finally { h.dispose(); }
  });
});

describe("a save that failed", () => {
  it("keeps the edits, so a second click can save them", async () => {
    let tries = 0;
    const h = await openSettings({ save: ({ patch }) => { tries += 1; return tries === 1 ? { ok: false, error: "Timed out" } : { ok: true, policy: applyPatchOptimistically(shownPolicy(), patch, "repo") }; } });
    try {
      h.change(input(h, "6")!, "8");
      await press(h, "保存");
      const text = collectText(h.render("settings"));
      expect(text).toContain("没有保存成功，你的修改还在，可以再存一次");
      expect(text).toContain("Timed out");
      expect(text).toContain("未保存");
      expect(input(h, "8")).toBeDefined();
      await press(h, "保存");
      expect(saves(h).map(({ patch }) => patch)).toEqual([{ review: { max_rounds: 8 } }, { review: { max_rounds: 8 } }]);
      expect(collectText(h.render("settings"))).toContain("配置已保存");
    } finally { h.dispose(); }
  });

  it("can still be thrown away", async () => {
    const h = await openSettings({ save: () => ({ ok: false, error: "Timed out" }) });
    try {
      h.change(input(h, "6")!, "8");
      await press(h, "保存");
      await press(h, "放弃修改");
      expect(input(h, "8")).toBeUndefined();
      expect(input(h, "6")).toBeDefined();
    } finally { h.dispose(); }
  });
});
