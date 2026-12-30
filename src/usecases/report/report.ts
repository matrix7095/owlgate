import { existsSync, statSync } from "node:fs";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { canonicalProjectPathKey } from "../../adapters/fs/project-path.js";
import { remoteIdentity } from "../../kernel/remote-url.js";
import { computeReviewerQualitySummary } from "../../kernel/review-quality.js";
import { decodeRoundOutcome, isSameFamily } from "../../kernel/round-outcome.js";
import { isPlainObject } from "../../kernel/utils.js";
import type { CaseKind, CaseRecord, CaseRole, CaseStatus, DelegationDecisionRecord, FindingRecord, RoundRecord } from "../../ports/store.js";
import { isRenamedWorktreeLineage } from "../evidence/lineage.js";
import type { RuntimeContext } from "../runtime.js";
import { readLedger } from "../status/ledger.js";
import { commonDirKey, isCheckoutInCommonDir, isCheckoutRoot, locateProject, projectScope, REAL_GIT, type ProjectGit } from "../status/locate.js";
import { matchesReportProjectScope, type ReportProjectScope } from "../status/same-project.js";
import { oncePerFolder } from "../status/snapshot.js";
import { summarizeActivity } from "./activity.js";
import { actionableReportCases, partitionReportAttention } from "./attention.js";
import { computeReportPlanCoverage, type IsRenamedLineage } from "./plan-coverage.js";

/** What happened since a date, in all projects or in one. */
export interface ReportHost extends ProjectGit {
  readonly isDirectory: (dir: string) => boolean; readonly pathExists: (dir: string) => boolean; readonly isRenamedWorktreeLineage: IsRenamedLineage;
}
export const REAL_HOST: ReportHost = { ...REAL_GIT, isDirectory: (dir) => statSync(dir).isDirectory(), pathExists: existsSync, isRenamedWorktreeLineage };
export interface ReportProject {
  readonly scope: ReportProjectScope; readonly primaryRoot: string;
  readonly hasPrimary: boolean; readonly commonDir: string;
}
export interface ReportQuery { readonly sinceMs: number; readonly days: number | null; readonly project: ReportProject | null; readonly includeUsage: boolean }
export type Report = ReturnType<typeof buildReport>["report"];

/** Null when the folder is not in a repository. */
export function locateReportProject(dir: string, host: ReportHost): ReportProject | null {
  try {
    if (!host.isDirectory(dir)) return null;
    const project = locateProject(dir, host), primary = host.resolveEffectivePrimaryRoot(project.repoRoot);
    const primaryRoot = primary ?? project.repoRoot;
    return { scope: projectScope(project, primaryRoot, host), primaryRoot, hasPrimary: primary !== null, commonDir: commonDirKey(project.repoRoot, host) };
  } catch { return null; }
}

export const readReport = (query: ReportQuery, ctx: RuntimeContext, host: ReportHost) => readLedger(ctx, (store) => buildReport(store, query, ctx, host));

