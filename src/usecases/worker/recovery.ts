import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { decodeRoundOutcome, isInterrupted } from "../../kernel/round-outcome.js";
import type { OrcaPort } from "../../ports/orca.js";
import type { CaseRecord, RoundRecord } from "../../ports/store.js";

/**
 * A command can be killed after its worker has answered. The next run of the same command may then use that answer.
 * On exit the answer is bound to everything it was judged by. Later it counts only if all of that is still the same.
 */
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

function readEvidence(ctx: ReviewRecovery, r: RoundRecord, rendered?: string): { readonly text: string; readonly digest: string } | null {
  const id = ctx.current.kind === "plan" ? /^plan-[a-f0-9]{8}$/ : /^rev-[a-f0-9]{8}$/;
  if (!id.test(r.caseId) || !r.orcaDispatchId || r.round !== 1) return null;
  const path = join(ctx.stateDir, "cases", r.caseId, "round-1", "conclusion.json"), stat = lstatSync(path);
  if (!stat.isFile() || stat.size > MAX_CONCLUSION_BYTES || stat.mtimeMs < Date.parse(r.startedAt) - 1000) return null;
  const text = readFileSync(path, "utf8");
  const parts = [r.caseId, r.startedAt, r.orcaRunId, r.orcaTaskId, r.orcaDispatchId, r.headSha, ctx.policy, rendered ?? ctx.render(r.caseId, path), text];
  return { text, digest: createHash("sha256").update(JSON.stringify(parts)).digest("hex") };
}

/** Runs while the process exits, so it only does synchronous work and never throws. */
export function pinInterruptedReview(store: SqliteV1Store, ctx: ReviewRecovery, r: RoundRecord, rendered: string): void {
  try {
    const evidence = readEvidence(ctx, r, rendered);
    if (evidence && ctx.clean()) store.pinInterruptedDigest(r, evidence.digest);
  } catch {}
}

export async function readInterruptedReview(store: SqliteV1Store, orca: OrcaPort, ctx: ReviewRecovery, expected: Expected): Promise<{ readonly source: RoundRecord; readonly parsed: unknown } | null> {
  try {
    const prior = findInterruptedCase(store, ctx.current, expected.headSha), source = prior && store.getRound(prior.caseId, 1);
    if (!source || !isSameAttempt(source, expected)) return null;
    const digest = decodeRoundOutcome(source.result)?.interruptedDigest;
    if (!digest || !await orca.workerSucceeded?.(source.orcaDispatchId!)) return null;
    const evidence = readEvidence(ctx, source);
    const isLatest = listSiblings(store, ctx.current)[0]?.caseId === ctx.current.caseId;
    return isLatest && evidence?.digest === digest && ctx.clean() ? { source, parsed: JSON.parse(evidence.text) as unknown } : null;
  } catch { return null; }
}

const listSiblings = (store: SqliteV1Store, { repo, branch, kind }: CaseRecord): readonly CaseRecord[] => store.listCases({ repo, ...(branch ? { branch } : {}), kind, limit: 1 });

/** The case just before the current one, if it stopped in its first round and was about the same thing. */
function findInterruptedCase(store: SqliteV1Store, c: CaseRecord, headSha: string | null): CaseRecord | null {
  const isPlan = c.kind === "plan";
  if (isPlan ? !c.planHash || !c.planPath || !headSha || c.lastReviewedSha !== headSha : c.kind !== "review") return null;
  if (c.round !== 1 || !c.branch || c.branch === "HEAD") return null;
  const [latest, prior] = store.listCases({ repo: c.repo, branch: c.branch, kind: c.kind, role: c.role, limit: 2 });
  if (latest?.caseId !== c.caseId || latest.status !== "running" || prior?.status !== "error" || prior.round !== 1) return null;
  const sameSubject = (["worktreePath", "baseSha", "planHash", "planPath"] as const).every((key) => prior[key] === c[key]);
  return sameSubject && (isPlan ? prior.lastReviewedSha === headSha : !prior.lastReviewedSha) ? prior : null;
}

const isSameAttempt = (r: RoundRecord, expected: Expected): boolean =>
  Boolean(r.endedAt && r.orcaDispatchId && r.terminalHandle) && isInterrupted(r) &&
  (["agent", "model", "effort", "headSha", "cliVersion", "promptHash"] as const).every((key) => r[key] === expected[key]);
