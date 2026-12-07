import type { ForgeCapabilities } from "../../../kernel/ports.js";
import {
  assertSupportedApiVersion,
  type ForgeAdapter,
  type PrStatusSnapshot,
} from "../../../kernel/seams.js";
import { defaultFetch, trimTrailingSlash, type FetchLike } from "../http.js";

export interface GitLabAdapterOptions {
  readonly projectPath?: string;
  readonly apiBaseUrl?: string;
  readonly token?: string | null;
  readonly fetchFn?: FetchLike;
  readonly fixturePrs?: ReadonlyMap<string, PrStatusSnapshot>;
}

export class GitLabForgeAdapter implements ForgeAdapter {
  readonly apiVersion = 1;
  readonly kind = "gitlab" as const;
  private readonly apiBaseUrl: string;
  private readonly encodedProject: string;
  private readonly token: string | null;
  private readonly fetchFn: FetchLike;
  private readonly fixturePrs: ReadonlyMap<string, PrStatusSnapshot> | null;

  constructor(options: GitLabAdapterOptions | ReadonlyMap<string, PrStatusSnapshot> = {}) {
    assertSupportedApiVersion("ForgeAdapter", this.kind, this.apiVersion);
    if (options instanceof Map) {
      this.fixturePrs = options;
      this.apiBaseUrl = "https://gitlab.com/api/v4";
      this.encodedProject = "";
      this.token = null;
      this.fetchFn = defaultFetch();
    } else {
      const opts = options as GitLabAdapterOptions;
      this.fixturePrs = opts.fixturePrs ?? null;
      this.apiBaseUrl = trimTrailingSlash(opts.apiBaseUrl ?? "https://gitlab.com/api/v4");
      this.encodedProject = opts.projectPath ? encodeURIComponent(opts.projectPath) : "";
      this.token = opts.token ?? null;
      this.fetchFn = opts.fetchFn ?? defaultFetch();
    }
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/json",
      ...(this.token ? { "PRIVATE-TOKEN": this.token } : {}),
    };
  }

  capabilities(): ForgeCapabilities {
    return {
      requiredChecks: true,
      ciRunner: true,
      serverHooks: true,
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
    const merged = data.state === "merged";
    return {
      id: String(data.iid ?? prRef),
      headSha: data.sha ?? "",
      ...(data.source_branch ? { headBranch: data.source_branch } : {}),
      baseBranch: data.target_branch ?? "",
      merged,
      state: merged ? "merged" : data.state === "closed" ? "closed" : "open",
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
    if (!this.encodedProject) return { submitted: false, queued: false };
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/projects/${this.encodedProject}/merge_requests/${input.prRef}/merge`,
      {
        method: "PUT",
        headers: { ...this.headers(), "Content-Type": "application/json" },
        body: JSON.stringify({
          sha: input.expectedHeadSha,
          squash: input.strategy === "squash",
        }),
      },
    );
    return { submitted: res.ok, queued: res.status === 202 };
  }

  async createFollowUpIssue(input: {
    readonly title: string;
    readonly body: string;
    readonly dedupeKey: string;
  }): Promise<{ readonly created: boolean; readonly url: string | null }> {
    if (this.fixturePrs || !this.encodedProject) {
      return { created: input.title.length > 0 && input.dedupeKey.length > 0, url: null };
    }
    const res = await this.fetchFn(`${this.apiBaseUrl}/projects/${this.encodedProject}/issues`, {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify({
        title: input.title,
        description: `${input.body}\n\n<!-- owlgate-dedupe: ${input.dedupeKey} -->`,
        labels: "owlgate-follow-up",
      }),
    });
    if (!res.ok) return { created: false, url: null };
    const data = (await res.json()) as { web_url?: string };
    return { created: true, url: data.web_url ?? null };
  }

  async rerunCheck(input: {
    readonly prRef: string;
    readonly headSha: string;
  }): Promise<{ readonly triggered: boolean }> {
    if (this.fixturePrs || !this.encodedProject) {
      return { triggered: input.prRef.length > 0 && input.headSha.length === 40 };
    }
    const res = await this.fetchFn(
      `${this.apiBaseUrl}/projects/${this.encodedProject}/merge_requests/${input.prRef}/pipelines`,
      { method: "POST", headers: this.headers() },
    );
    return { triggered: res.ok };
  }
}
