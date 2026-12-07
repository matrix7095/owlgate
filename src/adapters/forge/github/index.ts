import type { ForgeCapabilities } from "../../../kernel/ports.js";
import {
  assertSupportedApiVersion,
  type ForgeAdapter,
  type PrStatusSnapshot,
} from "../../../kernel/seams.js";
import { defaultFetch, trimTrailingSlash, type FetchLike } from "../http.js";

export interface GitHubAdapterOptions {
  readonly repo?: string;
  readonly apiBaseUrl?: string;
  readonly token?: string | null;
  readonly fetchFn?: FetchLike;
  readonly fixturePrs?: ReadonlyMap<string, PrStatusSnapshot>;
}

export class GitHubForgeAdapter implements ForgeAdapter {
  readonly apiVersion = 1;
  readonly kind = "github" as const;
  private readonly apiBaseUrl: string;
  private readonly repo: string;
  private readonly token: string | null;
  private readonly fetchFn: FetchLike;
  private readonly fixturePrs: ReadonlyMap<string, PrStatusSnapshot> | null;

  constructor(options: GitHubAdapterOptions | ReadonlyMap<string, PrStatusSnapshot> = {}) {
    assertSupportedApiVersion("ForgeAdapter", this.kind, this.apiVersion);
    if (options instanceof Map) {
      this.fixturePrs = options;
      this.apiBaseUrl = "https://api.github.com";
      this.repo = "";
      this.token = null;
      this.fetchFn = defaultFetch();
    } else {
      const opts = options as GitHubAdapterOptions;
      this.fixturePrs = opts.fixturePrs ?? null;
      this.apiBaseUrl = trimTrailingSlash(opts.apiBaseUrl ?? "https://api.github.com");
      this.repo = opts.repo ?? "";
      this.token = opts.token ?? null;
      this.fetchFn = opts.fetchFn ?? defaultFetch();
    }
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
    };
  }

  capabilities(): ForgeCapabilities {
    return {
      requiredChecks: true,
      ciRunner: true,
      serverHooks: false,
      pullRequests: true,
      conditionalMerge: true,
      issues: true,
      mergeQueue: true,
      tagPush: true,
      rerunCheck: true,
    };
  }

  async getPullRequest(prRef: string): Promise<PrStatusSnapshot | null> {
    if (this.fixturePrs) return this.fixturePrs.get(prRef) ?? null;
    if (!this.repo) return null;
    const res = await this.fetchFn(`${this.apiBaseUrl}/repos/${this.repo}/pulls/${prRef}`, {
      method: "GET",
      headers: this.headers(),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      number?: number;
      state?: string;
      merged?: boolean;
      head?: { sha?: string; ref?: string };
      base?: { ref?: string };
    };
    return {
      id: String(data.number ?? prRef),
      headSha: data.head?.sha ?? "",
      ...(data.head?.ref ? { headBranch: data.head.ref } : {}),
      baseBranch: data.base?.ref ?? "",
      merged: Boolean(data.merged),
      state: data.merged ? "merged" : data.state === "closed" ? "closed" : "open",
    };
  }

  async mergePullRequest(input: {
    readonly prRef: string;
    readonly expectedHeadSha: string;
    readonly strategy: "squash" | "merge";
  }): Promise<{ readonly submitted: boolean; readonly queued: boolean }> {
    if (this.fixturePrs) {
      const pr = this.fixturePrs.get(input.prRef);
      return { submitted: Boolean(pr && pr.headSha === input.expectedHeadSha), queued: false };
    }
    if (!this.repo) return { submitted: false, queued: false };
    const res = await this.fetchFn(`${this.apiBaseUrl}/repos/${this.repo}/pulls/${input.prRef}/merge`, {
      method: "PUT",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify({
        sha: input.expectedHeadSha,
        merge_method: input.strategy,
      }),
    });
    return { submitted: res.ok, queued: res.status === 202 };
  }

  async createFollowUpIssue(input: {
    readonly title: string;
    readonly body: string;
    readonly dedupeKey: string;
  }): Promise<{ readonly created: boolean; readonly url: string | null }> {
    if (this.fixturePrs || !this.repo) {
      return { created: input.title.length > 0 && input.dedupeKey.length > 0, url: null };
    }
    const res = await this.fetchFn(`${this.apiBaseUrl}/repos/${this.repo}/issues`, {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify({
        title: input.title,
        body: `${input.body}\n\n<!-- owlgate-dedupe: ${input.dedupeKey} -->`,
        labels: ["owlgate-follow-up"],
      }),
    });
    if (!res.ok) return { created: false, url: null };
    const data = (await res.json()) as { html_url?: string };
    return { created: true, url: data.html_url ?? null };
  }

  async rerunCheck(input: {
    readonly prRef: string;
    readonly headSha: string;
  }): Promise<{ readonly triggered: boolean }> {
    if (this.fixturePrs || !this.repo) {
      return { triggered: input.prRef.length > 0 && input.headSha.length === 40 };
    }
    const listRes = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/commits/${input.headSha}/check-runs?check_name=owlgate/attest`,
      { method: "GET", headers: this.headers() },
    );
    if (!listRes.ok) return { triggered: false };
    const data = (await listRes.json()) as { check_runs?: Array<{ id?: number }> };
    const runId = data.check_runs?.[0]?.id;
    if (!runId) return { triggered: false };
    const req = await this.fetchFn(
      `${this.apiBaseUrl}/repos/${this.repo}/check-runs/${runId}/rerequest`,
      { method: "POST", headers: this.headers() },
    );
    return { triggered: req.ok };
  }
}
