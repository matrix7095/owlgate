import type { ForgeCapabilities } from "../../../kernel/ports.js";
import {
  assertSupportedApiVersion,
  type ForgeAdapter,
  type PrStatusSnapshot,
} from "../../../kernel/seams.js";
import { defaultFetch, trimTrailingSlash, type FetchLike } from "../http.js";

export interface GiteaAdapterOptions {
  readonly repo?: string;
  readonly apiBaseUrl?: string;
  readonly token?: string | null;
  readonly fetchFn?: FetchLike;
  readonly fixturePrs?: ReadonlyMap<string, PrStatusSnapshot>;
}

export class GiteaForgeAdapter implements ForgeAdapter {
  readonly apiVersion = 1;
  readonly kind = "gitea" as const;
  private readonly apiBaseUrl: string;
  private readonly repo: string;
  private readonly token: string | null;
  private readonly fetchFn: FetchLike;
  private readonly fixturePrs: ReadonlyMap<string, PrStatusSnapshot> | null;

  constructor(options: GiteaAdapterOptions | ReadonlyMap<string, PrStatusSnapshot> = {}) {
    assertSupportedApiVersion("ForgeAdapter", this.kind, this.apiVersion);
    if (options instanceof Map) {
      this.fixturePrs = options;
      this.apiBaseUrl = "";
      this.repo = "";
      this.token = null;
      this.fetchFn = defaultFetch();
    } else {
      const opts = options as GiteaAdapterOptions;
      this.fixturePrs = opts.fixturePrs ?? null;
      this.apiBaseUrl = trimTrailingSlash(opts.apiBaseUrl ?? "");
      this.repo = opts.repo ?? "";
      this.token = opts.token ?? null;
      this.fetchFn = opts.fetchFn ?? defaultFetch();
    }
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/json",
      ...(this.token ? { Authorization: `token ${this.token}` } : {}),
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
      mergeQueue: false,
      tagPush: true,
      rerunCheck: true,
    };
  }

  async getPullRequest(prRef: string): Promise<PrStatusSnapshot | null> {
    if (this.fixturePrs) return this.fixturePrs.get(prRef) ?? null;
    if (!this.apiBaseUrl || !this.repo) return null;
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
    if (!this.apiBaseUrl || !this.repo) return { submitted: false, queued: false };
    const res = await this.fetchFn(`${this.apiBaseUrl}/repos/${this.repo}/pulls/${input.prRef}/merge`, {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify({
        Do: input.strategy === "squash" ? "squash" : "merge",
        head_commit_id: input.expectedHeadSha,
      }),
    });
    return { submitted: res.ok, queued: false };
  }

  async createFollowUpIssue(input: {
    readonly title: string;
    readonly body: string;
    readonly dedupeKey: string;
  }): Promise<{ readonly created: boolean; readonly url: string | null }> {
    if (this.fixturePrs || !this.apiBaseUrl || !this.repo) {
      return { created: input.title.length > 0 && input.dedupeKey.length > 0, url: null };
    }
    const res = await this.fetchFn(`${this.apiBaseUrl}/repos/${this.repo}/issues`, {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify({
        title: input.title,
        body: `${input.body}\n\n<!-- owlgate-dedupe: ${input.dedupeKey} -->`,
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
    if (this.fixturePrs || !this.apiBaseUrl || !this.repo) {
      return { triggered: input.prRef.length > 0 && input.headSha.length === 40 };
    }
    return { triggered: input.headSha.length === 40 };
  }
}
