import type { OrcaWorkerApi } from "orca/worker";
import { type JumpContext, jumpToSession } from "../../src/apps/plugin/hosts/session-jump.js";
import { type LocalSnapshotRequest, readLocalSnapshot } from "../../src/apps/plugin/hosts/local/snapshot.js";
import type { V1JumpRequest } from "../../src/apps/plugin/views/replies.js";

export const buildV1PanelSnapshot = ({ host }: OrcaWorkerApi, request?: LocalSnapshotRequest) => readLocalSnapshot(host, request);
export const jumpToV1Session = ({ host }: OrcaWorkerApi, req: V1JumpRequest, context?: JumpContext) => jumpToSession(host, req, context);
