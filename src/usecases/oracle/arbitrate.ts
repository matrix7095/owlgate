import { randomUUID } from "node:crypto";
import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { formatReviewStatusDescription } from "../../adapters/forge/status-port.js";
import { runPinnedDiff } from "../../adapters/git/diff.js";
import { hasLocalCommit, remoteIdentity, resolveHeadSha, resolveOriginUrl } from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { isObjectId } from "../../kernel/git-output.js";
import { buildOracleArbitrateSpec } from "../../kernel/oracle-specs.js";
import { validateOracleConclusionSemantics } from "../../kernel/oracle-check.js";
import { resolveReviewConfig } from "../../kernel/policy.js";
import { filterGeneratedUnifiedDiff } from "../../kernel/review-diff.js";
import { stepReviewLoop } from "../../kernel/review-loop.js";
import type { CommitStatusState, ForgePort } from "../../ports/forge.js";
import type { CaseRecord, FindingRecord, RoundTrigger } from "../../ports/store.js";
import { envOption, type Desk, type Refusal } from "../desk.js";
import { hasPlanReceipt } from "../evidence/plan-approval.js";
import { inspectPlanGate, ownerRequired, PLAN_RECOVERY, PLAN_UNAVAILABLE, readGitStrictly } from "../evidence/plan-gate.js";
import { loadPolicyForRef } from "../evidence/policy-at-ref.js";
import { judgedUnderScope, readProjectScope } from "../evidence/project-scope.js";
import { hashPromptTemplate, loadOracleTemplate } from "../prompts.js";
import { writeCommitStatusSafe, type ForgeStatusWriteSummary } from "../publish.js";
import { countDecidedArbitrations, makeCaseRecord } from "../records.js";
import { closeCaseTerminals } from "../worker/release.js";
import { PAUSED } from "../worker/run.js";
import { arbiterSentence, chooseOracle, pickNotes, type OracleChoice } from "./model.js";
import { attempt } from "./plan-basis.js";
import { HeldRound, runOracleRound } from "./round.js";

/** Oracle rules on the open blockers of a review that the author disputes, or that came back too often. */
export interface ArbitrationRequest {
  readonly reviewCaseId: string; readonly trigger: RoundTrigger; readonly forge: ForgePort; readonly authorFamily: string | null; readonly timeoutMinutes?: number | undefined;
}
interface Ruling { readonly finding_id: string; readonly ruling: "upheld" | "overruled"; readonly reason: string }
/** Printed as it is by `oracle arbitrate` and `dispute`. */
export interface ArbitrationResult {
  readonly exitCode: number; readonly oracleCaseId: string; readonly reviewCaseId: string;
  readonly outcome: "pass_by_arbitration" | "block" | "escalate_human" | "error";
  readonly rulings: readonly Ruling[]; readonly arbitrationsCount: number;
  readonly model?: { readonly agent: string; readonly model: string; readonly family: string; readonly crossFamily: boolean | null };
  readonly message: string;
  /** Missing when nothing was to be published. */ readonly forgeStatus?: ForgeStatusWriteSummary;
}
interface Problem { readonly exitCode: number; readonly message: string }
const problem = (exitCode: number, message: string): Problem => ({ exitCode, message });
const failed = (reviewCaseId: string, { exitCode, message }: Problem, oracleCaseId = "", arbitrationsCount = 0): ArbitrationResult =>
  ({ exitCode, oracleCaseId, reviewCaseId, outcome: "error", rulings: [], arbitrationsCount, message });

const SCOPE_CHANGED = "The project scope changed after this review. Run `owlgate review` again; a ruling on the old findings would not apply.";

/** Comparing the trees also catches the same change committed under another ID. */
function changeTrees(root: string, base: string, head: string): string[] | null {
  if (base === head) return null;
  readGitStrictly(root, "merge-base", "--is-ancestor", base, head);
  const rows = readGitStrictly(root, "rev-list", "--format=%T %P", "--no-commit-header", `${base}..${head}`, "--");
  const trees: string[] = [];
  for (const row of rows.trim().split(/\r?\n/)) {
    const [tree, ...parents] = row.split(" ");
    // A merge can reach the base on one side while a shallow root hides shared history on the other.
    if (!isObjectId(tree) || !parents.length || !parents.every(isObjectId)) return null;
    trees.push(tree);
  }
  return trees;
}

function sameOrigin(root: string, other: string): boolean {
  const url = resolveOriginUrl(root), otherUrl = resolveOriginUrl(other), origin = remoteIdentity(url);
  return Boolean(url && url === otherUrl) || (origin !== null && origin === remoteIdentity(otherUrl));
}