function buildReport(store: SqliteV1Store, { sinceMs, days, project, includeUsage }: ReportQuery, { env }: RuntimeContext, host: ReportHost) {
  const since = new Date(sinceMs).toISOString(), scope = project?.scope ?? null, excluded = new Set<string>(), rounds = store.reportRounds(since);
  const isInScope = scopeFilter(project, host, excluded, rounds), cases = store.listCases({ sinceIso: since }).filter(isInScope);
  const reviews = cases.filter((c) => c.role === "reviewer"), oracles = cases.filter((c) => c.role === "oracle");
  const planCoverage = computeReportPlanCoverage({
    reviews, approvedPlans: store.listCases({ role: "oracle", kind: "plan", status: "approve" }).filter(isInScope), rounds, priorVerdicts: store.reportPriorVerdicts(since), scopeRepo: scope?.repo ?? null, isRenamedWorktreeLineage: host.isRenamedWorktreeLineage,
  });
  const decisionCases = store.reportDecisionCases(since), decisions = store.listDelegationDecisions({ sinceIso: since }).filter((d) => { const c = decisionCases.get(d.caseId); return !scope || (c !== undefined && isInScope(c)); }).map((d) => describeDecision(d, decisionCases.get(d.caseId)));
  const { activity, planConfirmations, usage, recoveredReviewIds } = summarizeActivity(store.reportActivity(since, includeUsage).filter(isInScope), includeUsage, env?.["HOME"] || env?.["USERPROFILE"]), watchpoints = store.reportWatchpoints(since);
  // Only after scoping can the short and full labels stand for the same retry.
  const actionableCases = actionableReportCases(scope?.origin ? cases.map((c) => c.repo === scope.repo ? c : { ...c, repo: scope.repo }) : cases, rounds, recoveredReviewIds);
  const countReviews = (status: CaseStatus) => reviews.filter((c) => c.status === status).length, countOracles = (kind: CaseKind) => oracles.filter((c) => c.kind === kind).length, planned = planCoverage.filter((r) => r.planCaseId !== null).length;
  const report = {
    since, totalCases: cases.length,
    scope: project ? { mode: "project", repo: project.scope.repo, repoRoot: project.primaryRoot, days } as const : { mode: "all", days } as const,
    windows: { cases: "updatedAt", activity: "startedAt", planConfirmations: "startedAt", delegationDecisions: "createdAt" },
    planConfirmations,
    unconfirmed: cases.flatMap((c) => { const last = store.unconfirmedSince(c); return last ? [{ caseId: c.caseId, kind: c.kind, since: last }] : []; }),
    ...partitionReportAttention(actionableCases, decisions, { rounds, successRounds: store.reportCompletedSuccessRounds(since) }), activity, ...(usage ? { usage } : {}),
    reviews: {
      total: reviews.length, passed: countReviews("pass"), blocked: countReviews("block"), skipped: countReviews("skipped"), tampered: countReviews("tampered"), sameFamilyFallbacks: reviews.filter((c) => isSameFamily(rounds.get(c.caseId))).length,
      withApprovedPlan: planned, withoutApprovedPlan: reviews.length - planned, unconfirmed: planCoverage.filter((r) => r.unconfirmed).length,
    },
    quality: computeReviewerQualitySummary(store.readReviewerCasesHistory({ sinceIso: since }).filter(({ c }) => isInScope(c))), planCoverage,
    oracles: { total: oracles.length, plans: countOracles("plan"), decisions: countOracles("decide"), arbitrations: countOracles("arbitrate") }, delegationDecisions: decisions,
    rubricStats: scope ? store.listRubricStatsForCases(cases.map((c) => c.caseId)) : store.listRubricStats(since),
    humanNeeded: actionableCases.filter((c) => c.status === "human").map(({ caseId, role, kind, branch, updatedAt }): { caseId: string; role: CaseRole; kind: CaseKind; branch: string | null; updatedAt: string } => ({ caseId, role, kind, branch, updatedAt })),
    skips: reviews.filter((c) => c.status === "skipped").map((c) => ({ caseId: c.caseId, branch: c.branch, reason: rounds.get(c.caseId)?.reason ?? "User skipped" })),
    oracleItems: oracles.map((c) => describeOracleCase(c, rounds.get(c.caseId), watchpoints.get(c.caseId))),
  };
  return { report, warnings: excluded.size > 0 && scope ? [`Excluded ${excluded.size} removed worktree path(s) under "${scope.repo}" without verified worktree ancestry.`] : [] };
}

