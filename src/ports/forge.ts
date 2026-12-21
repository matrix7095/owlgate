export type ForgeKind = "github" | "gitlab" | "gitea" | "generic-git";

export type CommitStatusState = "pending" | "success" | "failure" | "error";

export interface CommitStatusInput {
  readonly sha: string;
  readonly context: string;
  readonly state: CommitStatusState;
  readonly description: string;
  readonly targetUrl?: string;
}

export interface CommitStatusResult {
  readonly ok: boolean;
  readonly message?: string;
}

export interface RequireStatusResult {
  readonly configured: boolean;
  readonly manualSteps: readonly string[];
}

export interface PullRequestInfo {
  readonly number: string;
  readonly headSha: string;
  readonly headBranch?: string;
  readonly baseBranch: string;
  readonly baseSha?: string;
  readonly state: "open" | "merged" | "closed";
}

export interface RequiredStatusInspection {
  readonly branch: string | null;
  readonly state: "required" | "not_required" | "unknown" | "unsupported";
  readonly source: "pinned" | "any" | "unknown";
  readonly appIds: readonly number[];
  readonly complete: boolean;
}

export interface ForgePort {
  inspectRequiredStatus?(context: string): Promise<RequiredStatusInspection>;
  readonly kind: ForgeKind;
  setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult>;
  requireStatus(branch: string, context: string): Promise<RequireStatusResult>;
  getPullRequest(prRef: string): Promise<PullRequestInfo | null>;
}
