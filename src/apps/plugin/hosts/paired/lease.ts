import type { ActiveDelegationLeaseView } from "../../../../kernel/delegation.js";
import { type Data, numberOf, objectOf, oneOf, text } from "./fields.js";

const wholeNumber = (v: unknown, min: number): number | null => { const n = numberOf(v); return n !== null && Number.isInteger(n) && n >= min ? n : null; };

/** Null for anything that is not a complete lease: the panel must never show a delegation that has no limit. */
export function readLease(raw: unknown): ActiveDelegationLeaseView | null {
  const { leaseId, expiresAt, scopeType, repo, maxDecisions, usedDecisions = 0, grantedAt }: Data = objectOf(raw);
  const id = text(leaseId), end = text(expiresAt), scope = oneOf(scopeType, ["repo", "global"]), max = wholeNumber(maxDecisions, 1), used = wholeNumber(usedDecisions, 0);
  if (!id || !end || !Number.isFinite(Date.parse(end)) || !scope || max === null || used === null || used > max) return null;
  if (scope === "repo" && !text(repo)) return null;
  return { leaseId: id, scopeType: scope, repo: scope === "repo" ? text(repo) : null, maxDecisions: max, usedDecisions: used, grantedAt: text(grantedAt) ?? "", expiresAt: end };
}
