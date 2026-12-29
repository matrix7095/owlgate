import { afterEach, describe, expect, it } from "vitest";
import type { PipelineStepView } from "../../src/kernel/pipeline/types.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { auditDesignSystemInvariants } from "./helpers/orca-layout-validator.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, type MountedPanel, type VNode } from "./helpers/panel-harness.js";

const scenarios = loadPanelCheckScenarios();
const open: MountedPanel[] = [];
afterEach(() => { while (open.length > 0) open.pop()!.dispose(); });

const snapOf = (name: string) => scenarios[name]!.requests!["v1.snapshot"] as V1PanelSnapshot;
/** The scenario with other steps, newest first. */
async function show(name: string, change: (step: PipelineStepView) => readonly PipelineStepView[] = (step) => [step], state: "human" | "pass" = "human") {
  const { storage, requests } = scenarios[name]!, snap = snapOf(name), [group] = snap.pipelines!;
  const panel = mountPanel({ requests: { ...requests, "v1.snapshot": { ...snap, pipelines: [{ ...group!, state, steps: change(group!.steps[0]!) }] } }, initialStorage: storage!, locale: String(storage!["panel.locale"]) });
  open.push(panel);
  panel.setup();
  await panel.flush();
  return panel;
}
const buttons = (tree: unknown, label: string): VNode[] => findNodes(tree, (n) => n.type === "Button" && collectText(n.props["children"]) === label);

describe("a question that Oracle asks the owner", () => {
  it.each([
    ["timeline_owner", "复制答复", "推荐", ["修缓存键时，命令行要不要一起改？", "为什么要你定：会超出你确认过的范围", "只改面板", "改动小。", "面板和命令行一起改", "做了就收不回来", "把答复贴回原对话", "不答复的话：先停在这里，不改代码。"]],
    ["timeline_owner_en", "Copy answer", "Recommended", ["Should the cache key fix also cover the CLI?", "it goes beyond the scope that you approved", "Only the panel", "A small change.", "The panel and the CLI", "Cannot be undone", "Paste the answer into the original conversation", "Without an answer: the work stops here"]],
  ])("%s shows it with every option before the figures", async (name, copy, recommended, expected) => {
    const tree = (await show(name)).render(name), text = collectText(tree);
    let last = -1;
    for (const part of expected) {
      const at = text.indexOf(part);
      expect(at, part).toBeGreaterThan(last);
      last = at;
    }
    expect(last).toBeLessThan(text.indexOf("2.2M"));
    expect(buttons(tree, copy)).toHaveLength(2);
    expect(text.split(recommended)).toHaveLength(2);
    expect(auditDesignSystemInvariants(tree, { locale: name.endsWith("_en") ? "en" : "zh-CN" }).issues).toEqual([]);
  });

  it("says it once, and does not send the owner to a command", async () => {
    const text = collectText((await show("timeline_owner")).render("once"));
    expect(text.split("命令行要不要一起改")).toHaveLength(2);
    expect(text).not.toMatch(/owlgate why|请在原对话中查看选项/);
  });

  it.each([["timeline_owner", "复制答复"], ["timeline_owner_en", "Copy answer"]])(
    "copies the same English answer for the same choice from %s", async (name, button) => {
      const panel = await show(name, (step) => [{
        ...step, caseId: "plan-0a1b2c3d", ownerQuestion: snapOf("timeline_owner_en").pipelines![0]!.steps[0]!.ownerQuestion!,
      }]);
      panel.press(buttons(panel.render("before"), button)[1]!);
      await panel.flush();
      expect(panel.requestsSent.filter(({ method }) => method === "diagnostics.copy").map(({ payload }) => payload))
        .toEqual([{ text: "On the question of plan-0a1b2c3d: I choose “The panel and the CLI” (both)." }]);
    },
  );

  it("preserves the exact label from an older host in the English handoff", async () => {
    const panel = await show("timeline_owner", (step) => [{ ...step, caseId: "plan-0a1b2c3d" }]);
    panel.press(buttons(panel.render("before"), "复制答复")[1]!);
    await panel.flush();
    expect(panel.requestsSent.filter(({ method }) => method === "diagnostics.copy").map(({ payload }) => payload))
      .toEqual([{ text: "On the question of plan-0a1b2c3d: I choose “面板和命令行一起改” (both)." }]);
  });

  it("falls back to the pointer when an older host does not send the options", async () => {
    const tree = (await show("timeline_owner", ({ ownerQuestion: _, ...step }) => [step])).render("old host"), text = collectText(tree);
    expect(text).toContain("请在原对话中查看选项并决定");
    expect(text).toContain("owlgate why");
    expect(buttons(tree, "复制答复")).toHaveLength(0);
  });

  it("keeps an answered question in the list only", async () => {
    const answered = ({ ownerQuestion: _, ...step }: PipelineStepView): PipelineStepView => ({ ...step, key: "plan-2#1", caseId: "plan-2", verdict: "approve", conclusion: "APPROVE", summary: "按你的决定改" });
    const tree = (await show("timeline_owner", (step) => [answered(step), step], "pass")).render("answered");
    expect(buttons(tree, "复制答复")).toHaveLength(0);
    expect(collectText(tree)).toContain("命令行要不要一起改");
  });

  it("does not change a plan that waits for confirmation", async () => {
    const text = collectText((await show("timeline_confirm")).render("confirm"));
    expect(text).toContain("方案待你确认");
    expect(text).not.toContain("复制答复");
  });
});
