import type {
  CommitStatusInput,
  CommitStatusRecord,
  CommitStatusResult,
  CommitStatusState,
  ForgeKind,
  ForgePort,
  PullRequestInfo,
  RequireStatusResult,
} from "../../ports/forge.js";
import {
  parseRepoSlugFromUrl,
  resolveOriginUrl,
  resolvePrimaryRepoName,
} from "../git/index.js";
import { detectForge } from "./detect.js";
import {
  defaultFetch,
  resolveForgeToken,
  trimTrailingSlash,
  type FetchLike,
} from "./http.js";

export const OWLGATE_REVIEW_CONTEXT = "owlgate/review";

export interface ForgePortOptions {
  readonly repo?: string;
  readonly apiBaseUrl?: string;
  readonly token?: string | null;
  readonly fetchFn?: FetchLike;
}

function normalizeGitLabState(state: string | undefined): CommitStatusRecord["state"] {
  if (state === "success") return "success";
  if (state === "pending" || state === "running" || state === "created") return "pending";
  if (state === "failed" || state === "canceled") return "failure";
  return "error";
}

function normalizeStandardState(state: string | undefined): CommitStatusRecord["state"] {
  if (state === "success" || state === "pending" || state === "failure" || state === "error") {
    return state;
  }
  return "missing";
}

abstract class BaseHttpForgePort implements ForgePort {
  abstract readonly kind: ForgeKind;
  protected readonly apiBaseUrl: string;
  protected readonly repo: string;
  protected readonly token: string | null;
  protected readonly fetchFn: FetchLike;

  constructor(options: ForgePortOptions, defaultApiBaseUrl: string) {
    this.apiBaseUrl = trimTrailingSlash(options.apiBaseUrl ?? defaultApiBaseUrl);
    this.repo = options.repo ?? "";
    this.token = options.token ?? null;
    this.fetchFn = options.fetchFn ?? defaultFetch();
  }

  protected abstract headers(): Record<string, string>;

  protected async postJsonStatus(
    url: string,
    payload: Record<string, unknown>,
    label: string,
  ): Promise<CommitStatusResult> {
    const res = await this.fetchFn(url, {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, message: `${label} status API HTTP ${res.status}: ${detail.slice(0, 200)}` };
    }
    return { ok: true };
  }

  protected async getJson<T>(url: string): Promise<T | null> {
    const res = await this.fetchFn(url, { method: "GET", headers: this.headers() });
    if (!res.ok) return null;
    return (await res.json()) as T;
  }

  protected postStandardCommitStatus(
    input: CommitStatusInput,
    maxDesc: number,
    label: string,
  ): Promise<CommitStatusResult> {
    return this.postJsonStatus(
      `${this.apiBaseUrl}/repos/${this.repo}/statuses/${input.sha}`,
      {
        state: input.state,
        context: input.context,
        description: input.description.slice(0, maxDesc),
        ...(input.targetUrl ? { target_url: input.targetUrl } : {}),
      },
      label,
    );
  }

  protected async getStandardCommitStatus(
    sha: string,
    context: string,
    url: string,
  ): Promise<CommitStatusRecord | null> {
    const data = await this.getJson<{
      statuses?: Array<{
        context?: string;
        status?: string;
        state?: string;
        description?: string;
        updated_at?: string;
      }>;
    }>(url);
    const match = data?.statuses?.find((s) => s.context === context);
    if (!match) return null;
    return {
      sha,
      context,
      state: normalizeStandardState(match.status ?? match.state),
      description: match.description ?? "",
      ...(match.updated_at ? { updatedAt: match.updated_at } : {}),
    };
  }

  protected async getStandardPullRequest(prRef: string, url: string): Promise<PullRequestInfo | null> {
    const data = await this.getJson<{
      number?: number;
      state?: string;
      merged?: boolean;
      head?: { sha?: string; ref?: string };
      base?: { ref?: string };
    }>(url);
    if (!data) return null;
    return {
      number: String(data.number ?? prRef),
      headSha: data.head?.sha ?? "",
      ...(data.head?.ref ? { headBranch: data.head.ref } : {}),
      baseBranch: data.base?.ref ?? "",
      state: data.merged ? "merged" : data.state === "closed" ? "closed" : "open",
    };
  }

  protected async patchRequiredCheck(
    url: string,
    context: string,
    manualSteps: readonly string[],
    extractExisting: (data: Record<string, unknown>) => readonly string[],
    buildBody: (contexts: readonly string[]) => Record<string, unknown>,
  ): Promise<RequireStatusResult> {
    const cur = await this.getJson<Record<string, unknown>>(url);
    const contexts = Array.from(new Set([...(cur ? extractExisting(cur) : []), context]));
    const patchRes = await this.fetchFn(url, {
      method: "PATCH",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify(buildBody(contexts)),
    });
    return patchRes.ok ? { configured: true, manualSteps: [] } : { configured: false, manualSteps };
  }

