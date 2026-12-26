import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { decodeRoundOutcome, isInterrupted, type QuestionCheckpoint } from "../../kernel/round-outcome.js";
import type { OrcaPort } from "../../ports/orca.js";
import type { CaseRecord, RoundRecord } from "../../ports/store.js";

/** Inputs needed to revalidate an interrupted round or a retained reviewer's answer. */
export interface ReviewRecovery {
  readonly current: CaseRecord;
  readonly stateDir: string;
  /** Everything outside the ledger that the verdict depends on. */
  readonly policy: string;
  readonly render: (caseId: string, conclusionPath: string) => string;
  /** True while the checkout is still the one that was judged. */
  readonly clean: () => boolean;
}
type Expected = Pick<RoundRecord, "agent" | "model" | "effort" | "headSha" | "cliVersion" | "promptHash">;
const MAX_CONCLUSION_BYTES = 2_000_000;

const answerPath = (ctx: ReviewRecovery, r: RoundRecord) => join(ctx.stateDir, "cases", r.caseId, "round-1", "conclusion.json");

function attemptDigest(ctx: ReviewRecovery, r: RoundRecord, rendered: string, evidence: unknown): string {
  const parts = [r.caseId, r.startedAt, r.orcaRunId, r.orcaTaskId, r.orcaDispatchId, r.headSha, ctx.policy, rendered, evidence];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function questionDigest(ctx: ReviewRecovery, r: RoundRecord, endedAt: string, deadlineMs: number): string {
  const { repo, branch, worktreePath, baseSha, planHash, planPath } = ctx.current;
  return attemptDigest(ctx, r, ctx.render(r.caseId, answerPath(ctx, r)), [repo, branch, worktreePath, baseSha, planHash, planPath, endedAt, deadlineMs]);
}

/** A question leaves a live assignment, not an answer. Never take a file that was already there. */
export function checkpointQuestion(ctx: ReviewRecovery, r: RoundRecord, endedAt: string, deadlineMs: number): QuestionCheckpoint | null {
  if (!r.orcaRunId || !r.orcaTaskId || !r.orcaDispatchId || r.round !== 1 || Date.now() >= deadlineMs) return null;
  try {
    const path = answerPath(ctx, r);
    if (lstatSync(path, { throwIfNoEntry: false }) || !ctx.clean()) return null;
    return { deadlineMs, digest: questionDigest(ctx, r, endedAt, deadlineMs) };
  } catch { return null; }
}

function readEvidence(ctx: ReviewRecovery, r: RoundRecord) {
  const id = ctx.current.kind === "plan" ? /^plan-[a-f0-9]{8}$/ : /^rev-[a-f0-9]{8}$/;
  if (!id.test(r.caseId) || !r.orcaDispatchId || r.round !== 1) return null;
  const path = answerPath(ctx, r), stat = lstatSync(path);
  if (!stat.isFile() || stat.size > MAX_CONCLUSION_BYTES || stat.mtimeMs < Date.parse(r.startedAt) - 1000) return null;
  return { text: readFileSync(path, "utf8"), mtimeMs: stat.mtimeMs, path };
}

/** Runs while the process exits, so it only does synchronous work and never throws. */
export function pinInterruptedReview(store: SqliteV1Store, ctx: ReviewRecovery, r: RoundRecord, rendered: string): void {
  try {
    const evidence = readEvidence(ctx, r);
    if (evidence && ctx.clean()) store.pinInterruptedDigest(r, attemptDigest(ctx, r, rendered, evidence.text));
  } catch {}
}

function recoverySource(store: SqliteV1Store, ctx: ReviewRecovery, expected: Expected) {
  const prior = previousCase(store, ctx.current, expected.headSha);
  if (!prior) return null;
  const source = store.getRound(prior.caseId, 1);
  if (!source?.endedAt || !source.orcaDispatchId || !source.terminalHandle || !isSameAttempt(source, expected)) return null;
  const outcome = decodeRoundOutcome(source.result);
  if (prior.status === "error") {
    const digest = outcome?.interruptedDigest;
    return digest && isInterrupted(source) ? { source, digest, question: null } : null;
  }
  const question = outcome?.questionCheckpoint;
  if (!question || Date.now() >= question.deadlineMs) return null;
  const digest = questionDigest(ctx, source, source.endedAt, question.deadlineMs);
  return digest === question.digest ? { source, digest, question } : null;
}

export async function readPriorAnswer(store: SqliteV1Store, orca: OrcaPort, ctx: ReviewRecovery, expected: Expected) {
  try {
    const candidate = recoverySource(store, ctx, expected);
    if (!candidate) return null;
    const { source, question, digest } = candidate;
    if (!await orca.workerSucceeded?.(source.orcaDispatchId!)) return null;
    if (question && Date.now() >= question.deadlineMs) return null;
    const evidence = readEvidence(ctx, source);
    if (!evidence) return null;
    if (question) {
      if (evidence.mtimeMs < Date.parse(source.endedAt!) || evidence.mtimeMs >= question.deadlineMs) return null;
    } else if (attemptDigest(ctx, source, ctx.render(source.caseId, evidence.path), evidence.text) !== digest) return null;
    const [latest] = listSiblings(store, ctx.current);
    if (latest?.caseId !== ctx.current.caseId || latest.status !== "running" || !ctx.clean()) return null;
    return { source, parsed: JSON.parse(evidence.text) as unknown, retained: Boolean(question) };
  } catch { return null; }
}

const listSiblings = (store: SqliteV1Store, { repo, branch, kind }: CaseRecord): readonly CaseRecord[] => store.listCases({ repo, ...(branch ? { branch } : {}), kind, limit: 1 });

/** The case just before the current one, if it stopped in its first round and was about the same thing. */
function previousCase(store: SqliteV1Store, c: CaseRecord, headSha: string | null): CaseRecord | null {
  const isPlan = c.kind === "plan";
  if (isPlan ? !c.planHash || !c.planPath || !headSha || c.lastReviewedSha !== headSha : c.kind !== "review") return null;
  if (c.round !== 1 || !c.branch || c.branch === "HEAD") return null;
  const [latest, prior] = store.listCases({ repo: c.repo, branch: c.branch, kind: c.kind, role: c.role, limit: 2 });
  if (latest?.caseId !== c.caseId || latest.status !== "running" || prior?.round !== 1 || (prior.status !== "error" && (isPlan || prior.status !== "human"))) return null;
  const sameSubject = (["worktreePath", "baseSha", "planHash", "planPath"] as const).every((key) => prior[key] === c[key]);
  return sameSubject && (isPlan ? prior.lastReviewedSha === headSha : !prior.lastReviewedSha) ? prior : null;
}

const isSameAttempt = (r: RoundRecord, expected: Expected): boolean =>
  (["agent", "model", "effort", "headSha", "cliVersion", "promptHash"] as const).every((key) => r[key] === expected[key]);
