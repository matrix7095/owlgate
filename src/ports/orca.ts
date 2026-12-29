export type OrcaEffort = "low" | "medium" | "high" | "xhigh";

export interface OrcaAgentInfo {
  readonly id: string;
  readonly name: string;
}

export interface OrcaQuotaWindow {
  readonly remainingPct: number;
  readonly usedPercent: number;
  readonly windowMinutes?: number | null;
  readonly resetsAt?: number | null;
}

export interface OrcaQuotaPool {
  readonly poolId: string;
  readonly label?: string;
  readonly session?: OrcaQuotaWindow | null;
  readonly weekly?: OrcaQuotaWindow | null;
  readonly monthly?: OrcaQuotaWindow | null;
}

export interface OrcaAgentQuotaSnapshot {
  readonly agent: string;
  readonly status: "ok" | "unavailable" | "error";
  /** Optional opaque passthrough of Orca's `usageMetadata.failureKind` (e.g. `stale-token`), omitted on older CLIs. */
  readonly failureKind?: string | null;
  readonly session?: OrcaQuotaWindow | null;
  readonly weekly?: OrcaQuotaWindow | null;
  readonly fableWeekly?: OrcaQuotaWindow | null;
  readonly monthly?: OrcaQuotaWindow | null;
  readonly pools?: readonly OrcaQuotaPool[];
  readonly updatedAt?: number | null;
}

export interface OrcaModelInfo {
  readonly agent: string;
  readonly model: string;
  readonly family: string;
  readonly efforts?: readonly OrcaEffort[];
}

export interface OrcaModelListOutcome {
  readonly ok: boolean;
  readonly models: readonly OrcaModelInfo[];
  readonly errorMessage?: string;
}

export interface OrcaWorktreeAgent {
  readonly agent: string;
  readonly model?: string | null;
  readonly state?: string;
  readonly paneKey?: string;
  readonly title?: string;
  readonly orcaSessionId?: string;
  readonly sessionId?: string;
}

export interface OrcaWorkerStartRequest {
  readonly specPath: string;
  readonly agent: string;
  /** Continue this settled assignment. The terminal and model fields identify the expected reviewer. */
  readonly followUpOf?: { readonly dispatchId: string; readonly taskId: string };
  readonly model?: string;
  readonly effort?: OrcaEffort;
  readonly worktree?: string;
  readonly terminal?: string;
  readonly taskTitle?: string;
  readonly runId?: string;
  readonly taskId?: string;
  readonly retryOf?: string;
  readonly retryRequestId?: string;
  readonly keepOpen?: boolean;
  readonly fromTerminal?: string;
  readonly environment?: string;
  readonly cwd?: string;
  readonly timeoutMs?: number;
}

export type OrcaReceiptStatus = "ready" | "starting" | "failed" | "unknown";

export interface OrcaWorkerStartResult {
  readonly status: OrcaReceiptStatus;
  readonly recoverableStartUnknown: boolean;
  readonly runId?: string;
  readonly taskId?: string;
  readonly dispatchId?: string;
  readonly terminal?: string;
  readonly workspace?: string;
  readonly state?: string;
  readonly blockedReason?: string;
  readonly keptOpen?: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly notes: readonly string[];
}

export interface OrcaWorkerReadRequest {
  readonly dispatchId: string;
  readonly source?: "auto" | "transcript" | "terminal";
  readonly cursor?: string | number;
  readonly limit?: number;
  readonly environment?: string;
}

export interface OrcaWorkerReadResult {
  readonly ok: boolean;
  readonly dispatchId: string;
  readonly workerState?: string;
  readonly dispatchState?: string;
  readonly activity?: string;
  readonly outcome?: "succeeded" | "failed" | (string & {}) | null;
  readonly liveness?: string;
  readonly terminalState?: string;
  readonly attention: readonly string[];
  readonly sourceIdentity?: string | null;
  readonly autoReleaseAt?: string | null;
  readonly errorMessage?: string;
}

export interface OrcaSendMessageRequest {
  readonly to: string;
  readonly type: "handoff" | "worker_done" | "escalation" | "message";
  readonly body: string;
  readonly subject?: string;
  readonly fromTerminal?: string;
  readonly taskId?: string;
  readonly dispatchId?: string;
  readonly outcome?: "succeeded" | "failed";
}

export interface OrcaSendMessageResult {
  readonly ok: boolean;
  readonly messageId?: string;
  readonly errorMessage?: string;
}