function independentReview(desk: Desk, other: CaseRecord, base: string, trees: ReadonlySet<string>, since: number): boolean {
  const { status, worktreePath, lastReviewedSha: head } = other;
  if (!worktreePath || worktreePath === desk.worktreePath || !isObjectId(head) || !["block", "pass", "skipped"].includes(status)) return false;
  if (other.baseSha !== base && !(status === "skipped" && other.baseSha === null)) return false;
  // A skip can move an existing case to a different change. Its earlier rounds still count.
  const rounds = desk.ledger.open().listRounds(other.caseId);
  if (rounds.length !== other.round || rounds.at(-1)?.headSha !== head) return false;
  const heads = new Set([head]);
  for (const round of rounds) {
    if (round.endedAt && Date.parse(round.endedAt) < since) continue;
    if (!isObjectId(round.headSha)) return false;
    heads.add(round.headSha);
  }
  return [...heads].every(sha => {
    // A missing object here is not proof of divergence. Check the recorded commit in its original clone.
    const root = hasLocalCommit(desk.repoRoot, sha) ? desk.repoRoot : worktreePath;
    if (root !== desk.repoRoot && !sameOrigin(desk.repoRoot, root)) return false;
    return changeTrees(root, base, sha)?.every(tree => !trees.has(tree)) ?? false;
  });
}