  abstract setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult>;
  abstract getCommitStatus(sha: string, context: string): Promise<CommitStatusRecord | null>;
  abstract requireStatus(branch: string, context: string): Promise<RequireStatusResult>;
  abstract getPullRequest(prRef: string): Promise<PullRequestInfo | null>;
}

export class GitHubForgePort extends BaseHttpForgePort {
  readonly kind = "github" as const;
  constructor(options: ForgePortOptions = {}) {
    super(options, "https://api.github.com");
  }
  protected headers(): Record<string, string> {
    return {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
    };
  }
  async setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult> {
    if (!this.repo) return { ok: false, message: "GitHub repo slug missing" };
    if (!this.token) return { ok: false, message: "GitHub token unavailable" };
    return this.postStandardCommitStatus(input, 140, "GitHub");
  }
  async getCommitStatus(sha: string, context: string): Promise<CommitStatusRecord | null> {
    return this.repo
      ? this.getStandardCommitStatus(sha, context, `${this.apiBaseUrl}/repos/${this.repo}/commits/${sha}/status`)
      : null;
  }
  async requireStatus(branch: string, context: string): Promise<RequireStatusResult> {
    const manualSteps = [
      `GitHub -> ${this.repo || "<owner/repo>"} -> Settings -> Branches -> Branch protection rule for "${branch}" -> Require status checks to pass -> add "${context}".`,
    ];
    if (!this.repo || !this.token) return { configured: false, manualSteps };
    return this.patchRequiredCheck(
      `${this.apiBaseUrl}/repos/${this.repo}/branches/${encodeURIComponent(branch)}/protection/required_status_checks`,
      context,
      manualSteps,
      (data) => [
        ...(Array.isArray(data["contexts"]) ? (data["contexts"] as string[]) : []),
        ...(Array.isArray(data["checks"])
          ? (data["checks"] as Array<{ context?: string }>).flatMap((c) => (c.context ? [c.context] : []))
          : []),
      ],
      (contexts) => ({ strict: true, contexts }),
    );
  }
  async getPullRequest(prRef: string): Promise<PullRequestInfo | null> {
    return this.repo
      ? this.getStandardPullRequest(prRef, `${this.apiBaseUrl}/repos/${this.repo}/pulls/${prRef}`)
      : null;
  }
}

export class GitLabForgePort extends BaseHttpForgePort {
  readonly kind = "gitlab" as const;
  private readonly encodedProject: string;
  constructor(options: ForgePortOptions = {}) {
    super(options, "https://gitlab.com/api/v4");
    this.encodedProject = this.repo ? encodeURIComponent(this.repo) : "";
  }
  protected headers(): Record<string, string> {
    return { Accept: "application/json", ...(this.token ? { "PRIVATE-TOKEN": this.token } : {}) };
  }
  async setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult> {
    if (!this.encodedProject) return { ok: false, message: "GitLab project path missing" };
    if (!this.token) return { ok: false, message: "GitLab token unavailable" };
    return this.postJsonStatus(
      `${this.apiBaseUrl}/projects/${this.encodedProject}/statuses/${input.sha}`,
      {
        state: input.state === "failure" ? "failed" : input.state,
        name: input.context,
        description: input.description.slice(0, 255),
        ...(input.targetUrl ? { target_url: input.targetUrl } : {}),
      },
      "GitLab",
    );
  }
  async getCommitStatus(sha: string, context: string): Promise<CommitStatusRecord | null> {
    if (!this.encodedProject) return null;
    const rows = await this.getJson<
      Array<{ name?: string; status?: string; description?: string; finished_at?: string; created_at?: string }>
    >(
      `${this.apiBaseUrl}/projects/${this.encodedProject}/repository/commits/${sha}/statuses?` +
        `name=${encodeURIComponent(context)}`,
    );
    const match = Array.isArray(rows) ? (rows.find((r) => r.name === context) ?? rows[0]) : undefined;
    if (!match) return null;
    const updatedAt = match.finished_at ?? match.created_at;
    return {
      sha,
      context,
      state: normalizeGitLabState(match.status),
      description: match.description ?? "",
      ...(updatedAt ? { updatedAt } : {}),
    };
  }
  async requireStatus(branch: string, context: string): Promise<RequireStatusResult> {
    return {
      configured: false,
      manualSteps: [
        `GitLab -> ${this.repo || "<group/project>"} -> Settings -> Merge requests -> enable "Pipelines must succeed" and protect branch "${branch}" requiring "${context}".`,
      ],
    };
  }
  async getPullRequest(prRef: string): Promise<PullRequestInfo | null> {
    if (!this.encodedProject) return null;
    const data = await this.getJson<{
      iid?: number;
      sha?: string;
      source_branch?: string;
      target_branch?: string;
      state?: string;
    }>(`${this.apiBaseUrl}/projects/${this.encodedProject}/merge_requests/${prRef}`);
    if (!data) return null;
    return {
      number: String(data.iid ?? prRef),
      headSha: data.sha ?? "",
      ...(data.source_branch ? { headBranch: data.source_branch } : {}),
      baseBranch: data.target_branch ?? "",
      state: data.state === "merged" ? "merged" : data.state === "closed" ? "closed" : "open",
    };
  }
}

