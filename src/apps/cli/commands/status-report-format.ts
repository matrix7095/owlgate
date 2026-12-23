import { sanitizeTerminalLine } from "../text-format.js";
import { basename } from "node:path";
import { computeRoundsDurationMs, LocalTranscriptTokenResolver } from "../../../adapters/fs/session-tokens.js";
import { extractOracleSummary, extractReviewerSummary } from "../../../kernel/case-summary.js";
import { decodeRoundOutcome, isSameFamily, type StoredRiskDetails } from "../../../kernel/round-outcome.js";
import { formatRiskMatchesInline } from "../../../kernel/risk.js";
import type { CaseKind, CaseRecord, CaseRole, CaseStatus, FindingRecord, RoundRecord, RubricStatsRecord } from "../../../ports/store.js";
import type { DelegationStatusView } from "../../shared/delegation-state.js";
import type { PipelineCaseInput, WorktreeDiffSummaryView } from "../../shared/pipeline-view.js";
import type { ProjectQualityReportView, ReviewerQualitySummary } from "../../shared/project-report.js";
import {
  type ReportActionItem, type ReportActivitySummary, type ReportErrorSummary,
  type ReportSupersededErrorItem, type ReportUsageSummary,
} from "./report-activity.js";

const REPORT_LINE_MAX_WIDTH = 120;

export interface StatusCaseRowBase {
  readonly unconfirmedSince?: string;
  readonly caseId: string; readonly repo: string; readonly branch: string | null; readonly worktreePath: string;
  readonly status: CaseStatus; readonly agent: string | null; readonly model: string | null; readonly sameFamily: boolean;
  readonly sessionId: string | null; readonly terminalHandle: string | null; readonly startedAt: string;
  readonly endedAt: string | null; readonly durationMs: number | null; readonly totalTokens: number | null; readonly updatedAt: string;
}
export interface StatusReviewerRow extends StatusCaseRowBase {
  readonly round: number; readonly arbitrated: boolean; readonly lastReviewedSha: string | null; readonly userSkipped: boolean;
  readonly openFindings: number; readonly summary: string | null; readonly reason: string | null;
  readonly risk?: StoredRiskDetails;
}
export interface StatusOracleRow extends StatusCaseRowBase {
  readonly kind: CaseKind; readonly title: string; readonly conclusion: string; readonly planPath: string | null;
  readonly round: number; readonly summary: string | null;
  readonly risk?: StoredRiskDetails;
}
export interface StatusTextInput {
  readonly repoFilter: string | null; readonly presence: DelegationStatusView["presence"]; readonly delegation: DelegationStatusView;
  readonly paused: boolean; readonly reviewers: readonly StatusReviewerRow[]; readonly oracles: readonly StatusOracleRow[];
  readonly worktreeDiff: WorktreeDiffSummaryView | null; readonly projectReports: readonly ProjectQualityReportView[]; readonly warnings: readonly string[];
}
export interface ReportPlanCoverageItem { readonly caseId: string; readonly branch: string | null; readonly planCaseId: string | null; readonly unconfirmed: boolean; }
export interface ReportSkipDetail { readonly caseId: string; readonly branch: string | null; readonly reason: string; }
export interface ReportOracleSummaryItem {
  readonly caseId: string; readonly kind: CaseKind; readonly status: CaseStatus; readonly round: number;
  readonly planMaxRounds: number | null; readonly softLanded: boolean; readonly advisoryWatchpointIds: readonly string[];
  readonly advisoryWatchpoints: readonly { readonly id: string; readonly section: string | null; readonly claim: string }[];
  readonly target: string; readonly model: string | null; readonly updatedAt: string;
  readonly result: string | null; readonly summary: string | null; readonly revisitWhen: string | null;
}
export interface ReportDelegationDecisionItem {
  readonly caseId: string; readonly repo: string | null; readonly branch: string | null; readonly route: string;
  readonly optionId: string | null; readonly confidence: string | null; readonly rationale: string | null;
  readonly compensation: Record<string, unknown> | null; readonly reviewStatus: string; readonly reviewedAt: string | null; readonly createdAt: string;
}
export interface ReportHumanNeededItem {
  readonly caseId: string; readonly role: CaseRole; readonly kind: CaseKind; readonly branch: string | null; readonly updatedAt: string;
}
export interface ReportSummaryData {
  readonly unconfirmed: readonly { caseId: string; kind: string; since: string }[];
  readonly since: string; readonly totalCases: number;
  readonly scope:
    | { readonly mode: "project"; readonly repo: string; readonly repoRoot: string; readonly days: number | null }
    | { readonly mode: "all"; readonly days: number | null };
  readonly windows: { readonly cases: string; readonly activity: string; readonly delegationDecisions: string };
  readonly attention: readonly ReportActionItem[];
  readonly supersededErrors: readonly ReportSupersededErrorItem[];
  readonly errorSummary: ReportErrorSummary;
  readonly activity: ReportActivitySummary; readonly usage?: ReportUsageSummary;
  readonly reviews: {
    readonly total: number; readonly passed: number; readonly blocked: number; readonly skipped: number; readonly tampered: number;
    readonly sameFamilyFallbacks: number; readonly withApprovedPlan: number; readonly withoutApprovedPlan: number; readonly unconfirmed: number;
  };
  readonly quality: ReviewerQualitySummary; readonly planCoverage: readonly ReportPlanCoverageItem[];
  readonly oracles: { readonly total: number; readonly plans: number; readonly decisions: number; readonly arbitrations: number };
  readonly delegationDecisions: readonly ReportDelegationDecisionItem[]; readonly rubricStats: readonly RubricStatsRecord[];
  readonly humanNeeded: readonly ReportHumanNeededItem[]; readonly skips: readonly ReportSkipDetail[]; readonly oracleItems: readonly ReportOracleSummaryItem[];
}