/** The review under arbitration. That can take many minutes, and a newer round, pass or skip owns the case from then on. */
class DisputedReview {
  #expected: CaseRecord;
  constructor(readonly desk: Desk, readonly store: SqliteV1Store, readonly forge: ForgePort, readonly record: CaseRecord, readonly manual: boolean) { this.#expected = record; }

  supersededBy(): CaseRecord | null {
    const { desk, store, record } = this, { repo, branch, worktreePath, lastReviewedSha: head, baseSha: base } = record;
    if (!branch) return null;
    const filter = { role: "reviewer", kind: "review", repo, branch } as const;
    const latest = store.findLatestCase(filter);
    if (!latest || latest.caseId === record.caseId) return null;
    if (!this.manual || record.status !== "block" || branch === "HEAD" || desk.repo !== repo || desk.branch !== branch || desk.worktreePath !== worktreePath) return latest;
    if (!isObjectId(head) || !isObjectId(base) || latest.worktreePath === worktreePath) return latest;
    return attempt(() => {
      if (resolveHeadSha(desk.repoRoot) !== head) return latest;
      const own = changeTrees(desk.repoRoot, base, head);
      if (!own) return latest;
      const trees = new Set(own), since = Date.parse(record.updatedAt);
      // An unrelated newest case can hide a genuine replacement between it and the requested review.
      const recent = store.listCases({ ...filter, sinceIso: record.updatedAt });
      if (recent[0]?.caseId !== latest.caseId) return latest;
      for (const other of recent) {
        if (other.caseId === record.caseId) return null;
        if (!independentReview(desk, other, base, trees, since)) return other;
      }
      return latest;
    }, latest);
  }

  settle(status: CaseRecord["status"], findings: readonly FindingRecord[] = []): boolean {
    if (this.manual && this.supersededBy()) return false;
    const next = { ...this.record, status, updatedAt: new Date().toISOString() };
    if (!this.store.commitCase({ expected: this.#expected, next, findings })) return false;
    this.#expected = next;
    return true;
  }
  async publish(state: CommitStatusState, text: string): Promise<Pick<ArbitrationResult, "forgeStatus">> {
    const { lastReviewedSha: sha, caseId } = this.record;
    if (!sha || !this.store.isCaseUnchanged(this.#expected) || (this.manual && this.supersededBy())) return {};
    if (state === "success" && this.desk.ledger.isPaused()) return { forgeStatus: { written: false, kind: this.forge.kind, state, message: "OwlGate is paused." } };
    return { forgeStatus: await writeCommitStatusSafe(this.forge, sha, state, formatReviewStatusDescription(text, caseId)) };
  }
  changed(): Problem { return problem(2, `Review case "${this.record.caseId}" changed during arbitration. The ruling was not applied.`); }
  openBlockers(): readonly FindingRecord[] {
    return this.store.listFindings(this.record.caseId).filter((f) => (f.status === "open" || f.status === "upheld") && f.severity === "blocker");
  }
  /** What makes a ruling worthless: another scope, or a plan that no longer covers the change. */
  findObstacle(): Problem | null {
    const { desk, store, record } = this, { repoRoot } = desk;
    if (!record.lastReviewedSha) return null;
    if (!judgedUnderScope(desk, store.getRound(record.caseId, record.round), readProjectScope(repoRoot))) return problem(2, SCOPE_CHANGED);
    const gate = inspectPlanGate(repoRoot, record.lastReviewedSha), identity = { repoRoot, stateDir: desk.stateDir, repo: record.repo, branch: record.branch ?? "", ...envOption(desk) };
    if (gate.kind === "unknown") return problem(2, PLAN_UNAVAILABLE);
    if (gate.kind === "owner") return problem(3, ownerRequired(gate));
    return gate.kind === "required" && !hasPlanReceipt(identity, store, gate, record) ? problem(2, PLAN_RECOVERY) : null;
  }
}

export async function arbitrate(desk: Desk, request: ArbitrationRequest): Promise<ArbitrationResult> {
  const { reviewCaseId } = request;
  if (desk.ledger.isPaused()) return failed(reviewCaseId, problem(2, PAUSED));
  const store = desk.ledger.openForWork(), record = store.getCase(reviewCaseId);
  if (!record || record.role !== "reviewer" || record.kind !== "review") return failed(reviewCaseId, problem(2, `Review case "${reviewCaseId}" not found.`));
  const review = new DisputedReview(desk, store, request.forge, record, request.trigger === "manual"), latest = review.supersededBy();
  if (latest) return failed(reviewCaseId, problem(2, `Review case "${reviewCaseId}" has been superseded by "${latest.caseId}".`));
  if (record.status !== "block" && record.status !== "pass") {
    const next = record.status === "human"
      ? "The owner must resolve this case. If the reviewer asked a question, answer it in the original reviewer session."
      : "Check the review with `owlgate status` and rerun `owlgate review` if needed.";
    return failed(reviewCaseId, problem(2, `Cannot arbitrate review case "${reviewCaseId}" in state "${record.status}". ${next}`));
  }
  const obstacle = review.findObstacle();
  if (obstacle) return failed(reviewCaseId, obstacle);
  const blockers = review.openBlockers();
  if (blockers.length === 0) return passWithoutRuling(review);

  const choice = await chooseOracle(desk, { authorFamily: request.authorFamily, avoidFamily: store.listRounds(reviewCaseId).at(-1)?.family ?? null, wanted: "`roles.oracle` candidates" });
  if (choice.kind === "refused") {
    const status = NOT_CHOSEN[choice.code];
    if (status) await review.publish("error", status);
    return failed(reviewCaseId, choice);
  }
  const earlier = countDecidedArbitrations(store, record.repo, reviewCaseId), oracleCaseId = `arb-${randomUUID().slice(0, 8)}`;
  const held = await askForRulings(review, request, blockers, choice, oracleCaseId);
  if (held.kind === "held") return applyRulings(review, held, blockers, choice, earlier);
  const needsHuman = held.code === "ORACLE_QUESTION" || held.code === "INVALID_ORACLE_CONCLUSION";
  await review.publish(needsHuman ? "pending" : "error", needsHuman ? "Oracle arbitration requires human input" : `Oracle arbitration failed (${held.code})`);
  return failed(reviewCaseId, held, oracleCaseId, earlier);
}

const NOT_CHOSEN: Readonly<Record<string, string>> = {
  POLICY_CONFIG_ERROR: "Oracle arbitration failed to load policy", NO_ORCA_TERMINAL: "Missing Orca terminal or chat session context; arbitration failed", NO_AVAILABLE_MODEL: "No available Oracle model; arbitration failed",
};

async function passWithoutRuling(review: DisputedReview): Promise<ArbitrationResult> {
  const { caseId: reviewCaseId, status } = review.record;
  let published: Pick<ArbitrationResult, "forgeStatus"> = {};
  if (status === "block") {
    if (!review.settle("pass")) return failed(reviewCaseId, review.changed());
    await closeCaseTerminals(review.store, review.desk.orca, reviewCaseId);
    published = await review.publish("success", "No open blockers remaining; review passed");
  }
  return { exitCode: 0, oracleCaseId: "", reviewCaseId, outcome: "pass_by_arbitration", rulings: [], arbitrationsCount: 0, message: "No open blocking findings remaining.", ...published };
}

function askForRulings({ desk, record }: DisputedReview, { trigger, timeoutMinutes }: ArbitrationRequest, blockers: readonly FindingRecord[], choice: OracleChoice, oracleCaseId: string): Promise<HeldRound | Refusal> {
  const { caseId: reviewCaseId, repo, branch, baseSha, lastReviewedSha: headSha } = record, template = loadOracleTemplate(desk.repoRoot, "arbitrate"), diffExcerpt = readReviewedDiff(desk, record);
  return runOracleRound(desk, {
    record: makeCaseRecord({ caseId: oracleCaseId, role: "oracle", kind: "arbitrate", repo, branch, worktreePath: desk.worktreePath, status: "running", round: 1, baseSha, lastReviewedSha: headSha, planPath: reviewCaseId }),
    trigger, pick: choice.pick, headSha, promptHash: hashPromptTemplate(template), timeoutMinutes: timeoutMinutes ?? resolveReviewConfig(choice.policy).timeout_minutes,
    reason: `Oracle arbitration for ${reviewCaseId}${arbiterSentence(choice)}${pickNotes(choice)}`,
    check: (parsed) => validateOracleConclusionSemantics(parsed, { kind: "arbitrate", openFindingIds: blockers.map((f) => f.findingId) }),
    render: (conclusionPath, retryErrors) => buildOracleArbitrateSpec({
      template, oracleCaseId, reviewCaseId, baseSha, headSha, diffExcerpt, conclusionPath, ...(retryErrors ? { retryErrors } : {}),
      findings: blockers.map((f) => ({ id: f.findingId, severity: f.severity, file: f.file, line: f.line, claim: f.claim, dispute: f.dispute })),
    }),
  }, HeldRound);
}

/** The reviewed change without generated files. The base commit says which files are generated, so a change cannot hide its own. */
function readReviewedDiff(desk: Desk, { baseSha, lastReviewedSha }: CaseRecord): string | null {
  if (!baseSha || !lastReviewedSha) return null;
  const trusted = loadPolicyForRef(desk.repoRoot, baseSha, envOption(desk)), generated = trusted.ok ? resolveReviewConfig(trusted.policy).generated_paths : [];
  return attempt(() => filterGeneratedUnifiedDiff(runPinnedDiff(desk.repoRoot, baseSha, lastReviewedSha), generated, generated.length > 0 ? new PicomatchGlobMatcher() : undefined), null);
}

async function applyRulings(review: DisputedReview, held: HeldRound, blockers: readonly FindingRecord[], choice: OracleChoice, earlier: number): Promise<ArbitrationResult> {
  const { record, store, desk } = review, { caseId: reviewCaseId } = record, oracleCaseId = held.round.caseId, rulings = held.conclusion.rulings ?? [];
  const giveUp = async (result: ArbitrationResult) => { held.settle({ status: "error" }); await held.badge("clear"); return result; };
  const obstacle = review.findObstacle();
  if (obstacle) {
    await review.publish("error", "Plan evidence changed during arbitration");
    return giveUp(failed(reviewCaseId, obstacle));
  }
  const { action, nextState } = weighRulings(record, blockers, rulings, choice, earlier), tag = arbiterSentence(choice);
  const end = action.kind === "pass_by_arbitration" ? { exitCode: 0, outcome: action.kind, status: "pass", text: "Passed via Oracle arbitration", message: `Passed via Oracle arbitration (${oracleCaseId})${tag}` } as const
    : action.kind === "escalate_human" ? { exitCode: 3, outcome: action.kind, status: "human", text: "Findings still upheld after second arbitration; escalating to human", message: `${action.reason}${tag}` } as const
    : { exitCode: 1, outcome: "block", status: "block", text: "Oracle arbitration upheld findings", message: `Oracle arbitration upheld ${nextState.openFindings.length} finding(s) (${oracleCaseId}).${tag}` } as const;
  const ruled = rulings.flatMap(({ finding_id, ruling, reason }) => { const found = store.getFinding(reviewCaseId, finding_id); return found ? [{ ...found, status: ruling, rulingReason: reason }] : []; });
  if (!review.settle(end.status, ruled)) return giveUp(failed(reviewCaseId, review.changed(), oracleCaseId));
  held.settle({ status: "decided" });
  await (end.status === "human" ? held.badge("human", record) : held.badge("clear"));
  await closeCaseTerminals(store, desk.orca, reviewCaseId);
  const published = await review.publish(end.status === "pass" ? "success" : "failure", end.text);
  const { agent, model, family, crossFamily } = choice.pick;
  return { exitCode: end.exitCode, oracleCaseId, reviewCaseId, outcome: end.outcome, rulings, arbitrationsCount: nextState.arbitrations, model: { agent, model, family, crossFamily }, message: end.message, ...published };
}

function weighRulings(c: CaseRecord, blockers: readonly FindingRecord[], rulings: readonly Ruling[], { policy }: OracleChoice, arbitrations: number) {
  const cfg = resolveReviewConfig(policy);
  return stepReviewLoop({
    caseId: c.caseId, repo: c.repo, branch: c.branch ?? "", worktreePath: c.worktreePath, round: c.round, lastReviewedSha: c.lastReviewedSha, lastVerdict: "BLOCK", reviewer: null, arbitrations,
    openFindings: blockers.map(({ findingId: id, severity, file, line, claim, status }) => ({ id, severity, file, line, claim, status })),
  }, { type: "arbitration_ruled", rulings: rulings.map(({ finding_id: findingId, ruling, reason }) => ({ findingId, ruling, reason })) }, {
    arbitrateAfter: cfg.arbitrate_after, maxRounds: cfg.max_rounds, rotateAfterRounds: cfg.rotate_after_rounds, rotateAfterTokens: cfg.rotate_after_tokens,
  });
}
