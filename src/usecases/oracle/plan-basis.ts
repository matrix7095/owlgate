import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { loadPolicy } from "../../adapters/fs/policy.js";
import { isCommitAncestor, readProjectSource, resolveCurrentBranch, resolveHeadSha } from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { replayBlockers } from "../../kernel/plan-convergence.js";
import { keepsOwnerDecisions, ownerDecisions } from "../../kernel/plan-confirmation.js";
import { planWordsKept } from "../../kernel/plan-sections.js";
import { resolveOracleConfig } from "../../kernel/policy.js";
import { decodeRoundOutcome, isJudgedPlan, type ProjectSource } from "../../kernel/round-outcome.js";
import type { CaseRecord } from "../../ports/store.js";
import { envOption, refuse, type Desk, type Refusal } from "../desk.js";
import { caseRoundDir, planSnapshotPath, readPlanSnapshot } from "../evidence/case-files.js";
import { isRenamedWorktreeLineage } from "../evidence/lineage.js";
import { caseProject } from "../evidence/plan-history.js";
import { judgedUnderRules, readPlanRules } from "../evidence/plan-rules.js";
import { hasScopeMoved, judgedUnderScope, readProjectScope, scopeProblem } from "../evidence/project-scope.js";
import { PAUSED } from "../worker/run.js";

/** What a plan is judged on, and which earlier case it continues. */
const REUSE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** At least this share of the words in the changed sections must survive before a rework can count as the same plan. Real reworks keep 80% or more. */
const MIN_REWORK_WORDS_KEPT = 0.5;
const OWNER_DECISION_NOTICE = "This plan quotes an owner decision. OwlGate checked its text, not its validity. Before you act or write outside the repository, confirm that it is still in force and covers this object and action. If you cannot, stop and ask the owner.";

export interface PlanRequest { readonly path: string; readonly shownPath: string; readonly note: string | null; readonly force: boolean; readonly timeoutMinutes: number | undefined }
export type PlanBasis = Exclude<ReturnType<typeof readPlanBasis>, Refusal>;
export const attempt = <T, F>(read: () => T, otherwise: F): T | F => { try { return read(); } catch { return otherwise; } };

/** Everything that decides whether an earlier answer still counts, read once. */
export function readPlanBasis(desk: Desk, path: string) {
  const { repoRoot, stateDir, ledger, env } = desk;
  const text = readFileSync(path, "utf8"), hash = createHash("sha256").update(text).digest("hex"), headSha = attempt(() => resolveHeadSha(repoRoot), null);
  const store = !ledger.exists() ? null : desk.canDispatch ? ledger.openForWork() : ledger.open(), source = readProjectSource(repoRoot);
  if (ledger.isPaused()) return refuse("PAUSED", PAUSED);
  const sameFile = store ? findCasesOfFile(desk, store, { path, source, headSha }) : [], latest = sameFile[0] ?? null;
  const policy = loadPolicy(repoRoot, envOption(desk)), scope = readProjectScope(repoRoot), rules = readPlanRules(repoRoot, scope, env);
  if (!rules.ok) return refuse("POLICY_CONFIG_ERROR", rules.error);
  const rounds = latest ? store!.listRounds(latest.caseId) : [];
  const judged = rounds.flatMap((record) => { const outcome = decodeRoundOutcome(record.result); return isJudgedPlan(outcome) ? [{ record, outcome }] : []; }), last = judged.at(-1);
  const snapshot = latest && last ? readPlanSnapshot(stateDir, latest, last.record.round, last.outcome.planHash) : null, problem = scopeProblem(scope);
  return {
    text, hash, headSha, store, source, scope, rules, sameFile, latest, judged, last, snapshot,
    isPolicyReadable: policy.ok, ownerConfirms: policy.ok && resolveOracleConfig(policy.policy).confirm_plans,
    /** The answer of the latest round, if that round was judged. */
    outcome: latest && last?.record.round === latest.round ? last.outcome : null, lastResult: decodeRoundOutcome(rounds.at(-1)?.result),
    /** True when the last answer was given under the scope and the rules in force now. */
    isCurrent: Boolean(last && snapshot !== null && judgedUnderScope(desk, last.record, scope) && judgedUnderRules(last.outcome, rules)),
    warnings: [...(problem ? [problem] : []), ...(ownerDecisions(text) ? [OWNER_DECISION_NOTICE] : [])],
  };
}

