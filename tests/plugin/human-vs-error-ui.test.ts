import { describe, expect, it } from "vitest";
import { deriveStatusBarUpdate } from "../helpers/status-bar.js";
import { formatWorktreeBriefSummary, pipelineStateLabel } from "../../src/apps/plugin/panel/format/status.js";
import type { PipelineStepView, WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
import type { V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { assertDesignSystemInvariants } from "./helpers/orca-layout-validator.js";
import { collectText, loadPanelCheckScenarios, mountPanel } from "./helpers/panel-harness.js";

function mkStep(overrides: Partial<PipelineStepView> & Pick<PipelineStepView, "key" | "caseId" | "verdict">): PipelineStepView {
  return {
    role: "reviewer",
    kind: "review",
    label: "Review R1",
    round: 1,
    agent: "antigravity",
    model: "gemini-4-carbon",
    effort: "high",
    family: "gemini",
    startedAt: "2026-12-14T06:55:00.000Z",
    endedAt: "2026-12-14T07:00:00.000Z",
    durationMs: 300_000,
    tokens: null,
    conclusion: overrides.verdict.toUpperCase(),
    summary: null,
    trigger: { kind: "manual", ruleIndex: 2, reason: "rule #2 [coordinator interrupted]", headSha: "952a407" },
    raised: [],
    resolved: [],
    sessionId: null,
    terminalHandle: null,
    sessionAlive: false,
    ...overrides,
  };
}

function mkPipeline(worktreePath: string, state: WorktreePipelineView["state"], steps: readonly PipelineStepView[]): WorktreePipelineView {
  return {
    worktreePath,
    repo: "matrix7095/matrix-script",
    branch: "feat/test",
    updatedAt: steps[0]?.endedAt ?? steps[0]?.startedAt ?? "2026-12-14T07:00:00.000Z",
    state,
    totals: { durationMs: 300_000, tokens: 1000, findings: 0, resolved: 0, open: 0 },
    steps,
    findings: [],
  };
}

describe("human vs error UI separation across status bar, panel scopes, and headers", () => {
  const FIXED_NOW_MS = Date.parse("2026-12-14T10:00:00Z");
  const baseScenarios = loadPanelCheckScenarios({ nowMs: FIXED_NOW_MS });
  const baseHostSnap = baseScenarios["timeline_host"]!.requests!["v1.snapshot"] as V1PanelSnapshot;

  it("keeps the status bar calm, counts only what waits for the owner, and separates errors in the tooltip", () => {
    const errPipe1 = mkPipeline("/repo/pollock-2", "human", [mkStep({ key: "rev-1#1", caseId: "rev-1", verdict: "error" })]);
    const errPipe2 = mkPipeline("/repo/aspidochelone", "human", [mkStep({ key: "rev-2#1", caseId: "rev-2", verdict: "error" })]);
    const humanPipe = mkPipeline("/repo/krill", "human", [mkStep({ key: "rev-3#3", caseId: "rev-3", round: 3, verdict: "human" })]);

    const oneErrZh = deriveStatusBarUpdate({ ...baseHostSnap, pipelines: [errPipe1] }, null, "zh-CN", FIXED_NOW_MS);
    expect(oneErrZh).toMatchObject({ text: "OwlGate · 未托管 · 23:00 开始", tone: "neutral" });
    expect(oneErrZh.tooltip).toContain("1 出错");
    expect(oneErrZh.tooltip).not.toContain("需人工");

    const twoErrZh = deriveStatusBarUpdate({ ...baseHostSnap, pipelines: [errPipe1, errPipe2] }, null, "zh-CN", FIXED_NOW_MS);
    expect(twoErrZh).toMatchObject({ text: "OwlGate · 未托管 · 23:00 开始", tone: "neutral" });
    expect(twoErrZh.tooltip).toContain("2 出错");

    const twoErrEn = deriveStatusBarUpdate({ ...baseHostSnap, pipelines: [errPipe1, errPipe2] }, null, "en", FIXED_NOW_MS);
    expect(twoErrEn).toMatchObject({ text: "OwlGate · Not delegated · from 23:00", tone: "neutral" });
    expect(twoErrEn.tooltip).toContain("2 error");

    const mixedZh = deriveStatusBarUpdate({ ...baseHostSnap, pipelines: [humanPipe, errPipe1] }, null, "zh-CN", FIXED_NOW_MS);
    expect(mixedZh).toMatchObject({ text: "OwlGate · 1 件等你", tone: "neutral" });
    expect(mixedZh.tooltip).toContain("1 需人工 · 1 出错");

    const mixedEn = deriveStatusBarUpdate({ ...baseHostSnap, pipelines: [humanPipe, errPipe1] }, null, "en", FIXED_NOW_MS);
    expect(mixedEn).toMatchObject({ text: "OwlGate · 1 waiting for you", tone: "neutral" });
    expect(mixedEn.tooltip).toContain("1 human · 1 error");
  });

  it("keeps worktree header and brief summary aligned for oracle-error-behind-review and superseded duplicate errors", () => {
    const oracleErrBehindReview = mkPipeline("/repo/wt-oracle-err", "human", [
      mkStep({ key: "rev-ok#1", caseId: "rev-ok", role: "reviewer", kind: "review", verdict: "pass", startedAt: "2026-12-14T07:01:00.000Z", endedAt: "2026-12-14T07:02:00.000Z" }),
      mkStep({ key: "plan-err#1", caseId: "plan-err", role: "oracle", kind: "plan", label: "Plan", verdict: "error", startedAt: "2026-12-14T07:00:00.000Z", endedAt: "2026-12-14T07:05:00.000Z" }),
    ]);
    expect(pipelineStateLabel(oracleErrBehindReview.state, oracleErrBehindReview.steps[0], "zh-CN", oracleErrBehindReview.steps)).toBe("出错");
    expect(pipelineStateLabel(oracleErrBehindReview.state, oracleErrBehindReview.steps[0], "en", oracleErrBehindReview.steps)).toBe("Error");
    expect(formatWorktreeBriefSummary(oracleErrBehindReview, "zh-CN")).toBe("出错 · 方案");

    const supersededDupErrPass = mkPipeline("/repo/pollock-2", "pass", [
      mkStep({ key: "rev-dup#1", caseId: "rev-dup", round: 1, verdict: "error", startedAt: "2026-12-14T06:55:00.000Z", endedAt: "2026-12-14T07:08:00.000Z" }),
      mkStep({ key: "rev-pass#2", caseId: "rev-pass", round: 2, verdict: "pass", startedAt: "2026-12-14T06:51:00.000Z", endedAt: "2026-12-14T06:54:00.000Z" }),
    ]);
    expect(formatWorktreeBriefSummary(supersededDupErrPass, "zh-CN")).toBe("审查 R2 · 放行");
    expect(formatWorktreeBriefSummary(supersededDupErrPass, "en")).toBe("Review R2 · Pass");
  });

  it.each(["zh-CN", "en"] as const)("renders host scope with Error badge instead of Human when only errors exist and passes R-21/R-22 (%s)", async (locale) => {
    const errPipe1 = mkPipeline("/repo/pollock-2", "human", [mkStep({ key: "rev-1#1", caseId: "rev-1", verdict: "error" })]);
    const errPipe2 = mkPipeline("/repo/aspidochelone", "human", [mkStep({ key: "rev-2#1", caseId: "rev-2", verdict: "error" })]);
    const passPipe = mkPipeline("/repo/minnow", "pass", [mkStep({ key: "rev-3#1", caseId: "rev-3", verdict: "pass" })]);
    const snap: V1PanelSnapshot = {
      ...baseHostSnap,
      pipelines: [errPipe1, errPipe2, passPipe],
      repos: [],
    };
    const h = mountPanel({
      requests: { "v1.snapshot": snap },
      initialStorage: { "panel.locale": locale, panelTab: "timeline", listScope: "host", activeHost: baseHostSnap.hostId },
      locale,
    });
    try {
      h.setup();
      await h.flush();
      const tree = h.render(`host-errors-only:${locale}`);
      const txt = collectText(tree);
      if (locale === "zh-CN") {
        expect(txt).toContain("2 出错");
        expect(txt).not.toContain("需人工");
      } else {
        expect(txt).toContain("2 error");
        expect(txt).not.toContain("2 human");
      }
      assertDesignSystemInvariants(tree, `host-errors-only:${locale}`, { locale });
    } finally {
      h.dispose();
    }
  });

  it.each(["zh-CN", "en"] as const)("renders host scope with both Human and Error counts without violating R-22 danger budget (%s)", async (locale) => {
    const humanPipe = mkPipeline("/repo/krill", "human", [mkStep({ key: "rev-h#3", caseId: "rev-h", round: 3, verdict: "human" })]);
    const errPipe = mkPipeline("/repo/aspidochelone", "human", [mkStep({ key: "rev-e#1", caseId: "rev-e", verdict: "error" })]);
    const snap: V1PanelSnapshot = {
      ...baseHostSnap,
      pipelines: [humanPipe, errPipe],
      repos: [],
    };
    const h = mountPanel({
      requests: { "v1.snapshot": snap },
      initialStorage: { "panel.locale": locale, panelTab: "timeline", listScope: "host", activeHost: baseHostSnap.hostId },
      locale,
    });
    try {
      h.setup();
      await h.flush();
      const tree = h.render(`host-human-and-error:${locale}`);
      const txt = collectText(tree);
      if (locale === "zh-CN") {
        expect(txt).toContain("1 需人工");
        expect(txt).toContain("1 出错");
      } else {
        expect(txt).toContain("1 human");
        expect(txt).toContain("1 error");
      }
      assertDesignSystemInvariants(tree, `host-human-and-error:${locale}`, { locale });
    } finally {
      h.dispose();
    }
  });
});
