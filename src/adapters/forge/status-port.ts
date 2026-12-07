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

export class GitHubForgePort implements ForgePort {
  readonly kind = "github" as const;
  private readonly apiBaseUrl: string;
  private readonly repo: string;
  private readonly token: string | null;
  private readonly fetchFn: FetchLike;

  constructor(options: ForgePortOptions = {}) {
    this.apiBaseUrl = trimTrailingSlash(options.apiBaseUrl ?? "https://api.github.com");
    this.repo = options.repo ?? "";
    this.token = options.token ?? null;
    this.fetchFn = options.fetchFn ?? defaultFetch();
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
    };
  }

  async setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult> {
    if (!this.repo) return { ok: false, message: "GitHub repo slug missing" };
    if (!this.token) return { ok: false, message: "GitHub token unavailable" };
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/statuses/${input.sha}`,
      {
        method: "POST",
        headers: { ...this.headers(), "Content-Type": "application/json" },
        body: JSON.stringify({
          state: input.state,
          context: input.context,
          description: input.description.slice(0, 140),
          ...(input.targetUrl ? { target_url: input.targetUrl } : {}),
        }),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, message: `GitHub status API HTTP ${res.status}: ${detail.slice(0, 200)}` };
    }
    return { ok: true };
  }

  async getCommitStatus(sha: string, context: string): Promise<CommitStatusRecord | null> {
    if (!this.repo) return null;
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/commits/${sha}/status`,
      { method: "GET", headers: this.headers() },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      statuses?: Array<{
        context?: string;
        state?: string;
        description?: string;
        updated_at?: string;
      }>;
    };
    const match = data.statuses?.find((s) => s.context === context);
    if (!match) return null;
    return {
      sha,
      context,
      state: normalizeStandardState(match.state),
      description: match.description ?? "",
      ...(match.updated_at ? { updatedAt: match.updated_at } : {}),
    };
  }

  async requireStatus(branch: string, context: string): Promise<RequireStatusResult> {
    const manualSteps = [
      `GitHub -> ${this.repo || "<owner/repo>"} -> Settings -> Branches -> Branch protection rule for "${branch}" -> Require status checks to pass -> add "${context}".`,
    ];
    if (!this.repo || !this.token) {
      return { configured: false, manualSteps };
    }
    const baseHeaders = this.headers();
    const curRes = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/branches/${encodeURIComponent(branch)}/protection/required_status_checks`,
      { method: "GET", headers: baseHeaders },
    );
    const existing: string[] = [];
    if (curRes.ok) {
      const data = (await curRes.json()) as {
        contexts?: string[];
        checks?: Array<{ context?: string }>;
      };
      if (Array.isArray(data.contexts)) existing.push(...data.contexts);
      if (Array.isArray(data.checks)) {
        for (const c of data.checks) {
          if (c.context) existing.push(c.context);
        }
      }
    }
    const contexts = Array.from(new Set([...existing, context]));
    const patchRes = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/branches/${encodeURIComponent(branch)}/protection/required_status_checks`,
      {
        method: "PATCH",
        headers: { ...baseHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ strict: true, contexts }),
      },
    );
    if (patchRes.ok) {
      return { configured: true, manualSteps: [] };
    }
    return { configured: false, manualSteps };
  }

  async getPullRequest(prRef: string): Promise<PullRequestInfo | null> {
    if (!this.repo) return null;
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/pulls/${prRef}`,
      { method: "GET", headers: this.headers() },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      number?: number;
      state?: string;
      merged?: boolean;
      head?: { sha?: string; ref?: string };
      base?: { ref?: string };
    };
    return {
      number: String(data.number ?? prRef),
      headSha: data.head?.sha ?? "",
      ...(data.head?.ref ? { headBranch: data.head.ref } : {}),
      baseBranch: data.base?.ref ?? "",
      state: data.merged ? "merged" : data.state === "closed" ? "closed" : "open",
    };
  }
}

export class GitLabForgePort implements ForgePort {
  readonly kind = "gitlab" as const;
  private readonly apiBaseUrl: string;
  private readonly encodedProject: string;
  private readonly projectPath: string;
  private readonly token: string | null;
  private readonly fetchFn: FetchLike;

  constructor(options: ForgePortOptions = {}) {
    this.apiBaseUrl = trimTrailingSlash(options.apiBaseUrl ?? "https://gitlab.com/api/v4");
    this.projectPath = options.repo ?? "";
    this.encodedProject = this.projectPath ? encodeURIComponent(this.projectPath) : "";
    this.token = options.token ?? null;
    this.fetchFn = options.fetchFn ?? defaultFetch();
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/json",
      ...(this.token ? { "PRIVATE-TOKEN": this.token } : {}),
    };
  }

  async setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult> {
    if (!this.encodedProject) return { ok: false, message: "GitLab project path missing" };
    if (!this.token) return { ok: false, message: "GitLab token unavailable" };
    const glState = input.state === "failure" ? "failed" : input.state;
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/projects/${this.encodedProject}/statuses/${input.sha}`,
      {
        method: "POST",
        headers: { ...this.headers(), "Content-Type": "application/json" },
        body: JSON.stringify({
          state: glState,
          name: input.context,
          description: input.description.slice(0, 255),
          ...(input.targetUrl ? { target_url: input.targetUrl } : {}),
        }),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, message: `GitLab status API HTTP ${res.status}: ${detail.slice(0, 200)}` };
    }
    return { ok: true };
  }

  async getCommitStatus(sha: string, context: string): Promise<CommitStatusRecord | null> {
    if (!this.encodedProject) return null;
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/projects/${this.encodedProject}/repository/commits/${sha}/statuses?name=${encodeURIComponent(context)}`,
      { method: "GET", headers: this.headers() },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{
      name?: string;
      status?: string;
      description?: string;
      finished_at?: string;
      created_at?: string;
    }>;
    const match = Array.isArray(rows) ? rows.find((r) => r.name === context) ?? rows[0] : undefined;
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
        `GitLab -> ${this.projectPath || "<group/project>"} -> Settings -> Merge requests -> enable "Pipelines must succeed" and protect branch "${branch}" requiring "${context}".`,
      ],
    };
  }

  async getPullRequest(prRef: string): Promise<PullRequestInfo | null> {
    if (!this.encodedProject) return null;
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/projects/${this.encodedProject}/merge_requests/${prRef}`,
      { method: "GET", headers: this.headers() },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      iid?: number;
      sha?: string;
      source_branch?: string;
      target_branch?: string;
      state?: string;
    };
    return {
      number: String(data.iid ?? prRef),
      headSha: data.sha ?? "",
      ...(data.source_branch ? { headBranch: data.source_branch } : {}),
      baseBranch: data.target_branch ?? "",
      state: data.state === "merged" ? "merged" : data.state === "closed" ? "closed" : "open",
    };
  }
}