function oracleConclusion(c: CaseRecord, last: RoundRecord | null): string {
  const outcome = decodeRoundOutcome(last?.result), result = outcome?.effectiveResult;
  return result === "DECIDE" && outcome?.optionId ? `DECIDE ${outcome.optionId}` : result ?? c.status.toUpperCase();
}

export function buildStatusRows(
  history: readonly { readonly c: CaseRecord; readonly rounds: readonly RoundRecord[]; readonly findings: readonly FindingRecord[] }[],
  tokenResolver: LocalTranscriptTokenResolver,
  resolveLinkedPrimary: (worktreePath: string) => string | null,
  options?: { readonly skipTokens?: boolean },
): { readonly pipelineInputs: PipelineCaseInput[]; readonly reviewers: StatusReviewerRow[]; readonly oracles: StatusOracleRow[] } {
  const skipTokens = options?.skipTokens === true;
  const arbReviewIds = new Set(history.filter(({ c }) => c.role === "oracle" && c.kind === "arbitrate" && c.planPath).map(({ c }) => c.planPath!));
  const pipelineInputs: PipelineCaseInput[] = [], reviewers: StatusReviewerRow[] = [], oracles: StatusOracleRow[] = [];
  for (const { c, rounds, findings } of history) {
    const last = rounds.at(-1) ?? null;
    const isSkippedRev = c.role === "reviewer" && c.status === "skipped";
    const durationMs = isSkippedRev ? null : computeRoundsDurationMs(rounds, { running: c.status === "running" });
    const tok = isSkippedRev || skipTokens
      ? { caseTokens: null, roundTokens: rounds.map(() => null), roundSessionIds: rounds.map(() => null) }
      : tokenResolver.resolveCaseRoundTranscripts(c.worktreePath, rounds);
    const resolvedLastSessionId = tok.roundSessionIds.at(-1) ?? last?.sessionId ?? null;
    pipelineInputs.push({
      caseRecord: c, rounds, findings, caseTokens: tok.caseTokens, roundTokens: tok.roundTokens,
      sessionAliveByRound: rounds.map((r, i) => i === rounds.length - 1 && c.status === "running" && !c.unconfirmedSince && !r.endedAt),
      matchedSessionIdByRound: tok.roundSessionIds,
      repoRoot: resolveLinkedPrimary(c.worktreePath),
    });
    const common = {
      ...(c.unconfirmedSince ? { unconfirmedSince: c.unconfirmedSince } : {}),
      caseId: c.caseId, repo: c.repo, branch: c.branch, worktreePath: c.worktreePath, status: c.status,
      agent: last?.agent ?? null, model: last?.agent && last?.model ? `${last.agent}/${last.model}` : null,
      sameFamily: isSameFamily(last), sessionId: resolvedLastSessionId, terminalHandle: last?.terminalHandle ?? null,
      startedAt: last?.startedAt ?? c.createdAt, endedAt: last?.endedAt ?? null, durationMs, totalTokens: tok.caseTokens, updatedAt: c.updatedAt,
    };
    const lastRisk = decodeRoundOutcome(last?.result)?.risk;
    if (c.role === "reviewer") {
      reviewers.push({
        ...common, round: c.round, arbitrated: arbReviewIds.has(c.caseId), lastReviewedSha: c.lastReviewedSha,
        userSkipped: isSkippedRev && (last?.reason ?? "").startsWith("User skipped"),
        openFindings: findings.filter((f) => f.status === "open" || f.status === "upheld").length,
        summary: extractReviewerSummary(last), reason: last?.reason?.trim() || null,
        ...(lastRisk ? { risk: lastRisk } : {}),
      });
    } else {
      const title = c.kind === "plan" && c.planPath ? basename(c.planPath) : c.kind === "arbitrate" && c.planPath ? `Arbitrate ${c.planPath}` : last?.reason || c.caseId;
      oracles.push({
        ...common, kind: c.kind, title, conclusion: oracleConclusion(c, last), planPath: c.planPath, round: c.round,
        summary: extractOracleSummary(last, findings), ...(lastRisk ? { risk: lastRisk } : {}),
      });
    }
  }
  return { pipelineInputs, reviewers, oracles };
}

