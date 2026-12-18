import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { parseRoundResultJson } from "../../../kernel/case-summary.js";
import type { OrcaPort } from "../../../ports/orca.js";
import type { CaseRecord, RoundRecord } from "../../../ports/store.js";

export interface ReviewRecovery {
  readonly current: CaseRecord;
  readonly stateDir: string;
  readonly policy: string;
  readonly render: (caseId: string, conclusionPath: string) => string;
  readonly clean: () => boolean;
}

function evidence(ctx: ReviewRecovery, r: RoundRecord, rendered?: string) {
  if (!/^rev-[a-f0-9]{8}$/.test(r.caseId) || !r.orcaDispatchId || r.round !== 1) return null;
  const path = join(ctx.stateDir, "cases", r.caseId, "round-1", "conclusion.json");
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 2_000_000 || stat.mtimeMs < Date.parse(r.startedAt) - 1000) return null;
  const text = readFileSync(path, "utf8");
  const digest = createHash("sha256").update(JSON.stringify([
    r.caseId, r.startedAt, r.orcaRunId, r.orcaTaskId, r.orcaDispatchId, r.headSha,
    ctx.policy, rendered ?? ctx.render(r.caseId, path), text,
  ])).digest("hex");
  return { text, digest };
}

// The store's earlier exit listener closes the owner first. No exit handler can set a verdict.
export function pinInterruptedReview(store: SqliteV1Store, ctx: ReviewRecovery, r: RoundRecord, rendered: string) {
  try {
    const bound = evidence(ctx, r, rendered);
    if (bound && ctx.clean()) store.pinInterruptedDigest(r, bound.digest);
  } catch { /* Missing evidence always requires a fresh review. */ }
}

export async function readInterruptedReview(store: SqliteV1Store, orca: OrcaPort, ctx: ReviewRecovery,
  expected: Pick<RoundRecord, "agent" | "model" | "effort" | "headSha" | "cliVersion" | "promptHash">) {
  try {
    const c = ctx.current;
    if (c.round !== 1 || !c.branch || c.branch === "HEAD") return null;
    const [latest, prior] = store.listCases({ repo: c.repo, branch: c.branch, kind: "review", limit: 2 });
    if (latest?.caseId !== c.caseId || latest.status !== "running" || prior?.status !== "error" ||
        prior.round !== 1 || prior.worktreePath !== c.worktreePath || prior.baseSha !== c.baseSha ||
        prior.planHash !== c.planHash || prior.planPath !== c.planPath || prior.lastReviewedSha) return null;
    const r = store.getRound(prior.caseId, 1);
    if (!r?.endedAt || !r.orcaDispatchId || !r.terminalHandle || !r.reason.endsWith("[coordinator interrupted]") ||
        r.agent !== expected.agent || r.model !== expected.model || r.effort !== expected.effort ||
        r.headSha !== expected.headSha || r.cliVersion !== expected.cliVersion || r.promptHash !== expected.promptHash) return null;
    const digest = parseRoundResultJson(r.result)?.["interrupted_digest"];
    if (typeof digest !== "string") return null;
    const read = await orca.workerRead({ dispatchId: r.orcaDispatchId });
    if (!read.ok || read.dispatchId !== r.orcaDispatchId || read.dispatchState !== "completed" ||
        read.outcome !== "succeeded" || read.attention.length ||
        (read.workerState && !["succeeded", "completed"].includes(read.workerState))) return null;
    const bound = evidence(ctx, r);
    if (!bound || bound.digest !== digest || !ctx.clean()) return null;
    return { source: r, parsed: JSON.parse(bound.text) as unknown };
  } catch { return null; }
}
