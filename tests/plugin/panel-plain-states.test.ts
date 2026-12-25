import { afterEach, describe, expect, it } from "vitest";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { auditDesignSystemInvariants } from "./helpers/orca-layout-validator.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, type MountedPanel, type PanelCheckScenario, type VNode } from "./helpers/panel-harness.js";

const scenarios = loadPanelCheckScenarios();
const open: MountedPanel[] = [];
afterEach(() => { while (open.length > 0) open.pop()!.dispose(); });

async function show(scenario: PanelCheckScenario, extra: { readonly storage?: Record<string, unknown>; readonly requests?: Record<string, unknown> } = {}) {
  const storage = { ...scenario.storage, ...extra.storage }, panel = mountPanel({ requests: { ...scenario.requests, ...extra.requests }, initialStorage: storage, locale: String(storage["panel.locale"] ?? "zh-CN") });
  open.push(panel);
  panel.setup();
  await panel.flush();
  return panel;
}
const snapOf = (name: string) => scenarios[name]!.requests!["v1.snapshot"] as V1PanelSnapshot;
const button = (tree: unknown, label: RegExp): VNode => {
  const found = findNodes(tree, (n) => n.type === "Button" && label.test(collectText(n.props["children"])))[0];
  expect(found, String(label)).toBeDefined();
  return found!;
};
const spinners = (tree: unknown) => findNodes(tree, (n) => n.type === "Spinner");

describe("a push only reminds, so the panel does not promise a review", () => {
  it.each([["timeline_worktree_empty", "现在送审会由 Codex · gpt-6.2-astra 审查"], ["timeline_worktree_empty_en", "A review now would run on Codex · gpt-6.2-astra"]])("%s", async (name, expected) => {
    const text = collectText((await show(scenarios[name]!)).render(name));
    expect(text).toContain(expected);
    expect(text).not.toMatch(/下次 push|next push/i);
  });

  it.each(["project", "host"])("nor does the empty %s view", async (listScope) => {
    const scenario = scenarios["timeline_worktree_empty"]!, panel = await show(scenario, {
      storage: { listScope }, requests: { "v1.snapshot": { ...snapOf("timeline_worktree_empty"), pipelines: [] }, "v1.workspaceHost": null },
    });
    expect(collectText(panel.render(listScope))).not.toMatch(/下次 push/);
  });
});

describe("a plan that is not worth doing", () => {
  it.each([["timeline_no_change", "不值得做", "什么时候再看：有用户反馈切换主机超过 1 秒"], ["timeline_no_change_en", "Not worth it", "Look again when: a user reports"]])("%s says so, with the whole reason and the condition", async (name, word, condition) => {
    const panel = await show(scenarios[name]!), tree = panel.render(name), text = collectText(tree);
    expect(text).toContain(word);
    expect(text).toContain(condition);
    expect(text).not.toMatch(/NO_CHANGE/);
    const told = findNodes(tree, (n) => n.type === "Text" && [word, "●"].includes(collectText(n)));
    expect(told.map((n) => n.props["tone"])).toEqual(told.map(() => "neutral"));
    const reason = snapOf(name).pipelines![0]!.steps[0]!.summary!;
    expect(findNodes(tree, (n) => n.type === "Text" && collectText(n).includes(reason)).map((n) => Boolean(n.props["truncate"]))).toEqual([false]);
  });

  it("does not count as let through in the wider views", async () => {
    const scenario = scenarios["timeline_no_change"]!;
    for (const listScope of ["project", "host"]) {
      const text = collectText((await show(scenario, { storage: { listScope } })).render(listScope));
      expect(text).toContain("不值得做");
      expect(text).not.toMatch(/放行|NO_CHANGE/);
    }
  });

  it("keeps the condition out when an older host does not send it", async () => {
    const snap = snapOf("timeline_no_change"), [group] = snap.pipelines!, { revisitWhen: _, ...step } = group!.steps[0]!;
    const text = collectText((await show(scenarios["timeline_no_change"]!, { requests: { "v1.snapshot": { ...snap, pipelines: [{ ...group!, steps: [step] }] } } })).render("old host"));
    expect(text).toContain("不值得做");
    expect(text).not.toContain("什么时候再看");
  });
});

describe("old data does not look alive", () => {
  it.each(["worktree", "project", "host"])("shows no spinner in the %s view while the host cannot be reached", async (listScope) => {
    const tree = (await show(scenarios["offline"]!, { storage: { listScope } })).render(listScope);
    expect(collectText(tree)).toContain("进行中");
    expect(spinners(tree)).toHaveLength(0);
  });

  it("still shows it for fresh data", async () => {
    expect(spinners((await show(scenarios["timeline_worktree"]!)).render("fresh")).length).toBeGreaterThan(0);
  });
});

describe("the first load fails", () => {
  it.each(["error_no_snapshot", "error_no_snapshot_en"])("%s names one way on, the button", async (name) => {
    const tree = (await show(scenarios[name]!)).render(name);
    expect(findNodes(tree, (n) => n.type === "Text").map(collectText).join(" ")).not.toMatch(/刷新|refresh/i);
    expect(findNodes(tree, (n) => n.type === "Button" && /^(?:重试|Retry)$/.test(collectText(n.props["children"])))).toHaveLength(1);
  });
});

describe("the settings form", () => {
  it("draws the button that drops the changes as a button", async () => {
    const panel = await show(scenarios["settings_policy_dirty"]!);
    panel.press(button(panel.render("dirty"), /^全局默认$/));
    const tree = panel.render("asks", { validateDesignSystem: false });
    expect(collectText(tree)).toContain("当前范围有未保存的修改");
    expect(auditDesignSystemInvariants(tree, { locale: "zh-CN" }).issues).toEqual([]);
    expect(findNodes(tree, (n) => n.type === "Button" && collectText(n.props["children"]) === "放弃修改").every((n) => n.props["variant"] === "outline")).toBe(true);
  });

  it.each(["settings_policy_dirty", "settings_policy_dirty_en"])("%s keeps two fields side by side level when one shows an error", async (name) => {
    const rows = findNodes((await show(scenarios[name]!)).render(name), (n) => (n.type === "Row" || n.props["columns"] === 2) && findNodes(n.props["children"], (c) => c.type === "Field").length === 2);
    expect(rows.length).toBeGreaterThan(0);
    // Two columns of a grid are level by themselves. A row centers its parts, unless it is told not to.
    expect(rows.filter((n) => n.type === "Row").every((n) => n.props["align"] === "start")).toBe(true);
    // A line above only one of the two inputs would push that input down.
    for (const row of rows) expect(new Set(findNodes(row.props["children"], (n) => n.type === "Field").map((n) => Boolean(n.props["description"]))).size).toBe(1);
  });
});
