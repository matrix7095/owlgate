import type {
  Attestation,
  OwlGateConfig,
  Verdict,
} from "../contracts/index.js";

export const PROTOCOL_VERSION = 1;
export const PROTOCOL_RANGE = ">=1 <2";

export type GateKind = Verdict["gate"];
export type VerdictDecision = Verdict["decision"];
export type RiskTier = "L0" | "L1" | "L2";
export type DefenseTier = "server" | "receive" | "detect";
export type PresetName = OwlGateConfig["preset"];

export type RunStatus =
  | "preflight"
  | "dispatching"
  | "running"
  | "retrying_fallback"
  | "settling"
  | "completed"
  | "escalated"
  | "failed"
  | "paused";

export interface WorktreeQuad {
  readonly head_sha: string;
  readonly tree_sha: string;
  readonly status_hash: string;
  readonly stash_hash: string;
}

export interface LedgerEvent {
  readonly seq: number;
  readonly run_id: string;
  readonly at: string;
  readonly phase: RunStatus;
  readonly kind:
    | "run_created"
    | "state_changed"
    | "lease_acquired"
    | "verdict_recorded"
    | "settled"
    | "attestation_issued"
    | "escalated"
    | "failed"
    | "paused"
    | "resumed"
    | "defense_degraded";
  readonly decision: string;
  readonly reason: string;
  readonly evidence_ref: string;
  readonly result: string;
  readonly rollback_plan: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface RunRecord {
  readonly run_id: string;
  readonly repo: string;
  readonly branch: string;
  readonly base_sha: string;
  readonly head_sha: string;
  readonly gate: GateKind;
  readonly round: number;
  readonly status: RunStatus;
  readonly author_session_id: string;
  readonly reviewer_session_id: string | null;
  readonly decision: VerdictDecision | null;
  readonly settle_token: string | null;
  readonly settled_at: string | null;
  readonly updated_at: string;
}

export interface ForgeCapabilities {
  readonly requiredChecks: boolean;
  readonly ciRunner: boolean;
  readonly serverHooks: boolean;
  readonly pullRequests: boolean;
  readonly conditionalMerge: boolean;
  readonly issues: boolean;
  readonly mergeQueue: boolean;
  readonly tagPush: boolean;
  readonly rerunCheck: boolean;
}

export interface Clock {
  nowIso(): string;
  nowMs(): number;
}

export interface Random {
  hex(bytes: number): string;
}

export interface HmacSigner {
  canonicalize(value: unknown): string;
  hmacSha256Hex(key: string, payload: string): string;
  constantTimeEqual(a: string, b: string): boolean;
}

export interface GlobMatcher {
  match(pattern: string, path: string): boolean;
}

export interface Store {
  appendEvent(event: Omit<LedgerEvent, "seq">): LedgerEvent;
  listEvents(runId?: string): readonly LedgerEvent[];
  getRun(runId: string): RunRecord | null;
  rebuildRuns(): readonly RunRecord[];
}

export interface GitPort {
  getQuad(repoRoot: string): Promise<WorktreeQuad>;
  getPatchId(repoRoot: string, baseSha: string, headSha: string): Promise<string>;
}

export interface OrcaPort {
  isAvailable(): Promise<boolean>;
  version(): Promise<string | null>;
}

export interface ForgePort {
  readonly kind: "github" | "gitlab" | "gitea" | "generic-git";
  capabilities(): ForgeCapabilities;
  readPrMergeState(prRef: string): Promise<{
    readonly merged: boolean;
    readonly targetBranch: string;
    readonly headSha: string;
  }>;
}

export interface FsPort {
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

export interface AttestationVerificationInput {
  readonly tagName: string;
  readonly tagTargetSha: string;
  readonly expectedSha: string;
  readonly attestation: Attestation;
  readonly keys: readonly string[];
}
