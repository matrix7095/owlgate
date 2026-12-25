import { afterEach, describe, expect, it } from "vitest";
import type { WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
import { describeStatusBar } from "../../src/apps/plugin/status-bar/text.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { auditDesignSystemInvariants } from "./helpers/orca-layout-validator.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, type MountedPanel } from "./helpers/panel-harness.js";

const scenarios = loadPanelCheckScenarios();
const open: MountedPanel[] = [];
afterEach(() => { while (open.length > 0) open.pop()!.dispose(); });

const snapOf = (name: string) => scenarios[name]!.requests!["v1.snapshot"] as V1PanelSnapshot;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
/** Five projects. What waits for the owner has not moved for the longest time. */
function manyProjects(name = "timeline_host"): V1PanelSnapshot {
  const snap = snapOf(name), [, passed, human] = snap.pipelines as WorktreePipelineView[];
  const place = (base: WorktreePipelineView, repo: string, minutes: number): WorktreePipelineView => ({ ...base, worktreePath: `/${repo}/wt-${repo}`, repo: `/${repo}`, updatedAt: ago(minutes), steps: base.steps.map((step) => ({ ...step, key: `${repo}-${step.key}`, caseId: `${repo}-${step.caseId}` })) });
  const repos = ["docs", "api", "web", "ops", "late"], pipelines = [...repos.slice(0, 4).map((repo, i) => place(passed!, repo, 5 + i)), place(human!, "late", 300)];
  return { ...snap, repos: repos.map((repo) => ({ path: `/${repo}`, name: repo, hasOverride: false, aliasPaths: [`/${repo}/wt-${repo}`] })), pipelines } as V1PanelSnapshot;
}
async function show(name: string, snap: V1PanelSnapshot) {
  const { storage, requests } = scenarios[name]!, panel = mountPanel({ requests: { ...requests, "v1.snapshot": snap }, initialStorage: storage!, locale: String(storage!["panel.locale"]) });
  open.push(panel);
  panel.setup();
  await panel.flush();
  return panel;
}

describe("the host view", () => {
  it.each([["timeline_host", "等你处理", "审查 R3 · 3 轮未达成一致", "全部 5"], ["timeline_host_en", "Waiting for you", "Review R3 · No agreement after 3 rounds", "All 5"]])("%s puts what waits for the owner on top, with the reason", async (name, title, reason, filter) => {
    const panel = await show(name, manyProjects(name)), tree = panel.render(name), text = collectText(tree);
    expect(text.indexOf(title)).toBeGreaterThan(-1);
    expect(text.indexOf(title)).toBeLessThan(text.indexOf(filter));
    expect(text.indexOf(reason)).toBeLessThan(text.indexOf(filter));
    expect(auditDesignSystemInvariants(tree, { locale: name.endsWith("_en") ? "en" : "zh-CN" }).issues).toEqual([]);
    // The list below keeps its order: the newest first.
    expect(findNodes(tree, (n) => n.type === "Collapsible").map((n) => n.props["title"])).toEqual(["docs", "api", "web", "ops", "late"]);

    const block = findNodes(tree, (n) => n.type === "List" && n.props["label"] === title)[0]!;
    panel.press(findNodes(block, (n) => n.type === "ListItem")[0]!);
    await panel.flush();
    expect(collectText(panel.render("opened"))).toContain("wt-late");
    expect(collectText(panel.render("opened"))).not.toContain("wt-docs");
  });

  it.each(["timeline_host", "timeline_project"])("%s accounts for passed and skipped worktrees together", async (name) => {
    const snap = snapOf(name), passed = snap.pipelines[1]!;
    const pipelines = Array.from({ length: 13 }, (_, i) => ({
      ...passed, worktreePath: i ? `/repo/wt-${i}` : passed.worktreePath,
      steps: i < 11 ? passed.steps : [{ ...passed.steps[0]!, verdict: "skipped" as const }],
    }));
    const tree = (await show(name, { ...snap, pipelines })).render("mixed");
    expect(collectText(tree)).toContain("11 已放行");
    expect(collectText(tree)).toContain("2 已跳过");
    expect(collectText(tree)).not.toContain("全部放行");
    if (name === "timeline_host") {
      expect(findNodes(tree, (n) => n.type === "Collapsible")[0]!.props["description"]).toBe("13 · 11 已放行 · 2 已跳过");
    }
  });

  it("has no such block when nothing waits, and an error of a worker is not one", async () => {
    const snap = manyProjects(), passed = snap.pipelines.slice(0, 4), failed = { ...snap.pipelines[4]!, steps: [{ ...snap.pipelines[4]!.steps[0]!, verdict: "error" as const, conclusion: "ERROR" }] };
    for (const pipelines of [passed, [...passed, failed]]) expect(collectText((await show("timeline_host", { ...snap, pipelines })).render("quiet"))).not.toContain("等你处理");
  });

  it("names the filter after what it shows: everything that has not passed", async () => {
    const text = collectText((await show("timeline_host", manyProjects())).render("filter"));
    expect(text).toContain("未通过 1");
    expect(text).not.toContain("待处理");
  });
});

describe("the status bar", () => {
  const online = manyProjects(), quiet = { ...online, pipelines: online.pipelines.slice(0, 4) } as V1PanelSnapshot, resting = snapOf("delegation_active"), noon = Date.parse("2026-12-25T12:00:00+08:00"); // Outside the quiet window.
  it("counts what waits for the owner instead of saying that all is normal", () => {
    expect(describeStatusBar(online, "zh-CN", noon)).toMatchObject({ text: "OwlGate · 1 件等你", tone: "neutral" });
    expect(describeStatusBar(online, "en", noon).text).toBe("OwlGate · 1 waiting for you");
    expect(describeStatusBar(quiet, "zh-CN", noon).text).not.toContain("等你");
  });

  it("keeps the time that is left while the agents decide alone", () => {
    expect(describeStatusBar(resting, "zh-CN")).toMatchObject({ text: expect.stringMatching(/^OwlGate · 托管中 · 剩 .+ · 1 件等你$/), tone: "success" });
  });

  it("does not count on old data or while all is paused", () => {
    expect(describeStatusBar({ ...online, dataStale: true, hostError: "timeout" } as V1PanelSnapshot, "zh-CN").text).toContain("同步失败");
    expect(describeStatusBar({ ...online, paused: true }, "zh-CN").text).toContain("已暂停");
  });
});