export function wrapReportLine(line: string, maxWidth = REPORT_LINE_MAX_WIDTH): readonly string[] {
  if (line.length <= maxWidth) return [line];
  const prefixMatch = /^(\s*(?:[-·]\s+)?)/.exec(line);
  const indent = " ".repeat(prefixMatch ? prefixMatch[1]!.length : 2);
  const out: string[] = [];
  let remaining = line;
  while (remaining.length > maxWidth) {
    const slice = remaining.slice(0, maxWidth + 1);
    const minBreak = Math.max(indent.length + 12, Math.floor(maxWidth * 0.4));
    const commaIdx = slice.lastIndexOf(", "), dotIdx = slice.lastIndexOf(" · ");
    let splitAt = -1, nextStart = -1;
    if (commaIdx >= minBreak && commaIdx >= dotIdx) { splitAt = commaIdx + 1; nextStart = commaIdx + 2; }
    else if (dotIdx >= minBreak) { splitAt = dotIdx; nextStart = dotIdx + 1; }
    else { const sp = slice.lastIndexOf(" "); if (sp > indent.length) { splitAt = sp; nextStart = sp + 1; } }
    if (splitAt <= 0) break;
    out.push(remaining.slice(0, splitAt).trimEnd());
    remaining = `${indent}${remaining.slice(nextStart).trimStart()}`;
  }
  out.push(remaining);
  return out;
}

export function formatStatusPlainText(input: StatusTextInput): string {
  const { repoFilter, presence, delegation, paused, reviewers, oracles, worktreeDiff, projectReports, warnings } = input;
  const lease = delegation.activeLease;
  const lines = [
    `OwlGate status (${repoFilter ?? "all repos"}) | presence=${presence} (${delegation.route}) | paused=${paused}`,
    ...(lease ? [`Lease: ${lease.scopeType}${lease.repo ? ` (${lease.repo})` : ""} until ${lease.expiresAt} (${lease.usedDecisions}/${lease.maxDecisions} used)`] : []),
    ...(worktreeDiff ? [`Worktree diff: ${worktreeDiff.scope} (${worktreeDiff.files} file(s), +${worktreeDiff.added}/-${worktreeDiff.deleted})`] : []),
    ...(projectReports.length > 0 ? [`Project quality (30d): ${projectReports.length} project(s)`] : []),
    "", `Reviewer (${reviewers.length}):`,
    ...(reviewers.length
      ? reviewers.flatMap((r) => [
          `  - ${r.branch ?? "-"} [${r.unconfirmedSince ? "unconfirmed since " + r.unconfirmedSince : r.status}${r.sameFamily ? ", same-family" : ""}] r${r.round} ${r.model ?? "-"} (${r.caseId})`,
          ...(r.risk && r.risk.matches.length > 0 ? [`      ${r.risk.reviewBlocking ? "L2 block" : "L2 warning"}: ${formatRiskMatchesInline(r.risk.matches)}`] : []),
        ])
      : ["  (none)"]),
    "", `Oracle (${oracles.length}):`,
    ...(oracles.length
      ? oracles.flatMap((o) => [
          `  - [${o.kind}] ${o.planPath ?? o.branch ?? o.caseId} -> ${o.unconfirmedSince ? "unconfirmed since " + o.unconfirmedSince : o.conclusion === "NO_CHANGE" ? "no_change" : o.status} ${o.model ?? "-"} (${o.caseId})`,
          ...(o.risk && o.risk.matches.length > 0 ? [`      ${o.risk.reviewBlocking ? "L2 block" : "L2 warning"}: ${formatRiskMatchesInline(o.risk.matches)}`] : []),
        ])
      : ["  (none)"]),
    ...warnings.map((w) => `Warning: ${w}`),
  ];
  return `${lines.map(sanitizeTerminalLine).join("\n")}\n`;
}

