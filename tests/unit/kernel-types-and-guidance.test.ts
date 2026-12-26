import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { formatGuidanceAgentActionHint } from "../../src/apps/plugin/panel/format/agents.js";
import { extractOracleSummary, extractReviewerSummary } from "../../src/kernel/case-summary.js";
import { findForbiddenRepoDelegationKeys, isValidDelegationRouteState } from "../../src/kernel/delegation.js";
import { formatCodexTrustReceipt, parseCodexTrustReceipt } from "../../src/kernel/codex-trust.js";
import { formatHookRemindOutput } from "../../src/kernel/guidance-text.js";
import { inspectClaudeSettingsHooks, mergeAntigravityHooks, mergeClaudeSettingsHooks, removeAntigravityHooks, removeClaudeSettingsHooks } from "../../src/kernel/guidance-hooks.js";
import { inspectCodexHooks, mergeCodexHooksWithSlots, removeCodexHooks } from "../../src/kernel/codex-hooks.js";
import { summarizeAgentGuidanceStatus } from "../../src/kernel/guidance-status.js";
import { type GuidanceClient } from "../../src/kernel/guidance-types.js";
import { buildOracleArbitrateSpec, type ArbitrationFindingContext } from "../../src/kernel/oracle-specs.js";
import { hydrateBlockerAcceptanceCriteria } from "../../src/kernel/findings.js";
import { validateOracleConclusionSemantics } from "../../src/kernel/oracle-check.js";
import { parsePlanMarkdownSections } from "../../src/kernel/plan-sections.js";
import { resolveModelQuotaFromSnapshots } from "../../src/kernel/quota.js";
import { enforceRoundConvergenceFreeze } from "../../src/kernel/review-convergence.js";
import { parseRubricPrecheck } from "../../src/kernel/rubric-precheck.js";
import { isStageCompatibleWithRole, validateRubricDocument } from "../../src/kernel/rubrics.js";
import {
  formatWorkerTerminalTitle, formatWorktreeBadgePrefix, isWorktreeBadgeStyle,
  parseWorktreeBadgeConfig, parseWorktreeBadgeLease, type WorktreeBadgeLease,
  type WorktreeBadgeStage, type WorktreeBadgeStyle,
} from "../../src/kernel/worktree-badge.js";
import type { OrcaWorkerReadResult } from "../../src/ports/orca.js";
import type { DelegationDecisionRecord, RoundRecord } from "../../src/ports/store.js";
import { sourceRoot } from "../helpers/source-root.js";

