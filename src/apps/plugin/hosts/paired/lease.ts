import type { ActiveDelegationLeaseView } from "../../../../kernel/delegation.js";
import { objectOf, oneOf, text } from "./fields.js";

/** A grant must identify its scope and have a finite, positive duration. */
export function readLease(raw: unknown): ActiveDelegationLeaseView | null {
  const row = objectOf(raw), leaseId = text(row["leaseId"]), scopeType = oneOf(row["scopeType"], ["repo", "global"]), repo = text(row["repo"]);
  const grantedAt = text(row["grantedAt"]), expiresAt = text(row["expiresAt"]);
  if (!leaseId || !scopeType || !grantedAt || !expiresAt || !(Date.parse(grantedAt) < Date.parse(expiresAt))) return null;
  if (scopeType === "repo" ? !repo : row["repo"] !== null) return null;
  return { leaseId, scopeType, repo, grantedAt, expiresAt, ...(row["requiresRenewal"] === true ? { requiresRenewal: true } : {}) };
}
