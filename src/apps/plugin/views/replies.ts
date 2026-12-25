import type { ActiveDelegationLeaseView } from "../../../kernel/delegation.js";
import type { GuidanceStatusPayload } from "../../../kernel/guidance-types.js";
import type { OrcaAgentQuotaSnapshot } from "../../../ports/orca.js";
import type { DiagnosticLogEntry, HostTimingSnapshot } from "../diagnostics.js";
import type { ModelOptionView } from "../hosts/types.js";
import type { PolicyConflictKind, PolicySummaryView } from "./policy.js";
import type { V1PanelSnapshot } from "./snapshot.js";

/** What the panel asks the worker, and what the worker answers. */
export interface V1ActionResult { readonly ok: boolean; readonly conflict?: boolean; readonly conflictKind?: PolicyConflictKind; readonly message?: string; readonly error?: string; readonly policy?: PolicySummaryView; readonly snapshot?: V1PanelSnapshot }
export interface V1DelegationTestScriptResponse {
  readonly ok: boolean;
  readonly script?: string;
  readonly state?: "online" | "resting" | "default";
  readonly reason?: string | null;
  readonly error?: string;
  readonly durationMs?: number;
}
export interface V1DelegationLeaseActionResult extends V1ActionResult {
  readonly lease?: ActiveDelegationLeaseView | null;
}
export interface V1QuotasListResponse {
  readonly ok: boolean; readonly hostId: string; readonly agents: readonly OrcaAgentQuotaSnapshot[];
  readonly installedAgents?: readonly string[];
  readonly fetchedAt?: string; readonly error?: string; readonly cached?: boolean;
}
export interface V1ModelsListResponse { readonly ok: boolean; readonly hostId: string; readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string; readonly cached?: boolean }
export interface V1WorkspaceHostResponse { readonly hostId: string | null; readonly workspaceId: string | null; readonly repoRoot: string | null; readonly worktreePath?: string | null; readonly displayName?: string | null; readonly branch?: string | null; readonly unresolved?: boolean }
export interface V1DiagnosticsListResponse { readonly entries: readonly DiagnosticLogEntry[]; readonly reportText: string }
export interface V1DiagnosticsExportResponse { readonly ok: boolean; readonly path?: string; readonly error?: string }
export interface V1CheckUpdateResponse { readonly ok: boolean; readonly latestVersion?: string | null; readonly currentVersion?: string | null; readonly updateAvailable?: boolean; readonly message: string; readonly snapshot?: V1PanelSnapshot }
export interface V1ConfigShowResponse { readonly ok: boolean; readonly scope: "global" | "repo"; readonly policy: PolicySummaryView; readonly error?: string; readonly cached?: boolean }
export interface V1GuidanceStatusResponse { readonly ok: boolean; readonly hostId: string; readonly status?: GuidanceStatusPayload; readonly error?: string; readonly cached?: boolean }
export interface V1GuidanceActionResponse { readonly ok: boolean; readonly hostId: string; readonly status?: GuidanceStatusPayload; readonly message?: string; readonly warnings?: readonly string[]; readonly error?: string }
export interface V1PingResult { readonly ok: boolean; readonly durationMs: number; readonly cliVersion?: string | null; readonly error?: string; readonly connectionStats?: HostTimingSnapshot }
export interface V1UpdatePluginResult extends V1ActionResult {
  readonly status?: "updated" | "up_to_date" | "approval_required" | "dev_install" | "unsupported" | "error";
  readonly pluginKey?: string;
  readonly command?: string;
  readonly approvalCommand?: string;
}
export interface V1JumpRequest {
  readonly sessionId?: string | null; readonly terminalHandle?: string | null; readonly worktreePath: string;
  readonly workspaceId?: string | null; readonly agent?: string | null; readonly startedAt?: string | null;
  readonly running?: boolean; readonly allowResume?: boolean;
}
export interface V1JumpResult { readonly ok: boolean; readonly mode: "focused" | "resumed" | "workspace_focused" | "workspace_fallback" | "error"; readonly message?: string }
export interface V1OpenFileRequest {
  readonly hostId?: string;
  readonly worktreePath: string;
  readonly file: string;
  readonly line?: number | null;
}
export interface V1OpenFileResponse {
  readonly ok: boolean;
  readonly message?: string;
}