function formatCompensationText(comp: Record<string, unknown> | null): string {
  if (!comp) return "none";
  if (typeof comp["command"] === "string") return comp["command"];
  if (typeof comp["base_sha"] === "string") return `Attributed commit revert (base ${comp["base_sha"].slice(0, 7)} · decision commits only)`;
  return typeof comp["summary"] === "string" ? comp["summary"] : "none";
}

export function formatReportPlainText(summary: ReportSummaryData, warnings: readonly string[]): string {
  const { attention, supersededErrors, errorSummary, activity, usage, reviews, quality, planCoverage, oracles, delegationDecisions, rubricStats, humanNeeded, skips, oracleItems } = summary;
  const ranked = [...rubricStats].sort((a, b) => b.overruled - a.overruled || b.total - a.total);
  const rawLines = [
    `OwlGate Report (${summary.scope.mode === "project" ? `${summary.scope.repo}, ` : ""}since ${summary.since})`,
    `- Needs attention: ${attention.length} (cases updated and decisions created since cutoff)`,
    ...attention.map((item) => `  · [${item.status}] ${item.repo ?? "-"} / ${item.branch ?? "-"} · ${item.next}`),
    ...(summary.unconfirmed.length ? [`- Unconfirmed Orca activity: ${summary.unconfirmed.length}`,
      ...summary.unconfirmed.map(item => `  · ${item.kind} ${item.caseId} · last update ${item.since}`)] : []),
    ...(supersededErrors.length > 0 ? [
      `- Superseded retry errors: ${errorSummary.superseded} of ${errorSummary.total} total error(s) (${errorSummary.unresolved} still in attention)`,
      ...supersededErrors.map((item) =>
        `  · [error -> ${item.supersededByCaseId} r${item.supersededByRound}] ${item.repo ?? "-"} / ${item.branch ?? "-"} · ${item.next}`),
    ] : []),
    `- Rounds started since cutoff: ${activity.dispatchedReviewerRounds} dispatched reviewer rounds, ${activity.reusedSessions} inferred session reuses, ${activity.carriedForward} carried passes, ${activity.manualSkips} manual skips, ${activity.policySkips} policy skips`,
    `- Recovered reviews: ${activity.recoveredReviews} · recorded retries: ${activity.retries}`,
    ...activity.timings.map(t => `  · ${t.phase} · ${t.samples ? (t.totalMs / t.samples / 1000).toFixed(2) + "s average" : "unknown"} · ${t.samples} timed rounds`),
    ...activity.repeatedBlocks.map((item) => `  · ${item.caseId} blocked ${item.blocks} times · now ${item.status}`),
    ...activity.models.map((m) => `  · ${m.model} · ${m.durationMs === null ? "unknown" : (m.durationMs / 1000).toFixed(1) + "s"} total · ${m.timedRounds}/${m.rounds} timed rounds`),
    ...activity.performance.map(g => `  · ${g.kind} ${g.version} ${g.model} · files ${g.files} · ${g.timedRounds}/${g.rounds} timed · median ${g.medianMs === null ? "unknown" : (g.medianMs / 1000).toFixed(1) + "s"} · P90 ${g.p90Ms === null ? "unknown" : (g.p90Ms / 1000).toFixed(1) + "s"} · ${g.interrupted} interrupted · ${g.recovered} recovered · ${g.repeatedSnapshot} repeated snapshots${g.kind === "arbitrate" ? " · " + g.upheld + " upheld / " + g.overruled + " overruled" : ""}`),
    ...(usage ? [
      `- Whole-session estimates for rounds started since cutoff: ${usage.totalTokens ?? "unknown"} tokens · ${usage.sessions} matched sessions · ${usage.matchedPercent === null ? "unknown" : usage.matchedPercent + "%"} of identified sessions`,
      ...usage.models.map((m) => `  · ${m.model} · ${m.tokens} tokens across ${m.sessions} sessions`),
      `  · Excluded: ${usage.ambiguousModelSessions} sessions with mixed or missing models, ${usage.unmatchedSessions} unmatched sessions, ${usage.unidentifiedRounds} rounds without a session ID`,
    ] : []),
    `- Reviewer: ${reviews.total} total (PASS ${reviews.passed} / BLOCK ${reviews.blocked} / skipped ${reviews.skipped} / tampered ${reviews.tampered} / same-family ${reviews.sameFamilyFallbacks})`,
    ...skips.map((s) => `  · Skipped ${s.branch ?? s.caseId}: ${s.reason}`),
    ...(quality.reviewedCases > 0 ? [
      `- Review quality: ${quality.firstPassCount}/${quality.reviewedCases} first-pass, avg ${quality.averageRounds} round(s)${quality.medianRoundDurationMs !== null ? `, median ${(quality.medianRoundDurationMs / 1000).toFixed(1)}s/round` : ""}, ${quality.multiRoundBlockers} multi-round blocker(s)`,
      ...quality.hotspotFiles.map((hf) => `  · hotspot ${hf.file}: ${hf.casesCount} reviews, ${hf.findingsCount} finding(s) (${hf.blockerCount} blocker)`),
    ] : []),
    `- Plan coverage: planned ${reviews.withApprovedPlan} / unplanned ${reviews.withoutApprovedPlan} (including ${reviews.unconfirmed} unconfirmed)`,
    ...planCoverage.map((r) => `  · ${r.branch ?? r.caseId}: ${r.planCaseId ? `planned ${r.planCaseId}` : r.unconfirmed ? "unconfirmed" : "unplanned"}`),
    `- Oracle: ${oracles.total} total (plans ${oracles.plans} / decisions ${oracles.decisions} / arbitrations ${oracles.arbitrations})`,
    ...oracleItems.filter((o) => o.kind === "plan" && o.softLanded).flatMap((o) => [
      `  · Soft-landed plan ${o.caseId} (${o.target}, round ${o.planMaxRounds !== null ? `${o.round}/${o.planMaxRounds}` : `${o.round}`}, ${o.advisoryWatchpoints.length} open watchpoint(s))`,
      ...o.advisoryWatchpoints.map((w) => `    - [${w.id}]${w.section ? ` (${w.section})` : ""}: ${w.claim}`),
    ]),
    ...oracleItems.filter((o) => o.result === "NO_CHANGE").map((o) => `  · Stopped plan ${o.caseId} (${o.target}): ${o.summary ?? "no reason recorded"} Look again when: ${o.revisitWhen ?? "not recorded"}`),
    ...(rubricStats.length > 0 ? [
      `- Rubric effectiveness: ${rubricStats.length} active rubric(s)`,
      ...ranked.map((rs) => `  · ${rs.rubricId}: ${rs.total} finding(s), ${rs.overruled} overruled (${Math.round(rs.effectiveFalsePositiveRate * 100)}% overruled)`),
    ] : []),
    ...(delegationDecisions.length > 0 ? [
      `- Delegated decisions handoff: ${delegationDecisions.length} total (${delegationDecisions.filter((d) => d.reviewStatus === "pending").length} pending review)`,
      ...delegationDecisions.map((d) =>
        `  · [${d.reviewStatus}] ${d.caseId} (${d.branch ?? d.repo ?? "-"}) chose ${d.optionId ?? "-"} · compensation: ${formatCompensationText(d.compensation)}`),
    ] : []),
    `- Human attention needed: ${humanNeeded.length}`,
    ...humanNeeded.map((h) => `  · Human needed [${h.role}/${h.kind}] ${h.branch ?? h.caseId} (${h.caseId})`),
    ...warnings.map((w) => `Warning: ${w}`),
  ];
  return `${rawLines.flatMap((line) => wrapReportLine(line)).join("\n")}\n`;
}
