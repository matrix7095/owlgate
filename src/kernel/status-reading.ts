import { validateStatusSnapshot, type StatusSnapshot } from "../contracts/index.js";
import { isValidDelegationRouteState } from "./delegation.js";

/** The version of the status that one host sends to another. */
export const SNAPSHOT_VERSION = 2;
export type StatusSnapshotReading =
  | { readonly kind: "ok"; readonly snapshot: StatusSnapshot }
  | { readonly kind: "unversioned" }
  | { readonly kind: "newer"; readonly version: number }
  | { readonly kind: "invalid"; readonly path: string };

/** Reads status data from another host. The caller must not show data that is not `ok`. */
export function readStatusSnapshot(data: Readonly<Record<string, unknown>>): StatusSnapshotReading {
  const { snapshotVersion: version } = data;
  if (version === undefined) return { kind: "unversioned" };
  if (typeof version === "number" && version > SNAPSHOT_VERSION) return { kind: "newer", version };
  const parsed = validateStatusSnapshot(data);
  if (!parsed.ok) {
    const { path = "/", missingProperty } = parsed.issues[0] ?? {};
    return { kind: "invalid", path: missingProperty ? `${path === "/" ? "" : path}/${missingProperty}` : path };
  }
  const path = isConsistentDelegation(parsed.value.delegation) ? findRepeatedFinding(parsed.value) : "/delegation";
  return path ? { kind: "invalid", path } : { kind: "ok", snapshot: parsed.value };
}

/** The schema cannot say that a list has no two entries with the same key. */
function findRepeatedFinding({ pipelines }: StatusSnapshot): string | null {
  for (const [p, { findings }] of pipelines.entries()) {
    const keys = findings.map(({ caseId, id }) => JSON.stringify([caseId, id])), repeated = keys.findIndex((key, i) => keys.indexOf(key) < i);
    if (repeated >= 0) return `/pipelines/${p}/findings/${repeated}`;
  }
  return null;
}

function isConsistentDelegation({ presence, route, allowOracleDecide, activeLease: lease }: StatusSnapshot["delegation"]): boolean {
  if (!isValidDelegationRouteState(presence, route, lease !== null)) return false;
  if (lease?.requiresRenewal && (allowOracleDecide || (route !== "paused" && route !== "pep_blocked"))) return false;
  return lease === null || (lease.leaseId.trim() !== "" && Date.parse(lease.grantedAt) < Date.parse(lease.expiresAt) && (lease.scopeType === "global" ? lease.repo === null : Boolean(lease.repo?.trim())));
}
