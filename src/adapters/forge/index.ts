import type { ForgeAdapter } from "../../kernel/seams.js";
import { apiBaseFor, type DetectedForgeType } from "./detect.js";
import { GenericGitForgeAdapter } from "./generic-git/index.js";
import { GiteaForgeAdapter } from "./gitea/index.js";
import { GitHubForgeAdapter } from "./github/index.js";
import { GitLabForgeAdapter } from "./gitlab/index.js";
import type { FetchLike } from "./http.js";

export * from "./detect.js";
export * from "./generic-git/index.js";
export * from "./gitea/index.js";
export * from "./github/index.js";
export * from "./gitlab/index.js";
export * from "./http.js";
export * from "./protect.js";
export * from "./status-port.js";

export function createForgeAdapter(input: {
  readonly type: DetectedForgeType;
  readonly repoSlug: string;
  readonly baseUrl: string | null;
  readonly apiBaseUrl?: string | null;
  readonly token?: string | null;
  readonly fetchFn?: FetchLike;
  readonly serverHooksAvailable?: boolean;
}): ForgeAdapter {
  const apiBase = input.apiBaseUrl ?? apiBaseFor(input.type, input.baseUrl);
  switch (input.type) {
    case "github":
      return new GitHubForgeAdapter({
        repo: input.repoSlug,
        ...(apiBase ? { apiBaseUrl: apiBase } : {}),
        ...(input.token !== undefined ? { token: input.token } : {}),
        ...(input.fetchFn ? { fetchFn: input.fetchFn } : {}),
      });
    case "gitlab":
      return new GitLabForgeAdapter({
        projectPath: input.repoSlug,
        ...(apiBase ? { apiBaseUrl: apiBase } : {}),
        ...(input.token !== undefined ? { token: input.token } : {}),
        ...(input.fetchFn ? { fetchFn: input.fetchFn } : {}),
      });
    case "gitea":
      return new GiteaForgeAdapter({
        repo: input.repoSlug,
        ...(apiBase ? { apiBaseUrl: apiBase } : {}),
        ...(input.token !== undefined ? { token: input.token } : {}),
        ...(input.fetchFn ? { fetchFn: input.fetchFn } : {}),
      });
    case "generic-git":
      return new GenericGitForgeAdapter(input.serverHooksAvailable ?? false);
  }
}