function checkoutLookup({ scope, commonDir, hasPrimary }: ReportProject, host: ReportHost, excluded: Set<string>) {
  const pathExists = oncePerFolder(host.pathExists);
  const onUnprovenRemovedWorktree = (path: string) => { excluded.add(canonicalProjectPathKey(path) || path); };
  const sameOrigin = oncePerFolder((path) => {
    try { return remoteIdentity(host.resolveOriginUrl(path)) === scope.origin; }
    catch { return false; }
  });
  const isLiveSibling = oncePerFolder((path) => {
    const linked = hasPrimary
      ? canonicalProjectPathKey(host.resolveEffectivePrimaryRoot(path)) === scope.primaryRoot && isCheckoutRoot(path, host)
      : isCheckoutInCommonDir(path, commonDir, host);
    return linked && sameOrigin(path);
  });
  const belongsToOrigin = oncePerFolder((path) => {
    const key = canonicalProjectPathKey(path);
    if (key === scope.repoRoot) return true;
    // Submodules have a checkout root even when they have no linked primary worktree.
    if (pathExists(path)) return isCheckoutRoot(path, host) && sameOrigin(path);
    if (scope.registeredWorktreeKeys?.has(key)) return true;
    onUnprovenRemovedWorktree(path);
    return false;
  });
  return { isLiveSibling, belongsToOrigin, pathExists, onUnprovenRemovedWorktree };
}

type ReportRow = CaseRecord | ReturnType<SqliteV1Store["reportActivity"]>[number];
function scopeFilter(project: ReportProject | null, host: ReportHost, excluded: Set<string>, rounds: ReadonlyMap<string, RoundRecord>): (target: ReportRow) => boolean {
  if (!project) return () => true;
  const { scope, commonDir } = project, { origin } = scope;
  const lookup = checkoutLookup(project, host, excluded);
  const sourceOf = (target: ReportRow) => {
    const round = "caseId" in target ? rounds.get(target.caseId) : target.round;
    return decodeRoundOutcome(round?.result)?.projectSource;
  };
  const matchesSource = (target: ReportRow) => {
    const source = sourceOf(target);
    if (!source) return true;
    return source.origin ? source.origin === origin : !!commonDir && canonicalProjectPathKey(source.common_dir) === commonDir;
  };
  const local = (target: ReportRow) => matchesReportProjectScope(target, scope, lookup) && matchesSource(target);
  if (!origin) return local;

  // URL labels keep two encoded segments. scp labels keep the original path, including any leading slash.
  const full = origin.slice(origin.indexOf("/") + 1), short = full.split("/").slice(-2).join("/");
  const paths = new Set([full]);
  try { paths.add(decodeURI(full)); } catch { /* A literal percent can occur in a Git path. */ }
  return (target) => {
    if (target.kind === "plan") {
      const recorded = sourceOf(target)?.origin;
      if (recorded) return recorded === origin;
    }
    if (target.repo === scope.repo || target.repo === short || paths.has(target.repo.replace(/^\/+/, ""))) {
      return lookup.belongsToOrigin(target.worktreePath) && matchesSource(target);
    }
    return (!target.repo || /^local\//i.test(target.repo)) && local(target);
  };
}

function describeDecision(d: DelegationDecisionRecord, c: CaseRecord | undefined) {
  const { caseId, route, optionId, confidence, rationale, reviewStatus, reviewedAt, createdAt } = d;
  return { caseId, repo: c?.repo ?? null, branch: c?.branch ?? null, route, optionId, confidence, rationale, compensation: parseObject(d.compensationJson), reviewStatus, reviewedAt, createdAt };
}
function parseObject(json: string | null): Record<string, unknown> | null {
  try { const value: unknown = JSON.parse(json ?? "null"); return isPlainObject(value) ? value : null; } catch { return null; }
}

function describeOracleCase(c: CaseRecord, last: RoundRecord | undefined, openBlockers: readonly FindingRecord[] = []) {
  const outcome = decodeRoundOutcome(last?.result), softLanded = outcome?.softLanded === true, points = c.kind === "plan" && softLanded ? openBlockers.map((f) => ({ id: f.findingId, section: f.file, claim: f.claim })) : [];
  return {
    caseId: c.caseId, kind: c.kind, status: c.status, round: c.round, planMaxRounds: outcome?.planMaxRounds ?? null, softLanded, advisoryWatchpointIds: points.map((w) => w.id), advisoryWatchpoints: points,
    target: c.planPath ?? c.branch ?? c.caseId, model: last?.agent && last.model ? `${last.agent}/${last.model}` : null, updatedAt: c.updatedAt,
    result: outcome?.effectiveResult ?? null, summary: outcome?.summary ?? null, revisitWhen: outcome?.revisitWhen ?? null,
  };
}
