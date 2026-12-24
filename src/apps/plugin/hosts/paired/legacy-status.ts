import { compact } from "../../../../kernel/compact.js";
import { type DelegationScriptProbeResult, isValidDelegationRouteState } from "../../../../kernel/delegation.js";
import { resolveBlockerCounts } from "../../../../kernel/pipeline/blockers.js";
import type { FindingView, PipelineStepView, WorktreeDiffSummaryView, WorktreePipelineView } from "../../../../kernel/pipeline/types.js";
import { extractRoundRiskDetails } from "../../../../kernel/round-outcome.js";
import { isPlainObject } from "../../../../kernel/utils.js";
import { DEFAULT_WORKTREE_BADGE_CONFIG, isWorktreeBadgeStyle } from "../../../../kernel/worktree-badge.js";
import type { DelegationDecisionRecord } from "../../../../ports/store.js";
import type { ProjectQualityReportView } from "../../../../usecases/status/project-reports.js";
import type { DelegationSnapshotView, RubricCatalogItemView } from "../../views/snapshot.js";
import { countOf, type Data, listOf, numberOf, objectOf, oneOf, paramsOf, text, textsOf } from "./fields.js";
import { readLease } from "./lease.js";
import type { StatusReading } from "./status.js";

/**
 * Reads the status of a CLI that is older than the status format, which has no `snapshotVersion`. It shows every row that it
 * understands. New fields belong to the format, never here. The file can go when no such CLI is in use.
 */
export function readLegacyStatus(data: Data): StatusReading {
  const delegation = readDelegation(data["delegation"]), worktreeDiff = readDiff(data["worktreeDiff"]), rubricsCatalog = readRubrics(data["rubricsCatalog"]), badge = objectOf(data["worktreeBadge"]);
  const missing = [...(Array.isArray(data["pipelines"]) ? [] : ["pipelines"]), ...(delegation ? [] : ["delegation"])];
  return {
    problem: missing.length > 0 ? `lacks ${missing.join(", ")} data` : null,
    status: {
      ...compact({ delegation: delegation ?? undefined, worktreeDiff: worktreeDiff ?? undefined, rubricsCatalog }),
      pipelines: listOf(data["pipelines"], readPipeline), projectReports: listOf(data["projectReports"], readReport), rubricsWarnings: textsOf(data["rubricsWarnings"]),
      worktreeBadge: {
        enabled: typeof badge["enabled"] === "boolean" ? badge["enabled"] : DEFAULT_WORKTREE_BADGE_CONFIG.enabled,
        style: isWorktreeBadgeStyle(badge["style"]) ? badge["style"] : DEFAULT_WORKTREE_BADGE_CONFIG.style,
      },
    },
  };
}

const VERDICTS = ["running", "block", "pass", "approve", "revise", "decided", "ruled", "skipped", "human", "error", "tampered"] as const;

function readPipeline(row: Data): WorktreePipelineView | null {
  const worktreePath = text(row["worktreePath"]), totals = objectOf(row["totals"]), steps = listOf(row["steps"], readStep), findings = listOf(row["findings"], readFinding);
  if (!worktreePath) return null;
  const known = {
    durationMs: numberOf(totals["durationMs"]), tokens: numberOf(totals["tokens"]), findings: numberOf(totals["findings"]) ?? findings.length, resolved: numberOf(totals["resolved"]) ?? 0, open: numberOf(totals["open"]) ?? 0,
    ...(numberOf(totals["blockers"]) === null ? {} : { blockers: countOf(totals["blockers"]), blockersResolved: countOf(totals["blockersResolved"]), blockersOpen: countOf(totals["blockersOpen"]), advisories: countOf(totals["advisories"]) }),
  };
  const { blockers, resolved, open, advisories } = resolveBlockerCounts(known, findings, steps);
  return {
    worktreePath, repo: text(row["repo"]) ?? "", branch: text(row["branch"]), updatedAt: text(row["updatedAt"]) ?? "", state: oneOf(row["state"], ["running", "pass", "blocked", "human", "idle"]) ?? "idle",
    totals: { ...known, blockers, blockersResolved: resolved, blockersOpen: open, advisories }, steps, findings,
  };
}

function readFinding(row: Data): FindingView | null {
  const id = text(row["id"]), claim = text(row["claim"]);
  return id && claim ? {
    caseId: text(row["caseId"]) ?? "", id, claim, severity: oneOf(row["severity"], ["blocker", "minor"]) ?? "major", status: oneOf(row["status"], ["resolved", "overruled", "upheld"]) ?? "open",
    file: text(row["file"]), line: numberOf(row["line"]), acceptanceCriteria: text(row["acceptanceCriteria"]), evidence: text(row["evidence"]), repro: text(row["repro"]),
    firstRound: numberOf(row["firstRound"]) ?? 1, lastRound: numberOf(row["lastRound"]) ?? 1, dispute: text(row["dispute"]), rulingReason: text(row["rulingReason"]),
  } : null;
}

