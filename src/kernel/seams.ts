import type {
  ModelSelection,
  OwlGateConfig,
  Verdict,
} from "../contracts/index.js";
import type { ForgeCapabilities, GateKind } from "./ports.js";

export interface SeamApiRange {
  readonly min: number;
  readonly max: number;
}

export const SUPPORTED_SEAM_VERSIONS: Readonly<Record<SeamKind, SeamApiRange>> = {
  GateHandler: { min: 1, max: 1 },
  ModelProvider: { min: 1, max: 1 },
  ForgeAdapter: { min: 1, max: 1 },
};

export type SeamKind = "GateHandler" | "ModelProvider" | "ForgeAdapter";

export function assertSupportedApiVersion(
  seam: SeamKind,
  name: string,
  apiVersion: number,
): void {
  const range = SUPPORTED_SEAM_VERSIONS[seam];
  if (!Number.isInteger(apiVersion) || apiVersion < range.min || apiVersion > range.max) {
    throw new Error(
      `Unsupported ${seam} apiVersion=${String(apiVersion)} for "${name}"; kernel supports [${range.min}, ${range.max}].`,
    );
  }
}

export interface GateRequestContext {
  readonly runId: string;
  readonly gate: GateKind;
  readonly headSha: string;
  readonly baseSha: string;
  readonly nonce: string;
}

export interface GateHandler {
  readonly apiVersion: number;
  readonly kind: GateKind;
  readonly allowedDecisions: readonly Verdict["decision"][];
  readonly blocksPush: boolean;
  buildPromptContext(ctx: GateRequestContext): Readonly<Record<string, unknown>>;
  isDecisionAllowed(decision: Verdict["decision"]): boolean;
}

export interface ModelCatalogEntry {
  readonly agent: string;
  readonly model: string;
  readonly family: string;
  readonly efforts?: readonly ("low" | "medium" | "high" | "xhigh")[];
}

export interface ModelSelectionRequest {
  readonly role: ModelSelection["role"];
  readonly budget: OwlGateConfig["models"]["budget"];
  readonly authorFamily: string | null;
  readonly catalog: readonly ModelCatalogEntry[];
}

export interface ModelProvider {
  readonly apiVersion: number;
  readonly name: string;
  listCatalog(): Promise<readonly ModelCatalogEntry[]>;
  selectModel(req: ModelSelectionRequest): Promise<ModelSelection>;
}

export interface PrStatusSnapshot {
  readonly id: string;
  readonly headSha: string;
  readonly headBranch?: string;
  readonly baseBranch: string;
  readonly merged: boolean;
  readonly state: "open" | "merged" | "closed";
}

export interface ForgeAdapter {
  readonly apiVersion: number;
  readonly kind: "github" | "gitlab" | "gitea" | "generic-git";
  capabilities(): ForgeCapabilities;
  getPullRequest(prRef: string): Promise<PrStatusSnapshot | null>;
  mergePullRequest(input: {
    readonly prRef: string;
    readonly expectedHeadSha: string;
    readonly strategy: "squash" | "merge";
  }): Promise<{ readonly submitted: boolean; readonly queued: boolean }>;
  createFollowUpIssue(input: {
    readonly title: string;
    readonly body: string;
    readonly dedupeKey: string;
  }): Promise<{ readonly created: boolean; readonly url: string | null }>;
  rerunCheck(input: {
    readonly prRef: string;
    readonly headSha: string;
  }): Promise<{ readonly triggered: boolean }>;
}
