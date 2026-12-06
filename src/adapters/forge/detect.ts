import type { OwlGateConfig } from "../../contracts/index.js";
import {
  defaultFetch,
  extractOriginBase,
  trimTrailingSlash,
  type FetchLike,
} from "./http.js";

export type DetectedForgeType = "github" | "gitlab" | "gitea" | "generic-git";

export interface ForgeDetectionResult {
  readonly type: DetectedForgeType;
  readonly baseUrl: string | null;
  readonly apiBaseUrl: string | null;
  readonly source: "config" | "hostname" | "http_probe" | "fallback";
}

export async function detectForge(input: {
  readonly configuredType?: OwlGateConfig["forge"]["type"];
  readonly configuredBaseUrl?: string;
  readonly remoteUrl: string | null;
  readonly fetchFn?: FetchLike;
}): Promise<ForgeDetectionResult> {
  const baseUrl = input.configuredBaseUrl
    ? trimTrailingSlash(input.configuredBaseUrl)
    : extractOriginBase(input.remoteUrl);

  if (input.configuredType && input.configuredType !== "auto") {
    return {
      type: input.configuredType,
      baseUrl,
      apiBaseUrl: apiBaseFor(input.configuredType, baseUrl),
      source: "config",
    };
  }

  if (baseUrl) {
    try {
      const host = new URL(baseUrl).hostname.toLowerCase();
      if (host === "github.com") {
        return {
          type: "github",
          baseUrl: "https://github.com",
          apiBaseUrl: "https://api.github.com",
          source: "hostname",
        };
      }
      if (host === "gitlab.com") {
        return {
          type: "gitlab",
          baseUrl: "https://gitlab.com",
          apiBaseUrl: "https://gitlab.com/api/v4",
          source: "hostname",
        };
      }
    } catch {
    }

    const fetchFn = input.fetchFn ?? defaultFetch();
    const probes: readonly { readonly type: DetectedForgeType; readonly path: string; readonly apiSuffix: string }[] = [
      { type: "gitlab", path: "/api/v4/version", apiSuffix: "/api/v4" },
      { type: "gitea", path: "/api/v1/version", apiSuffix: "/api/v1" },
      { type: "github", path: "/api/v3/meta", apiSuffix: "/api/v3" },
    ];

    for (const probe of probes) {
      try {
        const res = await fetchFn(`${baseUrl}${probe.path}`, {
          method: "GET",
          headers: { Accept: "application/json" },
        });
        if (res.ok || res.status === 401) {
          return {
            type: probe.type,
            baseUrl,
            apiBaseUrl: `${baseUrl}${probe.apiSuffix}`,
            source: "http_probe",
          };
        }
      } catch {
      }
    }
  }

  return {
    type: "generic-git",
    baseUrl,
    apiBaseUrl: null,
    source: "fallback",
  };
}

export function apiBaseFor(type: DetectedForgeType, baseUrl: string | null): string | null {
  if (!baseUrl) return null;
  const clean = trimTrailingSlash(baseUrl);
  if (type === "github") {
    return clean === "https://github.com" ? "https://api.github.com" : `${clean}/api/v3`;
  }
  if (type === "gitlab") return `${clean}/api/v4`;
  if (type === "gitea") return `${clean}/api/v1`;
  return null;
}