function readStep(row: Data): PipelineStepView | null {
  const key = text(row["key"]), caseId = text(row["caseId"]), isOracle = row["role"] === "oracle", round = numberOf(row["round"]) ?? 1;
  if (!key || !caseId) return null;
  return {
    key, caseId, role: isOracle ? "oracle" : "reviewer", round, kind: text(row["kind"]) ?? (isOracle ? "plan" : "review"), label: text(row["label"]) ?? (isOracle ? "Plan" : `Review R${round}`),
    agent: text(row["agent"]), model: text(row["model"]), effort: text(row["effort"]), family: text(row["family"]),
    startedAt: text(row["startedAt"]) ?? "", endedAt: text(row["endedAt"]), durationMs: numberOf(row["durationMs"]), tokens: numberOf(row["tokens"]),
    verdict: oneOf(row["verdict"], VERDICTS) ?? "block", conclusion: text(row["conclusion"]), summary: text(row["summary"]), trigger: readTrigger(objectOf(row["trigger"])),
    raised: textsOf(row["raised"]), resolved: textsOf(row["resolved"]), sessionId: text(row["sessionId"]), terminalHandle: text(row["terminalHandle"]), sessionAlive: row["sessionAlive"] === true,
    ...readOptionalParts(row),
  };
}
const readTrigger = (row: Data): PipelineStepView["trigger"] => ({ kind: text(row["kind"]) ?? "manual", ruleIndex: numberOf(row["ruleIndex"]), reason: text(row["reason"]) ?? "", headSha: text(row["headSha"]) });

function readOptionalParts(row: Data) {
  const filled = <T>(list: readonly T[]) => (list.length > 0 ? list : undefined), { verdict, unconfirmedSince: since } = row, isHumanReview = row["role"] === "reviewer" && row["kind"] === "review" && verdict === "human";
  const rulings = listOf(row["rulings"], (r) => {
    const findingId = text(r["findingId"]) ?? text(r["finding_id"]);
    return findingId ? { findingId, ruling: text(r["ruling"]) ?? "", reason: text(r["reason"]) ?? "" } : null;
  });
  return compact({
    attention: isHumanReview ? oneOf(row["attention"], ["reviewer_question", "invalid_conclusion"]) : undefined, risk: isPlainObject(row["risk"]) ? readRisk(row["risk"]) : undefined,
    remaining: filled(textsOf(row["remaining"])), ruledFindingIds: filled(textsOf(row["ruledFindingIds"])), rulings: filled(rulings), targetCaseId: text(row["targetCaseId"]) ?? undefined,
    unconfirmedSince: verdict === "running" && typeof since === "string" && Number.isFinite(Date.parse(since)) ? since : undefined,
  });
}
/** Old versions have used three spellings of these keys. */
const readRisk = (raw: Data) => extractRoundRiskDetails({
  risk: raw["tier"] ?? raw["risk"], reviewBlocking: raw["reviewBlocking"] ?? raw["review_blocking"], riskRuleIds: raw["ruleIds"] ?? raw["riskRuleIds"] ?? raw["matchedRuleIds"] ?? raw["matched_rule_ids"],
  riskReasons: raw["reasons"] ?? raw["riskReasons"] ?? raw["risk_reasons"], matchedFiles: raw["matchedFiles"] ?? raw["matched_files"], riskMatches: raw["matches"] ?? raw["riskMatches"] ?? raw["risk_matches"],
}) ?? undefined;

/** Null when a part contradicts another one. The panel then says that the data is missing, and never shows a wrong state. */
function readDelegation(raw: unknown): DelegationSnapshotView | null {
  if (!isPlainObject(raw) || raw["supported"] === false) return null;
  const { enabled, pendingDecisions, recentDecisions, route, activeLease = null, script } = raw, presence = oneOf(raw["presence"], ["online", "resting"]), lease = readLease(activeLease);
  if (!presence || (enabled !== undefined && typeof enabled !== "boolean") || (pendingDecisions !== undefined && !Array.isArray(pendingDecisions))) return null;
  if ((activeLease !== null && !lease) || !isValidDelegationRouteState(presence, route, lease !== null)) return null;
  const window = objectOf(raw["quietWindow"]), [start, end, timezone] = [text(window["start"]), text(window["end"]), text(window["timezone"])];
  return {
    presence, route, activeLease: lease, remainingLeaseMs: numberOf(raw["remainingLeaseMs"]), remainingBudget: numberOf(raw["remainingBudget"]),
    scriptProbe: isPlainObject(raw["scriptProbe"]) ? readProbe(raw["scriptProbe"]) : null, pendingDecisions: listOf(pendingDecisions, readDecision),
    ...compact({
      enabled, reason: typeof raw["reason"] === "string" ? raw["reason"] : undefined, reasonCode: text(raw["reasonCode"])?.trim(), reasonParams: paramsOf(raw["reasonParams"]), onlineOverrideUntil: text(raw["onlineOverrideUntil"]) ?? undefined,
      quietWindow: start && end && timezone ? { start, end, timezone } : undefined, script: script === null || typeof script === "string" ? text(script) : undefined,
      recentDecisions: Array.isArray(recentDecisions) ? listOf(recentDecisions, readDecision) : undefined,
    }),
  };
}

