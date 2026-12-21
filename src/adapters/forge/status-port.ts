import { isPlainObject } from "../../kernel/utils.js";
import type { CommitStatusInput, CommitStatusResult, ForgeKind, ForgePort, PullRequestInfo, RequireStatusResult } from "../../ports/forge.js";
import { parseRepoSlugFromUrl, resolveOriginUrl, resolvePrimaryRepoName } from "../git/index.js";
import { inspectGitHubProtection } from "./github-protection.js";
import { detectForge, fileForgeDetectionCache } from "./detect.js";
import { cancelUnreadBody, DEFAULT_FORGE_TIMEOUT_MS, defaultFetch, fetchSameOrigin, resolveForgeToken, trimTrailingSlash, type FetchLike } from "./http.js";

export const OWLGATE_REVIEW_CONTEXT = "owlgate/review";
const STATUS_MAX_ATTEMPTS = 3;
const DEFAULT_STATUS_RETRY_DELAY_MS = 250;
const STATUS_RETRY_BUDGET_MS = 15_000;
const MIN_RETRY_ATTEMPT_BUDGET_MS = 500;
const PRE_SEND_CONNECT_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function isPreSendConnectError(err: unknown, depth = 0): boolean {
  if (!err || typeof err !== "object" || depth > 4) return false;
  const e = err as { code?: unknown; cause?: unknown; errors?: unknown };
  if (typeof e.code === "string" && PRE_SEND_CONNECT_ERROR_CODES.has(e.code)) return true;
  if (Array.isArray(e.errors) && e.errors.length > 0 && e.errors.every((sub) => isPreSendConnectError(sub, depth + 1))) {
    return true;
  }
  return e.cause !== undefined && isPreSendConnectError(e.cause, depth + 1);
}

function formatFetchError(err: unknown): string {
  const base = err instanceof Error ? err.message : String(err);
  const e = err && typeof err === "object" ? (err as { code?: unknown; cause?: unknown }) : null;
  const cause = e?.cause && typeof e.cause === "object" ? (e.cause as { code?: unknown }) : null;
  const code = typeof e?.code === "string" ? e.code : typeof cause?.code === "string" ? cause.code : null;
  return code && !base.includes(code) ? `${base} (${code})` : base;
}

function parseRetryAfterMs(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const ts = /^[A-Za-z]/.test(trimmed) ? Date.parse(trimmed) : Number.NaN;
  return Number.isFinite(ts) ? Math.max(0, ts - Date.now()) : null;
}

const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : []);

// GitHub app_id -1 means "any source may report this check".
const GITHUB_ANY_APP = -1;

/**
 * Builds the PATCH body that adds `context` to a branch's required checks while keeping the owner's
 * settings: the current `strict` value and the app each existing check is pinned to.
 * Sends `checks` (not the legacy `contexts`, which would drop every pin).
 */
export function githubRequiredChecksBody(current: Record<string, unknown>, context: string): {
  strict: boolean; checks: Array<{ context: string; app_id: number }>;
} {
  const checks = new Map<string, number>();
  if (Array.isArray(current["checks"])) {
    for (const c of current["checks"]) {
      if (!isPlainObject(c) || typeof c["context"] !== "string" || !c["context"] || checks.has(c["context"])) continue;
      const id = c["app_id"];
      checks.set(c["context"], typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : GITHUB_ANY_APP);
    }
  }
  for (const name of [...stringList(current["contexts"]), context]) if (!checks.has(name)) checks.set(name, GITHUB_ANY_APP);
  return {
    strict: typeof current["strict"] === "boolean" ? current["strict"] : true,
    checks: [...checks].map(([name, appId]) => ({ context: name, app_id: appId })),
  };
}

const sleepMs = (ms: number): Promise<void> => (ms <= 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)));

export interface ForgePortOptions { readonly repo?: string; readonly apiBaseUrl?: string; readonly token?: string | null; readonly fetchFn?: FetchLike; readonly retryDelayMs?: number; }

abstract class BaseHttpForgePort implements ForgePort {
  abstract readonly kind: ForgeKind;
  protected readonly apiBaseUrl: string;
  protected readonly repo: string;
  protected readonly token: string | null;
  protected readonly fetchFn: FetchLike;
  protected readonly retryDelayMs: number;