/** The cases of this plan file, newest first: those of the branch, or those from before it was renamed. */
function findCasesOfFile({ repoRoot, repo, branch, worktreePath }: Desk, store: SqliteV1Store, at: { readonly path: string; readonly source: ProjectSource; readonly headSha: string | null }): readonly CaseRecord[] {
  const path = normalizeWorktreePath(at.path);
  const isSameFile = (c: CaseRecord) => c.planPath !== null && normalizeWorktreePath(c.planPath) === path && caseProject(repoRoot, at.source, store.listRounds(c.caseId)) !== "elsewhere";
  const onBranch = store.listCases({ role: "oracle", kind: "plan", repo, branch, worktreePath }).filter(isSameFile);
  if (onBranch.length > 0) return onBranch;
  return store.listCases({ role: "oracle", kind: "plan", repo, worktreePath }).filter((c) => isSameFile(c) && isRenamedWorktreeLineage(repoRoot, c, at.headSha));
}

/** The case that this version of the plan continues, or null when it needs a full first review. */
export function findReworkedCase({ latest, outcome, isCurrent, snapshot, judged, store, lastResult, hash, text }: PlanBasis): CaseRecord | null {
  if (!latest || !store || !isCurrent || snapshot === null) return null;
  const isUnanswered = latest.status === "human" && !outcome, isRecent = Date.now() - Date.parse(latest.updatedAt) <= REUSE_MAX_AGE_MS;
  const wasAnotherPlan = lastResult?.samePlan === false && lastResult.planHash === hash;
  if ((latest.status !== "revise" && !isUnanswered) || !isRecent || wasAnotherPlan) return null;
  const { open } = replayBlockers(judged.map((j) => j.outcome)), stored = store.listFindings(latest.caseId, "open").filter((f) => f.severity === "blocker").map((f) => f.findingId);
  const hasSameBlockers = stored.length === open.length && open.every((id) => stored.includes(id));
  return hasSameBlockers && keepsOwnerDecisions(snapshot, text) && planWordsKept(snapshot, text) >= MIN_REWORK_WORDS_KEPT ? latest : null;
}

export const wasJudgedInCase = (store: SqliteV1Store, c: CaseRecord, hash: string): boolean =>
  c.planHash === hash || store.listRounds(c.caseId).some((r) => decodeRoundOutcome(r.result)?.planHash === hash);

/** False when the scope, the rules, the remote, the branch or the history of the judged commit changed since the basis was read. */
export function isBasisUnchanged({ repoRoot, branch, env }: Desk, { scope, rules, source, headSha }: PlanBasis, record: CaseRecord): boolean {
  const now = readProjectScope(repoRoot);
  if (hasScopeMoved(scope, now) || readPlanRules(repoRoot, now, env).key !== rules.key) return false;
  return attempt(() => {
    const { origin, common_dir } = readProjectSource(repoRoot), head = headSha && resolveHeadSha(repoRoot);
    const isSameHistory = !headSha || !head || head === headSha || isCommitAncestor(repoRoot, headSha, head);
    return origin === source.origin && common_dir === source.common_dir && isSameHistory && (resolveCurrentBranch(repoRoot) === branch || isRenamedWorktreeLineage(repoRoot, record, head));
  }, false);
}

export function keepPlanSnapshot({ stateDir }: Desk, caseId: string, round: number, text: string): void {
  mkdirSync(caseRoundDir(stateDir, caseId, round), { recursive: true });
  writeFileSync(planSnapshotPath(stateDir, caseId, round), text, "utf8");
}