export const readProbe = ({ ok, state, reason, error, durationMs }: Data): DelegationScriptProbeResult => ({
  ok: ok === true, ...compact({
    state: oneOf(state, ["online", "resting", "default"]), reason: typeof reason === "string" || reason === null ? reason : undefined,
    error: typeof error === "string" ? error : undefined, durationMs: typeof durationMs === "number" ? durationMs : undefined,
  }),
});

function readDecision(row: Data): DelegationDecisionRecord | null {
  const caseId = text(row["caseId"]);
  return caseId ? {
    caseId, leaseId: text(row["leaseId"]), route: text(row["route"]) ?? "lease", optionId: text(row["optionId"]), confidence: text(row["confidence"]), rationale: text(row["rationale"]),
    compensationJson: text(row["compensationJson"]), reviewStatus: oneOf(row["reviewStatus"], ["accepted", "rolled_back"]) ?? "pending", reviewedAt: text(row["reviewedAt"]), createdAt: text(row["createdAt"]) ?? "",
  } : null;
}

function readDiff(raw: unknown): WorktreeDiffSummaryView | null {
  const row = objectOf(raw), worktreePath = text(row["worktreePath"]), scope = oneOf(row["scope"], ["working", "branch", "clean"]);
  return worktreePath && scope ? { worktreePath, scope, files: countOf(row["files"]), added: countOf(row["added"]), deleted: countOf(row["deleted"]) } : null;
}

function readReport(row: Data): ProjectQualityReportView | null {
  const repo = text(row["repo"]), worktreePath = text(row["worktreePath"]), reviewedCases = countOf(row["reviewedCases"]), average = numberOf(row["averageRounds"]) ?? 0;
  if ((!repo && !worktreePath) || reviewedCases === 0) return null;
  return {
    repo: repo ?? "", repoRoot: text(row["repoRoot"]), worktreePath: worktreePath ?? "", worktreePaths: textsOf(row["worktreePaths"]), windowDays: countOf(row["windowDays"]) || 30, reviewedCases,
    firstPassCount: countOf(row["firstPassCount"]), averageRounds: average > 0 ? Math.round(average * 10) / 10 : null, medianRoundDurationMs: numberOf(row["medianRoundDurationMs"]), multiRoundBlockers: countOf(row["multiRoundBlockers"]),
    hotspotFiles: listOf(row["hotspotFiles"], (f) => {
      const file = text(f["file"]);
      return file ? { file, casesCount: countOf(f["casesCount"]), findingsCount: countOf(f["findingsCount"]), blockerCount: countOf(f["blockerCount"]) } : null;
    }),
    rubricStats: listOf(row["rubricStats"], (r) => {
      const rubricId = text(r["rubricId"]), total = countOf(r["total"]), overruled = countOf(r["overruled"]);
      return rubricId ? { rubricId, total, overruled, effectiveFalsePositiveRate: numberOf(r["effectiveFalsePositiveRate"]) ?? (total > 0 ? overruled / total : 0) } : null;
    }),
  };
}

const readRubrics = (raw: unknown): readonly RubricCatalogItemView[] | undefined => (Array.isArray(raw) ? listOf(raw, readRubric) : undefined);
function readRubric(row: Data): RubricCatalogItemView | null {
  const id = text(row["id"]), namespace = oneOf(row["namespace"], ["owlgate", "user", "repo"]), { version, estimatedTokens, paths } = row;
  const known = <const T extends string>(list: unknown, allowed: readonly T[]): T[] => (Array.isArray(list) ? list : []).flatMap((v) => oneOf(v, allowed) ?? []);
  return id && namespace ? {
    id, namespace, version: typeof version === "number" ? version : 1, description: text(row["description"]) ?? "", roles: known(row["roles"], ["reviewer", "oracle"]), stages: known(row["stages"], ["review", "plan", "decide", "arbitrate"]),
    paths: Array.isArray(paths) ? paths.filter((p) => typeof p === "string") : ["**/*"], defaultEnforcement: oneOf(row["defaultEnforcement"], ["off", "advisory", "blocking"]) ?? "advisory",
    estimatedTokens: typeof estimatedTokens === "number" ? estimatedTokens : 0, sourcePath: text(row["sourcePath"]) ?? "", hasPrecheck: row["hasPrecheck"] === true, preview: text(row["preview"]) ?? "",
  } : null;
}