  constructor(options: ForgePortOptions, defaultApiBaseUrl: string) {
    this.apiBaseUrl = trimTrailingSlash(options.apiBaseUrl ?? defaultApiBaseUrl);
    this.repo = options.repo ?? "";
    this.token = options.token ?? null;
    this.fetchFn = options.fetchFn ?? defaultFetch();
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? DEFAULT_STATUS_RETRY_DELAY_MS);
  }

  protected abstract headers(): Record<string, string>;

  // Commit-status POST creates a new status record (non-idempotent per RFC 9110 §9.2.2).
  // Use redirect: "error" so a 307 redirect cannot trigger a second-hop ECONNREFUSED replay or leak credentials.
  // Only retry proven pre-send connect failures or HTTP 429 with an explicit Retry-After within budget;
  // never shorten Retry-After or replay lost-reply / unknown-timeout / 5xx responses (and never retry PATCH).
  protected async postJsonStatus(url: string, payload: Record<string, unknown>, label: string): Promise<CommitStatusResult> {
    const deadline = Date.now() + STATUS_RETRY_BUDGET_MS;
    const body = JSON.stringify(payload);
    const headers = { ...this.headers(), "Content-Type": "application/json" };
    let lastFailure: CommitStatusResult | null = null;
    for (let attempt = 0; attempt < STATUS_MAX_ATTEMPTS; attempt += 1) {
      const remaining = deadline - Date.now();
      if (attempt > 0 && remaining < MIN_RETRY_ATTEMPT_BUDGET_MS) {
        return lastFailure ?? { ok: false, message: `${label} status API request failed` };
      }
      const timeoutMs = Math.min(DEFAULT_FORGE_TIMEOUT_MS, Math.max(1, remaining));
      try {
        const res = await this.fetchFn(url, { method: "POST", headers, body, timeoutMs, redirect: "error" });
        if (res.ok) {
          await cancelUnreadBody(res);
          return { ok: true };
        }
        if (attempt + 1 < STATUS_MAX_ATTEMPTS && res.status === 429) {
          const rawRetryAfter = res.headers?.get("retry-after");
          const delayMs = rawRetryAfter ? parseRetryAfterMs(rawRetryAfter) : null;
          if (delayMs !== null && deadline - Date.now() - delayMs >= MIN_RETRY_ATTEMPT_BUDGET_MS) {
            lastFailure = { ok: false, message: `${label} status API HTTP ${res.status}` };
            await cancelUnreadBody(res);
            await sleepMs(delayMs);
            continue;
          }
        }
        return { ok: false, message: `${label} status API HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}` };
      } catch (err) {
        const failure: CommitStatusResult = { ok: false, message: `${label} status API request failed: ${formatFetchError(err).slice(0, 200)}` };
        if (attempt + 1 < STATUS_MAX_ATTEMPTS && isPreSendConnectError(err)) {
          const delayMs = this.retryDelayMs * 2 ** attempt;
          if (deadline - Date.now() - delayMs >= MIN_RETRY_ATTEMPT_BUDGET_MS) {
            lastFailure = failure;
            await sleepMs(delayMs);
            continue;
          }
        }
        return failure;
      }
    }
    return lastFailure ?? { ok: false, message: `${label} status API request failed` };
  }

  // Read helpers answer null on any failure (network error, HTTP error or a body that is not JSON),
  // as ForgePort promises for getPullRequest.
  protected async getJson<T>(url: string): Promise<T | null> {
    try {
      const res = await fetchSameOrigin(this.fetchFn, url, { method: "GET", headers: this.headers() });
      if (!res) return null;
      if (!res.ok) { await cancelUnreadBody(res); return null; }
      return (await res.json()) as T;
    } catch { return null; }
  }

  protected postStandardCommitStatus(input: CommitStatusInput, maxDesc: number, label: string): Promise<CommitStatusResult> {
    return this.postJsonStatus(`${this.apiBaseUrl}/repos/${this.repo}/statuses/${input.sha}`, {
      state: input.state, context: input.context, description: input.description.slice(0, maxDesc),
      ...(input.targetUrl ? { target_url: input.targetUrl } : {}),
    }, label);
  }

  protected async getStandardPullRequest(prRef: string, url: string): Promise<PullRequestInfo | null> {
    const d = await this.getJson<{ number?: number; state?: string; merged?: boolean; head?: { sha?: string; ref?: string }; base?: { ref?: string; sha?: string } }>(url);
    return d ? {
      number: String(d.number ?? prRef), headSha: d.head?.sha ?? "", ...(d.head?.ref ? { headBranch: d.head.ref } : {}),
      baseBranch: d.base?.ref ?? "", ...(d.base?.sha && d.state === "open" && d.number != null ? { baseSha: d.base.sha } : {}), state: d.merged ? "merged" : d.state === "closed" ? "closed" : "open",
    } : null;
  }

  protected async patchRequiredCheck(
    url: string, manualSteps: readonly string[],
    buildBody: (current: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<RequireStatusResult> {
    // The PATCH replaces the whole list of required checks. If the current list cannot be read,
    // sending only our context could silently drop the project's other required checks, so ask the
    // owner to add it by hand instead. (Without existing protection the PATCH fails anyway.)
    const cur = await this.getJson<Record<string, unknown>>(url);
    if (!cur) return { configured: false, manualSteps };
    try {
      const patchRes = await fetchSameOrigin(this.fetchFn, url, { method: "PATCH", headers: { ...this.headers(), "Content-Type": "application/json" }, body: JSON.stringify(buildBody(cur)) });
      if (!patchRes) return { configured: false, manualSteps };
      await cancelUnreadBody(patchRes);
      return patchRes.ok ? { configured: true, manualSteps: [] } : { configured: false, manualSteps };
    } catch { return { configured: false, manualSteps }; }
  }

  abstract setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult>;
  abstract requireStatus(branch: string, context: string): Promise<RequireStatusResult>;
  abstract getPullRequest(prRef: string): Promise<PullRequestInfo | null>;
}

export class GitHubForgePort extends BaseHttpForgePort {
  readonly kind = "github" as const;
  constructor(options: ForgePortOptions = {}) { super(options, "https://api.github.com"); }
  protected headers(): Record<string, string> {
    return { Accept: "application/vnd.github+json", "User-Agent": "owlgate", "X-GitHub-Api-Version": "2022-11-28", ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) };
  }
  async setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult> {
    if (!this.repo) return { ok: false, message: "GitHub repo slug missing" };
    if (!this.token) return { ok: false, message: "GitHub token unavailable" };
    return this.postStandardCommitStatus(input, 140, "GitHub");
  }
  inspectRequiredStatus(context: string) {
    return inspectGitHubProtection(this.fetchFn, `${this.apiBaseUrl}/repos/${this.repo}`, this.repo && this.token ? this.headers() : null, context);
  }
  async requireStatus(branch: string, context: string): Promise<RequireStatusResult> {
    const manualSteps = [`GitHub -> ${this.repo || "<owner/repo>"} -> Settings -> Branches -> Branch protection rule for "${branch}" -> Require status checks to pass -> add "${context}".`];
    if (!this.repo || !this.token) return { configured: false, manualSteps };
    return this.patchRequiredCheck(
      `${this.apiBaseUrl}/repos/${this.repo}/branches/${encodeURIComponent(branch)}/protection/required_status_checks`, manualSteps,
      (cur) => githubRequiredChecksBody(cur, context),
    );
  }
  getPullRequest(prRef: string): Promise<PullRequestInfo | null> {
    return this.repo ? this.getStandardPullRequest(prRef, `${this.apiBaseUrl}/repos/${this.repo}/pulls/${prRef}`) : Promise.resolve(null);
  }
}