export class GiteaForgePort extends BaseHttpForgePort {
  readonly kind = "gitea" as const;
  constructor(options: ForgePortOptions = {}) {
    super(options, "");
  }
  protected headers(): Record<string, string> {
    return { Accept: "application/json", ...(this.token ? { Authorization: `token ${this.token}` } : {}) };
  }
  async setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult> {
    if (!this.apiBaseUrl || !this.repo) return { ok: false, message: "Gitea API base or repo missing" };
    if (!this.token) return { ok: false, message: "Gitea token unavailable" };
    return this.postStandardCommitStatus(input, 255, "Gitea");
  }
  async getCommitStatus(sha: string, context: string): Promise<CommitStatusRecord | null> {
    return this.apiBaseUrl && this.repo
      ? this.getStandardCommitStatus(sha, context, `${this.apiBaseUrl}/repos/${this.repo}/commits/${sha}/status`)
      : null;
  }
  async requireStatus(branch: string, context: string): Promise<RequireStatusResult> {
    const manualSteps = [
      `Gitea -> ${this.repo || "<owner/repo>"} -> Settings -> Branches -> Branch protection "${branch}" -> Enable Status Check -> add "${context}".`,
    ];
    if (!this.apiBaseUrl || !this.repo || !this.token) return { configured: false, manualSteps };
    return this.patchRequiredCheck(
      `${this.apiBaseUrl}/repos/${this.repo}/branch_protections/${encodeURIComponent(branch)}`,
      context,
      manualSteps,
      (data) => (Array.isArray(data["status_check_contexts"]) ? (data["status_check_contexts"] as string[]) : []),
      (contexts) => ({ enable_status_check: true, status_check_contexts: contexts }),
    );
  }
  async getPullRequest(prRef: string): Promise<PullRequestInfo | null> {
    return this.apiBaseUrl && this.repo
      ? this.getStandardPullRequest(prRef, `${this.apiBaseUrl}/repos/${this.repo}/pulls/${prRef}`)
      : null;
  }
}

export class GenericGitForgePort implements ForgePort {
  readonly kind = "generic-git" as const;
  async setCommitStatus(_input: CommitStatusInput): Promise<CommitStatusResult> {
    return { ok: false, message: "generic-git 远端不支持提交状态检查，仅提供本地 pre-push 软拦截。" };
  }
  async getCommitStatus(_sha: string, _context: string): Promise<CommitStatusRecord | null> {
    return null;
  }
  async requireStatus(_branch: string, _context: string): Promise<RequireStatusResult> {
    return { configured: false, manualSteps: ["纯 git 远端不支持必需状态检查，只能软拦截（依赖本地 pre-push）。"] };
  }
  async getPullRequest(_prRef: string): Promise<PullRequestInfo | null> {
    return null;
  }
}

function createForgePort(input: {
  readonly kind: ForgeKind;
  readonly repo?: string;
  readonly apiBaseUrl?: string | null;
  readonly token?: string | null;
  readonly fetchFn?: FetchLike;
}): ForgePort {
  const opts: ForgePortOptions = {
    ...(input.repo ? { repo: input.repo } : {}),
    ...(input.apiBaseUrl ? { apiBaseUrl: input.apiBaseUrl } : {}),
    token: input.token ?? null,
    ...(input.fetchFn ? { fetchFn: input.fetchFn } : {}),
  };
  if (input.kind === "github") return new GitHubForgePort(opts);
  if (input.kind === "gitlab") return new GitLabForgePort(opts);
  if (input.kind === "gitea") return new GiteaForgePort(opts);
  return new GenericGitForgePort();
}

export async function resolveRepoForgePort(
  repoRoot: string,
  fetchFn?: FetchLike,
): Promise<{ readonly forge: ForgePort; readonly remoteUrl: string | null; readonly hasToken: boolean }> {
  const remoteUrl = resolveOriginUrl(repoRoot);
  const detected = await detectForge({
    remoteUrl,
    ...(fetchFn ? { fetchFn } : {}),
  });
  const token = detected.type === "generic-git" ? null : resolveForgeToken(remoteUrl);
  const repo = parseRepoSlugFromUrl(remoteUrl, resolvePrimaryRepoName(repoRoot));
  const forge = createForgePort({
    kind: detected.type,
    repo,
    apiBaseUrl: detected.apiBaseUrl,
    token,
    ...(fetchFn ? { fetchFn } : {}),
  });
  return { forge, remoteUrl, hasToken: Boolean(token) };
}

export function formatReviewStatusDescription(
  summary: string,
  caseId: string,
  crossFamily?: boolean | null,
): string {
  const familySuffix = crossFamily === false ? " [同家族]" : "";
  const full = `${summary}${familySuffix} (${caseId})`;
  return full.length <= 140 ? full : `${full.slice(0, 137)}...`;
}

export type ReviewStatusState = CommitStatusState;