export class GiteaForgePort implements ForgePort {
  readonly kind = "gitea" as const;
  private readonly apiBaseUrl: string;
  private readonly repo: string;
  private readonly token: string | null;
  private readonly fetchFn: FetchLike;

  constructor(options: ForgePortOptions = {}) {
    this.apiBaseUrl = trimTrailingSlash(options.apiBaseUrl ?? "");
    this.repo = options.repo ?? "";
    this.token = options.token ?? null;
    this.fetchFn = options.fetchFn ?? defaultFetch();
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/json",
      ...(this.token ? { Authorization: `token ${this.token}` } : {}),
    };
  }

  async setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult> {
    if (!this.apiBaseUrl || !this.repo) return { ok: false, message: "Gitea API base or repo missing" };
    if (!this.token) return { ok: false, message: "Gitea token unavailable" };
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/statuses/${input.sha}`,
      {
        method: "POST",
        headers: { ...this.headers(), "Content-Type": "application/json" },
        body: JSON.stringify({
          state: input.state,
          context: input.context,
          description: input.description.slice(0, 255),
          ...(input.targetUrl ? { target_url: input.targetUrl } : {}),
        }),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, message: `Gitea status API HTTP ${res.status}: ${detail.slice(0, 200)}` };
    }
    return { ok: true };
  }

  async getCommitStatus(sha: string, context: string): Promise<CommitStatusRecord | null> {
    if (!this.apiBaseUrl || !this.repo) return null;
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/commits/${sha}/status`,
      { method: "GET", headers: this.headers() },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      statuses?: Array<{
        context?: string;
        status?: string;
        state?: string;
        description?: string;
        updated_at?: string;
      }>;
    };
    const match = data.statuses?.find((s) => s.context === context);
    if (!match) return null;
    return {
      sha,
      context,
      state: normalizeStandardState(match.status ?? match.state),
      description: match.description ?? "",
      ...(match.updated_at ? { updatedAt: match.updated_at } : {}),
    };
  }

  async requireStatus(branch: string, context: string): Promise<RequireStatusResult> {
    const manualSteps = [
      `Gitea -> ${this.repo || "<owner/repo>"} -> Settings -> Branches -> Branch protection "${branch}" -> Enable Status Check -> add "${context}".`,
    ];
    if (!this.apiBaseUrl || !this.repo || !this.token) {
      return { configured: false, manualSteps };
    }
    const headers = this.headers();
    const curRes = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/branch_protections/${encodeURIComponent(branch)}`,
      { method: "GET", headers },
    );
    const existing: string[] = [];
    if (curRes.ok) {
      const data = (await curRes.json()) as { status_check_contexts?: string[] };
      if (Array.isArray(data.status_check_contexts)) existing.push(...data.status_check_contexts);
    }
    const contexts = Array.from(new Set([...existing, context]));
    const patchRes = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/branch_protections/${encodeURIComponent(branch)}`,
      {
        method: "PATCH",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ enable_status_check: true, status_check_contexts: contexts }),
      },
    );
    if (patchRes.ok) return { configured: true, manualSteps: [] };
    return { configured: false, manualSteps };
  }

  async getPullRequest(prRef: string): Promise<PullRequestInfo | null> {
    if (!this.apiBaseUrl || !this.repo) return null;
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/pulls/${prRef}`,
      { method: "GET", headers: this.headers() },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      number?: number;
      state?: string;
      merged?: boolean;
      head?: { sha?: string; ref?: string };
      base?: { ref?: string };
    };
    return {
      number: String(data.number ?? prRef),
      headSha: data.head?.sha ?? "",
      ...(data.head?.ref ? { headBranch: data.head.ref } : {}),
      baseBranch: data.base?.ref ?? "",
      state: data.merged ? "merged" : data.state === "closed" ? "closed" : "open",
    };
  }
}

export class GenericGitForgePort implements ForgePort {
  readonly kind = "generic-git" as const;

  async setCommitStatus(_input: CommitStatusInput): Promise<CommitStatusResult> {
    return {
      ok: false,
      message: "generic-git 远端不支持提交状态检查，仅提供本地 pre-push 软拦截。",
    };
  }

  async getCommitStatus(_sha: string, _context: string): Promise<CommitStatusRecord | null> {
    return null;
  }

  async requireStatus(_branch: string, _context: string): Promise<RequireStatusResult> {
    return {
      configured: false,
      manualSteps: ["纯 git 远端不支持必需状态检查，只能软拦截（依赖本地 pre-push）。"],
    };
  }

  async getPullRequest(_prRef: string): Promise<PullRequestInfo | null> {
    return null;
  }
}

export function createForgePort(input: {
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