export class GitLabForgePort extends BaseHttpForgePort {
  readonly kind = "gitlab" as const;
  private readonly encodedProject: string;
  constructor(options: ForgePortOptions = {}) {
    super(options, "https://gitlab.com/api/v4");
    this.encodedProject = this.repo ? encodeURIComponent(this.repo) : "";
  }
  protected headers(): Record<string, string> { return { Accept: "application/json", ...(this.token ? { "PRIVATE-TOKEN": this.token } : {}) }; }
  async setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult> {
    if (!this.encodedProject) return { ok: false, message: "GitLab project path missing" };
    if (!this.token) return { ok: false, message: "GitLab token unavailable" };
    return this.postJsonStatus(`${this.apiBaseUrl}/projects/${this.encodedProject}/statuses/${input.sha}`, {
      state: input.state === "failure" || input.state === "error" ? "failed" : input.state, name: input.context, description: input.description.slice(0, 255),
      ...(input.targetUrl ? { target_url: input.targetUrl } : {}),
    }, "GitLab");
  }
  async requireStatus(branch: string, context: string): Promise<RequireStatusResult> {
    return { configured: false, manualSteps: [`GitLab -> ${this.repo || "<group/project>"} -> Settings -> Merge requests -> enable "Pipelines must succeed" and protect branch "${branch}" requiring "${context}".`] };
  }
  async getPullRequest(prRef: string): Promise<PullRequestInfo | null> {
    if (!this.encodedProject) return null;
    const d = await this.getJson<{ iid?: number; sha?: string; source_branch?: string; target_branch?: string; state?: string }>(`${this.apiBaseUrl}/projects/${this.encodedProject}/merge_requests/${prRef}`);
    return d ? {
      number: String(d.iid ?? prRef), headSha: d.sha ?? "", ...(d.source_branch ? { headBranch: d.source_branch } : {}),
      baseBranch: d.target_branch ?? "", state: d.state === "merged" ? "merged" : d.state === "closed" ? "closed" : "open",
    } : null;
  }
}

