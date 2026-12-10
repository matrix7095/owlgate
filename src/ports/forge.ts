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

export interface CommitStatusRecord {
  readonly sha: string;
  readonly context: string;
  readonly state: CommitStatusState | "error" | "missing";
  readonly description: string;
  readonly updatedAt?: string;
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
  readonly state: "open" | "merged" | "closed";
}

export interface ForgePort {
  readonly kind: ForgeKind;
  setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult>;
  getCommitStatus(sha: string, context: string): Promise<CommitStatusRecord | null>;
  requireStatus(branch: string, context: string): Promise<RequireStatusResult>;
  getPullRequest(prRef: string): Promise<PullRequestInfo | null>;
}
