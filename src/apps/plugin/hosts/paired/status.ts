import { readStatusSnapshot } from "../../../../kernel/status-reading.js";
import type { DelegationSnapshotView, V1PanelSnapshot } from "../../views/snapshot.js";
import type { Data } from "./fields.js";
import { readLegacyStatus } from "./legacy-status.js";

type StatusParts = Pick<V1PanelSnapshot, "pipelines" | "projectReports" | "worktreeDiff" | "delegation" | "worktreeBadge" | "rubricsCatalog" | "rubricsWarnings">;
/** `problem` goes after the name of the host in a message. With a problem, `status` holds what can still be shown. */
export interface StatusReading { readonly status: StatusParts | null; readonly problem: string | null; readonly pluginOutdated?: boolean; readonly supportsTimedGrant?: true }

export function readStatusReply(data: Data): StatusReading {
  const reading = readStatusSnapshot(data);
  if (reading.kind === "unversioned") return readLegacyStatus(data);
  if (reading.kind === "newer") return { status: null, problem: `uses status format ${reading.version}, which this plugin cannot read`, pluginOutdated: true };
  if (reading.kind === "invalid") return { status: null, problem: `sent status data that this plugin cannot read (${reading.path})` };
  const { pipelines, projectReports, worktreeDiff, delegation, worktreeBadge, rubricsCatalog, rubricsWarnings } = reading.snapshot;
  return {
    problem: null, supportsTimedGrant: true,
    status: {
      pipelines, delegation: delegation as DelegationSnapshotView, worktreeBadge,
      ...(projectReports ? { projectReports } : {}), ...(worktreeDiff ? { worktreeDiff } : {}), ...(rubricsCatalog ? { rubricsCatalog } : {}), ...(rubricsWarnings ? { rubricsWarnings } : {}),
    },
  };
}