export interface OrcaInboxMessage {
  readonly id: string;
  readonly type: string;
  readonly fromHandle?: string;
  readonly subject?: string;
  readonly body: string;
  readonly options?: readonly string[];
  readonly taskId?: string;
  readonly dispatchId?: string;
  readonly deliveredAt?: string | null;
}

export interface OrcaTerminalInfo {
  readonly handle: string;
  readonly tabId?: string;
  readonly leafId?: string;
  readonly paneKey?: string;
  readonly worktreeId?: string;
  readonly worktreePath?: string;
  readonly status?: string;
}

export interface OrcaCloseTerminalResult {
  readonly ok: boolean;
  readonly handle: string;
  readonly errorMessage?: string;
}

export interface OrcaWorktreeDisplayInfo {
  readonly id: string;
  readonly path: string;
  readonly displayName: string;
  readonly displayNameMode: "auto" | "fixed";
  readonly isUnread?: boolean;
}

export interface OrcaWorktreeDisplayUpdateRequest {
  readonly worktree: string;
  readonly displayName?: string;
  readonly unread?: boolean;
  readonly cwd?: string;
}

export interface OrcaCheckMessagesRequest {
  readonly runId: string;
  readonly terminal?: string;
  readonly peek?: boolean;
  /** Ends when a worker is done, with only such mail. With `anyType` it ends for any mail and returns the whole unread batch. */
  readonly waitForDone?: { readonly timeoutMs: number; readonly signal: AbortSignal; readonly anyType?: true };
  readonly environment?: string;
}

export interface OrcaCheckMessagesResult {
  readonly ok: boolean;
  readonly deliveryId?: string;
  readonly messages: readonly OrcaInboxMessage[];
  readonly errorMessage?: string;
}

export interface OrcaWorkerReleaseRequest {
  readonly dispatchId: string;
  readonly environment?: string;
}

export interface OrcaWorkerReleaseResult {
  readonly ok: boolean;
  readonly dispatchId: string;
  readonly state?: string;
  readonly processAction?: string;
  readonly errorMessage?: string;
}

export interface OrcaWorkerStopRequest {
  readonly dispatchId: string;
  readonly environment?: string;
}

export interface OrcaWorkerStopResult {
  readonly ok: boolean;
  readonly dispatchId: string;
  readonly state?: string;
  readonly alreadySettled?: boolean;
  readonly processAction?: string;
  readonly errorMessage?: string;
}

export interface OrcaPort {
  version(): Promise<string | null>;
  listInstalledAgents(environment?: string): Promise<readonly OrcaAgentInfo[]>;
  listModels(agent: string, environment?: string): Promise<readonly OrcaModelInfo[]>;
  listModelsDetailed?(agent: string, environment?: string): Promise<OrcaModelListOutcome>;
  listAgents(worktree?: string): Promise<readonly OrcaWorktreeAgent[]>;
  listRateLimits?(): Promise<readonly OrcaAgentQuotaSnapshot[]>;
  workerStart(req: OrcaWorkerStartRequest): Promise<OrcaWorkerStartResult>;
  workerSucceeded?(dispatchId: string): Promise<boolean>;
  workerRead(req: OrcaWorkerReadRequest): Promise<OrcaWorkerReadResult>;
  sendMessage(req: OrcaSendMessageRequest): Promise<OrcaSendMessageResult>;
  readInbox(terminal: string): Promise<readonly OrcaInboxMessage[]>;
  showTerminal(terminal: string): Promise<OrcaTerminalInfo | null>;
  closeTerminal(
    terminal: string,
    options?: { readonly tab?: boolean },
  ): Promise<OrcaCloseTerminalResult>;
  checkMessages?(req: OrcaCheckMessagesRequest): Promise<OrcaCheckMessagesResult>;
  workerKeepOpen?(dispatchId: string): Promise<boolean>;
  workerRelease?(req: OrcaWorkerReleaseRequest): Promise<OrcaWorkerReleaseResult>;
  workerStop?(req: OrcaWorkerStopRequest): Promise<OrcaWorkerStopResult>;
  renameTerminal?(terminal: string, title: string): Promise<boolean>;
  getWorktreeInfo?(worktree: string, cwd?: string): Promise<OrcaWorktreeDisplayInfo | null>;
  setWorktreeDisplay?(req: OrcaWorktreeDisplayUpdateRequest): Promise<boolean>;
}
