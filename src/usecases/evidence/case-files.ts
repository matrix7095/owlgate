import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CaseRecord } from "../../ports/store.js";

/** The files that a round leaves in the state directory. */
export const caseRoundDir = (stateDir: string, caseId: string, round: number): string => join(stateDir, "cases", caseId, `round-${round}`);
export const planSnapshotPath = (stateDir: string, caseId: string, round: number): string => join(caseRoundDir(stateDir, caseId, round), "plan-snapshot.md");

function readWithHash(path: string, sha256: string): Buffer | null {
  try {
    const bytes = readFileSync(path);
    return createHash("sha256").update(bytes).digest("hex") === sha256 ? bytes : null;
  } catch { return null; }
}

/** The plan as Oracle read it in that round. Null when the copy is gone or is not that text. */
export const readPlanSnapshot = (stateDir: string, plan: Pick<CaseRecord, "caseId">, round: number, planHash: string | null | undefined): string | null =>
  planHash ? readWithHash(planSnapshotPath(stateDir, plan.caseId, round), planHash)?.toString("utf8") ?? null : null;

/** Where the reviewer can read the approved plan: the stored copy, or else the plan file while it is unchanged. */
export function resolveApprovedPlanPath(stateDir: string, plan: CaseRecord): string | null {
  const { planPath, planHash, caseId, round } = plan;
  if (!planPath) return null;
  if (!planHash || !/^[a-f0-9]{64}$/.test(planHash)) return planPath;
  const path = [...(plan.kind === "plan" ? [planSnapshotPath(stateDir, caseId, round)] : []), planPath].find((candidate) => readWithHash(candidate, planHash));
  if (path) return path;
  throw new Error(`Approved plan unavailable or changed for ${caseId}. Run owlgate oracle plan again with --force.`);
}
