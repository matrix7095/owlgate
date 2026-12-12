import { cancelUnreadBody, DEFAULT_FORGE_PROBE_TIMEOUT_MS, defaultFetch, extractOriginBase, trimTrailingSlash, type FetchLike } from "./http.js";

export type DetectedForgeType = "github" | "gitlab" | "gitea" | "generic-git";
export interface ForgeDetectionResult {
  readonly type: DetectedForgeType; readonly baseUrl: string | null; readonly apiBaseUrl: string | null;
  readonly source: "config" | "hostname" | "http_probe" | "fallback";
}

const KNOWN_HOSTS: Readonly<Record<string, readonly [DetectedForgeType, string, string]>> = {
  "github.com": ["github", "https://github.com", "https://api.github.com"],
  "gitlab.com": ["gitlab", "https://gitlab.com", "https://gitlab.com/api/v4"],
};
const PROBES: readonly (readonly [DetectedForgeType, string, string])[] = [
  ["gitlab", "/api/v4/version", "/api/v4"], ["gitea", "/api/v1/version", "/api/v1"], ["github", "/api/v3/meta", "/api/v3"],
];

function apiBaseFor(type: DetectedForgeType, baseUrl: string | null): string | null {
  if (!baseUrl) return null;
  const clean = trimTrailingSlash(baseUrl);
  if (type === "github") return clean === "https://github.com" ? "https://api.github.com" : `${clean}/api/v3`;
  return type === "gitlab" ? `${clean}/api/v4` : type === "gitea" ? `${clean}/api/v1` : null;
}

export async function detectForge(input: {
  readonly configuredType?: "auto" | DetectedForgeType; readonly configuredBaseUrl?: string;
  readonly remoteUrl: string | null; readonly fetchFn?: FetchLike; readonly probeTimeoutMs?: number;
}): Promise<ForgeDetectionResult> {
  const baseUrl = input.configuredBaseUrl ? trimTrailingSlash(input.configuredBaseUrl) : extractOriginBase(input.remoteUrl);
  if (input.configuredType && input.configuredType !== "auto") {
    return { type: input.configuredType, baseUrl, apiBaseUrl: apiBaseFor(input.configuredType, baseUrl), source: "config" };
  }
  if (baseUrl) {
    try {
      const hit = KNOWN_HOSTS[new URL(baseUrl).hostname.toLowerCase()];
      if (hit) return { type: hit[0], baseUrl: hit[1], apiBaseUrl: hit[2], source: "hostname" };
    } catch {}
    const timeoutMs = input.probeTimeoutMs ?? DEFAULT_FORGE_PROBE_TIMEOUT_MS;
    const fetchFn = input.fetchFn ?? defaultFetch(timeoutMs);
    for (const [type, path, apiSuffix] of PROBES) {
      try {
        const res = await fetchFn(`${baseUrl}${path}`, { method: "GET", headers: { Accept: "application/json" }, timeoutMs });
        await cancelUnreadBody(res);
        if (res.ok || res.status === 401) return { type, baseUrl, apiBaseUrl: `${baseUrl}${apiSuffix}`, source: "http_probe" };
      } catch {}
    }
  }
  return { type: "generic-git", baseUrl, apiBaseUrl: null, source: "fallback" };
}
