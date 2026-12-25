import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel, type MountedPanel } from "./helpers/panel-harness.js";
import { serializePanelStructure } from "./helpers/orca-layout-validator.js";
import { roundPreview, summarizeRounds } from "../../src/apps/plugin/review-diagnostics.js";

// Fixture times sit up to 25 minutes before "now", and "today" starts at local midnight, so run at a fixed noon.
const CLOCK_MS = new Date(2026, 11, 11, 12, 0, 0).getTime();
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: CLOCK_MS }); });

const sample = { path: "/repo/ratfish", caseId: "private-case", agent: "codex", round: 2,
  durationMs: 5000, startedAt: new Date(CLOCK_MS - 60_000).toISOString(), outcome: "BLOCK" as const };
function mount(requests = {}) {
  const scenario = loadPanelCheckScenarios().timeline_worktree_en!;
  return mountPanel({
    locale: "en", initialStorage: scenario.storage!,
    requests: { ...scenario.requests, "reviewDiagnostics.list": [sample, { ...sample, path: "/another", caseId: "other" }],
      "diagnostics.copy": { ok: true }, ...requests },
  });
}
function button(h: MountedPanel, pattern: RegExp) {
  const node = findNodes(h.render(), (n) => n.type === "Button" && pattern.test(collectText(n)))[0];
  if (!node) throw Error("Missing " + pattern + " in " + collectText(h.render()));
  return node;
}
const OPEN = /^Review stats$/;
const pickTab = (h: MountedPanel, scope: string) => h.change(findNodes(h.render(), (n) => n.type === "Tabs")[0]!, scope);
describe("review diagnostics", () => {
  it("has a button of its own, the existing scope, and a separate copy action", async () => {
    const h = mount();
    try {
      h.setup(); await h.flush();
      const open = button(h, OPEN);
      expect(open.props["tooltip"]).toContain("diagnostics");
      expect(h.requestsSent.some((r) => r.method.startsWith("reviewDiagnostics."))).toBe(false);
      h.press(open); await h.flush();
      expect(collectText(h.render())).toContain("Rounds 1");
      expect(serializePanelStructure(h.render())).toMatchSnapshot();
      pickTab(h, "host");
      expect(collectText(h.render())).toContain("Rounds 2");
      expect(h.requestsSent.some((r) => r.method === "diagnostics.copy")).toBe(false);
      h.press(button(h, /^Copy host summary$/)); await h.flush();
      const payload = h.requestsSent.find((r) => r.method === "diagnostics.copy")?.payload as { text: string };
      expect(JSON.parse(payload.text)).toMatchObject({ scope: "host", rounds: 2, medianMs: 5000 });
      expect(payload.text).not.toMatch(/private|ratfish|codex|another/);
      h.press(button(h, OPEN));
      expect(collectText(h.render())).not.toContain("Review diagnostics");
    } finally { h.dispose(); }
  });
  it("keeps an empty worktree empty, follows the project, and closes for delegation", async () => {
    const h = mount({ "reviewDiagnostics.list": [{ ...sample, path: "/repo/amphipod" }] });
    try {
      h.setup(); await h.flush();
      h.press(button(h, OPEN)); await h.flush();
      expect(collectText(h.render())).toContain("No reviews in this window");
      pickTab(h, "project");
      expect(collectText(h.render())).toContain("Copy project summary");
      h.press(button(h, /^Delegate$/));
      expect(collectText(h.render())).not.toContain("Review diagnostics");
      expect(h.requestsSent.some((r) => r.method === "reviewDiagnostics.trace")).toBe(false);
    } finally { h.dispose(); }
  });
  it("includes aliases and closed project worktrees beyond the timeline without sharing their names", async () => {
    const h = mount({ "reviewDiagnostics.list": [
      sample,
      { ...sample, path: "/repo/rorqual", caseId: "alias" },
      { ...sample, path: "/closed/old-wt", repo: "/repo", caseId: "closed", startedAt: new Date(Date.now() - 5 * 86400000).toISOString() },
      { ...sample, path: "/closed/second", repo: "matrix7095/owlgate", caseId: "historical" },
      { ...sample, path: "/other/krill", repo: "/other", caseId: "unrelated", durationMs: 999999 },
    ] });
    try {
      h.setup(); await h.flush();
      h.press(button(h, OPEN)); await h.flush();
      pickTab(h, "project");
      h.change(findNodes(h.render(), (n) => n.type === "Select" && n.props["label"] === "Review window")[0]!, "week");
      expect(collectText(h.render())).toContain("Rounds 4");
      h.press(button(h, /^Copy project summary$/)); await h.flush();
      const payload = h.requestsSent.find((r) => r.method === "diagnostics.copy")?.payload as { text: string };
      expect(JSON.parse(payload.text)).toMatchObject({ rounds: 4, verdicts: 4, timed: 4, medianMs: 5000 });
      expect(payload.text).not.toMatch(/repo|rorqual|closed|historical|matrix7095|private|krill|caseId/);
      h.press(button(h, /Browse rounds/));
      expect(collectText(h.render())).toContain("old-wt");
      expect(findNodes(h.render(), (n) => n.type === "Button" && collectText(n).startsWith("Round "))).toHaveLength(4);
    } finally { h.dispose(); }
  });
  it("keeps paired diagnostics entirely on the visible snapshot", async () => {
    const scenario = loadPanelCheckScenarios().timeline_question_en!;
    const h = mountPanel({ locale: "en", requests: scenario.requests!, initialStorage: scenario.storage! });
    try {
      h.setup(); await h.flush();
      h.press(button(h, OPEN)); await h.flush();
      expect(collectText(h.render())).toContain("Visible snapshot only");
      expect(h.requestsSent.some((r) => r.method.startsWith("reviewDiagnostics."))).toBe(false);
    } finally { h.dispose(); }
  });
  it("copies only the preview, and requires confirmation for a selected status line", async () => {
    const h = mount({ "reviewDiagnostics.trace": (p: { excerpts: boolean }) => ({
      reason: "partial", events: [{ kind: "result", call: 1, atMs: 150 }],
      ...(p.excerpts ? { excerpts: [{ event: 1, text: "Process exited with code 0" }] } : {}),
    }) });
    try {
      h.setup(); await h.flush();
      h.press(button(h, OPEN)); await h.flush();
      h.press(button(h, /Browse rounds/)); h.press(button(h, /^Round 2/)); await h.flush();
      h.press(button(h, /Select a tool status/)); await h.flush();
      h.change(findNodes(h.render(), (n) => n.type === "Select" && String(n.props["label"]).includes("tool status"))[0]!, "0");
      expect(button(h, /Copy selected/).props["disabled"]).toBe(true);
      h.change(findNodes(h.render(), (n) => n.type === "Switch")[0]!, true);
      const preview = findNodes(h.render(), (n) => n.type === "CodeView")[0]!.props["code"];
      h.press(button(h, /Copy selected/)); await h.flush();
      expect(h.requestsSent.find((r) => r.method === "diagnostics.copy")?.payload).toEqual({ text: preview });
      expect(preview).toContain("Process exited");
    } finally { h.dispose(); }
  });
  it("ignores late traces after closing and reopening, even on the same host", async () => {
    let finish!: (r: unknown) => void;
    const h = mount({ "reviewDiagnostics.trace": () => new Promise((resolve) => { finish = resolve; }) });
    try {
      h.setup(); await h.flush();
      h.press(button(h, OPEN)); await h.flush();
      h.press(button(h, /Browse rounds/));
      h.press(button(h, /^Round 2/)); await h.flush();
      h.press(button(h, OPEN)); h.press(button(h, OPEN)); await h.flush();
      finish({ reason: "partial", events: [{ kind: "tool", atMs: 12 }] }); await h.flush();
      expect(collectText(h.render())).not.toContain("Copy trace");
      expect(collectText(h.render())).toContain("Copy worktree summary");
    } finally { h.dispose(); }
  });
  it("does not include identifiers, unknown agent strings or unselected excerpts", () => {
    const row = { ...sample, agent: "private" };
    const trace = { events: [{ kind: "result" as const, atMs: 20 }], reason: "partial" as const,
      excerpts: [{ event: 1, text: "Process exited with code 0" }] };
    expect(roundPreview(row, trace)).not.toMatch(/private|ratfish|exited/);
    expect(roundPreview(row, trace, 0)).toContain("Process exited with code 0");
    const now = Date.parse(row.startedAt) + 86_400_000;
    const r = summarizeRounds([row, row, { ...row, round: 3, durationMs: null, outcome: null },
      { ...row, round: 4, startedAt: new Date(now - 86_400_001).toISOString() }], "host", "day", now, true);
    expect(r.summary).toMatchObject({ rounds: 2, timed: 1, verdicts: 1, medianMs: 5000, source: "visible_snapshot" });
  });
});