describe("Kernel Slice C3: CLI-neutral guidance hints, cast-free helpers, port narrowing, and R-04 exhaustiveness", () => {
  it("emits pure CLI guidance actionHint for partial and paused_by_switch while panel i18n renders its own keys", () => {
    const partial = summarizeAgentGuidanceStatus({
      id: "antigravity", name: "Antigravity", guidanceEnabled: true,
      configPaths: [{ path: "/a", installed: true }, { path: "/b", installed: false }],
    });
    expect(partial.state).toBe("partial");
    expect(partial.actionHint).toBe("Run owlgate guidance install --agent antigravity");
    expect(partial.actionHint).not.toContain("Click");
    expect(partial.actionHintCode).toBe("partial");
    expect(partial.actionHintParams).toEqual({ id: "antigravity" });
    expect(formatGuidanceAgentActionHint(partial, "en")).toContain("Repair");
    expect(formatGuidanceAgentActionHint(partial, "zh-CN")).toContain("补齐");

    const paused = summarizeAgentGuidanceStatus({
      id: "claude", name: "Claude", guidanceEnabled: false,
      configPaths: [{ path: "/c", installed: true }],
    });
    expect(paused.state).toBe("paused_by_switch");
    expect(paused.actionHint).toBe("Run owlgate guidance on");
    expect(paused.actionHint).not.toContain("Auto guidance");
    expect(paused.actionHintCode).toBe("paused_by_switch");
    expect(formatGuidanceAgentActionHint(paused, "en")).toContain("Enable auto-guidance");
    expect(formatGuidanceAgentActionHint(paused, "zh-CN")).toContain("启用自动提醒");
  });

  it("preserves exact behavior across cast-free guidance merge/remove/parse and exhaustive formatters", () => {
    const agyMerged = mergeAntigravityHooks({ keep: 1 }, "linux");
    expect(agyMerged["keep"]).toBe(1);
    expect(removeAntigravityHooks(agyMerged)).toEqual({ next: { keep: 1 }, changed: true });

    const claudeMerged = mergeClaudeSettingsHooks({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo hi" }] }] } }, "linux");
    expect(inspectClaudeSettingsHooks(claudeMerged).installed).toBe(true);
    const claudeRemoved = removeClaudeSettingsHooks(claudeMerged);
    expect(claudeRemoved.changed).toBe(true);
    expect(inspectClaudeSettingsHooks(claudeRemoved.next).installed).toBe(false);

    const codexMerged = mergeCodexHooksWithSlots({ hooks: {} }, "linux");
    expect(codexMerged.slots).toHaveLength(2);
    expect(inspectCodexHooks(codexMerged.next).installed).toBe(true);
    expect(removeCodexHooks(codexMerged.next, "linux").changed).toBe(true);

    expect(parseCodexTrustReceipt({ state: "granted", configPath: "/tmp/config.toml", confirmed: ["k1"], disabled: [], unresolved: [], persistedOnly: [] })).not.toBeNull();
    expect(parseCodexTrustReceipt({ state: "granted", confirmed: [123], disabled: [], unresolved: [], persistedOnly: [] })).toBeNull();
    for (const state of ["granted", "unchanged", "skipped", "unconfirmed"] as const) {
      expect(formatCodexTrustReceipt({ state, confirmed: [], disabled: [], unresolved: [], persistedOnly: [] }).length).toBeGreaterThan(0);
    }
    const clients: readonly GuidanceClient[] = ["claude", "codex", "agy", "opencode", "pi"];
    for (const client of clients) {
      expect(formatHookRemindOutput(client, "session_start", "hello")).toContain("hello");
      expect(formatHookRemindOutput(client, "turn_start", "hello")).toContain("hello");
    }
    expect(formatHookRemindOutput("claude", "session_start", "   ")).toBe("{}\n");
  });

  it("preserves exact behavior across worktree-badge, quota, case-summary, rubrics, delegation, and oracle/reviewer helpers", () => {
    expect(isWorktreeBadgeStyle("emoji")).toBe(true);
    expect(isWorktreeBadgeStyle("unknown")).toBe(false);
    expect(parseWorktreeBadgeConfig(JSON.stringify({ enabled: false, style: "minimal" }))).toEqual({ enabled: false, style: "minimal" });
    expect(parseWorktreeBadgeConfig("[]")).toEqual({ enabled: true, style: "emoji" });

    const parsedLease = parseWorktreeBadgeLease(JSON.stringify({
      worktreePath: "/wt", worktreeId: "wt-1", caseId: "c-1", stage: "review", round: 2,
      originalDisplayName: "feat/x", originalDisplayNameMode: "fixed", decoratedDisplayName: "🔦 feat/x",
      markedUnread: true, validWhileCaseStatus: "block", updatedAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-02T00:00:00Z",
    }));
    expect(parsedLease?.stage).toBe("review");
    expect(parsedLease?.validWhileCaseStatus).toBe("block");
    expect(parseWorktreeBadgeLease(JSON.stringify({ stage: "invalid" }))).toBeNull();

    for (const style of ["emoji", "minimal", "text"] as readonly WorktreeBadgeStyle[]) {
      for (const stage of ["plan", "review", "decide", "arbitrate", "human"] as readonly WorktreeBadgeStage[]) {
        expect(formatWorktreeBadgePrefix(stage, style, 2).length).toBeGreaterThan(0);
      }
    }
    expect([
      formatWorkerTerminalTitle("plan", 1), formatWorkerTerminalTitle("plan", 2),
      formatWorkerTerminalTitle("review", 3), formatWorkerTerminalTitle("decide", 1),
      formatWorkerTerminalTitle("arbitrate", 1), formatWorkerTerminalTitle("review", 2, "block"),
      formatWorkerTerminalTitle("plan", 2, "revise"), formatWorkerTerminalTitle("plan", 1, "human"),
    ]).toEqual([
      "OwlGate · Plan", "OwlGate · Plan R2", "OwlGate · Reviewing R3", "OwlGate · Deciding",
      "OwlGate · Arbitrating", "OwlGate · Review blocked R2", "OwlGate · Plan revise R2", "OwlGate · Human",
    ]);

    expect(resolveModelQuotaFromSnapshots("codex", "gpt-6.3", "openai", [{
      agent: "codex", status: "ok",
      session: { remainingPct: 80, usedPercent: 20, resetsAt: 1000 },
      weekly: { remainingPct: 60, usedPercent: 40, resetsAt: 2000 },
    }], 500)).toEqual({
      sessionRemainingPct: 80, sessionExhausted: false, sessionResetsAt: 1000,
      weeklyRemainingPct: 60, weeklyExhausted: false, weeklyResetsAt: 2000,
    });

    const roundStub: RoundRecord = {
      caseId: "c1", round: 1, headSha: null, trigger: "manual", ruleIndex: null, reason: "r",
      agent: "codex", model: "m", effort: "high", family: "openai", orcaRunId: null, orcaTaskId: null,
      orcaDispatchId: null, terminalHandle: null, sessionId: null, result: '{"findings":[{"claim":"fix bug"}]}',
      startedAt: "2026-01-01T00:00:00Z", endedAt: "2026-01-01T00:01:00Z",
    };
    expect(extractReviewerSummary({ ...roundStub, result: '{"summary":"clean"}' })).toBe("clean");
    expect(extractOracleSummary(roundStub, [])).toBe("fix bug");

    expect(isStageCompatibleWithRole("reviewer", "review")).toBe(true);
    expect(isStageCompatibleWithRole("oracle", "plan")).toBe(true);
    const rub = validateRubricDocument(
      { id: "repo/test-check", version: 1, description: "desc", roles: ["reviewer"], stages: ["review"], paths: [" src/** "], default_enforcement: "advisory", precheck: { kind: "missing_companion_path", globs: [" tests/** "] } },
      "Check tests.", "repo", "rubrics/test.md",
    );
    expect(rub.ok).toBe(true);
    if (rub.ok) { expect(rub.doc.paths).toEqual(["src/**"]); expect(rub.doc.precheck).toEqual({ kind: "missing_companion_path", globs: ["tests/**"] }); }
    expect(parseRubricPrecheck({ kind: "min_added_lines", threshold: 10 }, "repo", ["review"], "repo/x", "x.md").ok).toBe(true);
    expect(parseRubricPrecheck("bad", "repo", ["review"], "repo/x", "x.md").ok).toBe(false);

    expect(findForbiddenRepoDelegationKeys({ delegation: { quiet_window: { start: "00:00", end: "06:00", timezone: "UTC" }, enabled: true } })).toEqual(["delegation.quiet_window"]);
    expect(isValidDelegationRouteState("resting", "lease", true)).toBe(true);
    expect(isValidDelegationRouteState("online", "default_online", false)).toBe(true);

    const hydrated = hydrateBlockerAcceptanceCriteria(
      { kind: "plan", result: "REVISE", findings: [{ id: "P1", severity: "blocker", section: null, claim: "c", acceptance_criteria: null, prior_id: "P1" }] },
      [{ id: "P1", acceptanceCriteria: "must pass" }],
    );
    expect(validateOracleConclusionSemantics(hydrated, { kind: "plan" }).ok).toBe(true);
    expect(parsePlanMarkdownSections("# Top\n~~~ts\n# ignored\n~~~\n## Next\nbody").map((s) => s.heading)).toEqual(["Top", "Next"]);

    const arbFinding: ArbitrationFindingContext = { id: "F1", severity: "blocker", file: "src/a.ts", line: 10, claim: "bug", dispute: null };
    expect(buildOracleArbitrateSpec({ template: "# T", oracleCaseId: "o1", reviewCaseId: "r1", baseSha: "aaa", headSha: "bbb", findings: [arbFinding], diffExcerpt: null, conclusionPath: "/tmp/c.json" })).toContain("(blocker)");

    const freeze = enforceRoundConvergenceFreeze(
      { verdict: "BLOCK", head_sha: "abc1234", summary: "s", findings: [{ id: "F2", severity: "blocker", file: "/outside/abs.ts", line: 5, claim: "c", evidence: "e", repro: null, acceptance_criteria: "a", prior_id: null }], resolved_prior_ids: [] },
      { round: 2, lastReviewedSha: "aaa1111", sameReviewedSha: false, incrementalDiff: "diff --git a/src/a.ts b/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n+x\n", priorFindings: [], priorNonBlockers: [], overruledIds: new Set() },
    );
    expect(freeze.downgraded).toEqual([]);

    const customEffortRound: RoundRecord = { ...roundStub, effort: "custom-legacy" };
    const decisionRec: DelegationDecisionRecord = {
      caseId: "d1", leaseId: null, route: "lease", optionId: "opt_a", confidence: "high",
      rationale: "ok", compensationJson: null, reviewStatus: "pending", reviewedAt: null, createdAt: "2026-01-01T00:00:00Z",
    };
    const customConfidence: DelegationDecisionRecord = { ...decisionRec, confidence: "custom" };
    const readRes: OrcaWorkerReadResult = { ok: true, dispatchId: "d1", outcome: "succeeded", attention: [] };
    const customOutcome: OrcaWorkerReadResult = { ok: true, dispatchId: "d2", outcome: "custom_status", attention: [] };
    const customLease: WorktreeBadgeLease = { ...parsedLease!, validWhileCaseStatus: "legacy_status" };
    expect([customEffortRound.effort, customConfidence.confidence, readRes.outcome, customOutcome.outcome, customLease.validWhileCaseStatus]).toHaveLength(5);
  });

  it("ratchets src/kernel/ TypeScript AST non-const `as` casts to <= 1, `any` to 0, and every file to <= 400 LOC", () => {
    const kDir = join(sourceRoot(), "src", "kernel");
    let nonConstAs = 0, anyCount = 0;
    for (const file of readdirSync(kDir).filter((n) => n.endsWith(".ts") && !n.endsWith(".d.ts"))) {
      const fullPath = join(kDir, file);
      const text = readFileSync(fullPath, "utf8");
      expect(text.split("\n").length, `${file} exceeds 400 LOC`).toBeLessThanOrEqual(400);
      const sf = ts.createSourceFile(fullPath, text, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        if (node.kind === ts.SyntaxKind.AnyKeyword) anyCount += 1;
        if (ts.isAsExpression(node) && node.type.getText(sf) !== "const") nonConstAs += 1;
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(anyCount).toBe(0);
    expect(nonConstAs).toBeLessThanOrEqual(1);
  });
});
