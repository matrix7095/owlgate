import { readStatusSnapshot, SNAPSHOT_VERSION, type StatusSnapshotReading } from "../../../../kernel/status-reading.js";
import type { DelegationSnapshotView, V1PanelSnapshot } from "../../views/snapshot.js";
import { type Data, objectOf } from "./fields.js";
import { readLegacyStatus } from "./legacy-status.js";

type StatusParts = Pick<V1PanelSnapshot, "pipelines" | "projectReports" | "worktreeDiff" | "delegation" | "worktreeBadge" | "rubricsCatalog" | "rubricsWarnings">;
/** `problem` goes after the name of the host in a message. With a problem, `status` holds what can still be shown. */
export interface StatusReading { readonly status: StatusParts | null; readonly problem: string | null; readonly pluginOutdated?: boolean; readonly supportsTimedGrant?: boolean }

/** Format 1 shares the pipeline and decision schema with format 2. Validate its extra
 * fields before dropping them. Only the original wire version can authorize a grant. */
function readFormatOne(data: Data): StatusSnapshotReading {
  const { activeLease, remainingBudget, ...fields } = objectOf(data["delegation"]);
  let lease: Data | null = null;
  if (activeLease !== null) {
    const { maxDecisions: max, usedDecisions: used, ...terms } = objectOf(activeLease);
    if (typeof max !== "number" || !Number.isInteger(max) || max < 1 || typeof used !== "number" || !Number.isInteger(used) || used < 0 || used > max)
      return { kind: "invalid", path: "/delegation/activeLease" };
    if (remainingBudget !== max - used) return { kind: "invalid", path: "/delegation/remainingBudget" };
    lease = terms;
  } else if (remainingBudget !== null) return { kind: "invalid", path: "/delegation/remainingBudget" };
  return readStatusSnapshot({ ...data, snapshotVersion: SNAPSHOT_VERSION, delegation: { ...fields, activeLease: lease } });
}

export function readStatusReply(data: Data): StatusReading {
  const previous = data["snapshotVersion"] === 1, reading = previous ? readFormatOne(data) : readStatusSnapshot(data);
  if (reading.kind === "unversioned") return readLegacyStatus(data);
  if (reading.kind === "newer") return { status: null, problem: `uses status format ${reading.version}, which this plugin cannot read`, pluginOutdated: true };
  if (reading.kind === "invalid") return { status: null, problem: `sent status data that this plugin cannot read (${reading.path})` };
  const { pipelines, projectReports, worktreeDiff, delegation: state, worktreeBadge, rubricsCatalog, rubricsWarnings } = reading.snapshot;
  const delegation = previous && state.route === "lease" && state.activeLease
    ? { ...state, reason: "Delegated on the earlier CLI.", reasonCode: "lease_active", reasonParams: { leaseId: state.activeLease.leaseId } }
    : state;
  return {
    problem: null, supportsTimedGrant: !previous,
    status: {
      pipelines, delegation: delegation as DelegationSnapshotView, worktreeBadge,
      ...(projectReports ? { projectReports } : {}), ...(worktreeDiff ? { worktreeDiff } : {}), ...(rubricsCatalog ? { rubricsCatalog } : {}), ...(rubricsWarnings ? { rubricsWarnings } : {}),
    },
  };
}