export class GiteaForgePort extends BaseHttpForgePort {
  readonly kind = "gitea" as const;
  constructor(options: ForgePortOptions = {}) { super(options, ""); }
  protected headers(): Record<string, string> { return { Accept: "application/json", ...(this.token ? { Authorization: `token ${this.token}` } : {}) }; }
  async setCommitStatus(input: CommitStatusInput): Promise<CommitStatusResult> {
    if (!this.apiBaseUrl || !this.repo) return { ok: false, message: "Gitea API base or repo missing" };
    if (!this.token) return { ok: false, message: "Gitea token unavailable" };
    return this.postStandardCommitStatus(input, 255, "Gitea");
  }
  async requireStatus(branch: string, context: string): Promise<RequireStatusResult> {
    const manualSteps = [`Gitea -> ${this.repo || "<owner/repo>"} -> Settings -> Branches -> Branch protection "${branch}" -> Enable Status Check -> add "${context}".`];
    if (!this.apiBaseUrl || !this.repo || !this.token) return { configured: false, manualSteps };
    return this.patchRequiredCheck(
      `${this.apiBaseUrl}/repos/${this.repo}/branch_protections/${encodeURIComponent(branch)}`, manualSteps,
      (cur) => ({ enable_status_check: true, status_check_contexts: Array.from(new Set([...stringList(cur["status_check_contexts"]), context])) }),
    );
  }
  getPullRequest(prRef: string): Promise<PullRequestInfo | null> {
    return this.apiBaseUrl && this.repo ? this.getStandardPullRequest(prRef, `${this.apiBaseUrl}/repos/${this.repo}/pulls/${prRef}`) : Promise.resolve(null);
  }
}

export class GenericGitForgePort implements ForgePort {
  readonly kind = "generic-git" as const;
  async setCommitStatus(_input: CommitStatusInput): Promise<CommitStatusResult> { return { ok: false, message: "generic-git remote does not support commit status checks; local pre-push soft gating only." }; }
  async requireStatus(_branch: string, _context: string): Promise<RequireStatusResult> { return { configured: false, manualSteps: ["Plain git remotes do not support required status checks; local pre-push soft gating only."] }; }
  async getPullRequest(_prRef: string): Promise<PullRequestInfo | null> { return null; }
}

export async function resolveRepoForgePort(
  repoRoot: string, fetchFn?: FetchLike, detection: { readonly cacheDir?: string; readonly refreshCache?: boolean } = {},
): Promise<{ readonly forge: ForgePort; readonly remoteUrl: string | null; readonly hasToken: boolean }> {
  const remoteUrl = resolveOriginUrl(repoRoot);
  const detected = await detectForge({ remoteUrl, ...(fetchFn ? { fetchFn } : {}), ...(detection.cacheDir ? { cache: fileForgeDetectionCache(detection.cacheDir), refreshCache: detection.refreshCache === true } : {}) });
  const token = detected.type === "generic-git" ? null : resolveForgeToken(remoteUrl);
  const opts: ForgePortOptions = {
    repo: parseRepoSlugFromUrl(remoteUrl, resolvePrimaryRepoName(repoRoot)),
    ...(detected.apiBaseUrl ? { apiBaseUrl: detected.apiBaseUrl } : {}), token, ...(fetchFn ? { fetchFn } : {}),
  };
  const forge: ForgePort = detected.type === "github" ? new GitHubForgePort(opts)
    : detected.type === "gitlab" ? new GitLabForgePort(opts)
    : detected.type === "gitea" ? new GiteaForgePort(opts) : new GenericGitForgePort();
  return { forge, remoteUrl, hasToken: Boolean(token) };
}

export function formatReviewStatusDescription(summary: string, caseId: string, crossFamily?: boolean | null): string {
  const full = `${summary}${crossFamily === false ? " [same-family]" : ""} (${caseId})`;
  return full.length <= 140 ? full : `${full.slice(0, 137)}...`;
}
