import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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

/**
 * Remembers probe results per forge base URL so a self-hosted remote is not probed (up to three
 * sequential 3s requests) on every command. Known hosts and configured types never need it.
 */
export interface ForgeDetectionCache {
  read(baseUrl: string, nowMs: number): ForgeDetectionResult | null;
  write(baseUrl: string, result: ForgeDetectionResult, nowMs: number): void;
}

export const FORGE_PROBE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// A fallback can mean "server was down": retry much sooner than a positive answer.
export const FORGE_FALLBACK_CACHE_TTL_MS = 60 * 60 * 1000;
const FORGE_CACHE_FILE = "forge-detect-cache.json", FORGE_CACHE_MAX_ENTRIES = 64;

interface CachedDetection { readonly at: number; readonly result: ForgeDetectionResult }
const DETECTED_TYPES: readonly DetectedForgeType[] = ["github", "gitlab", "gitea", "generic-git"];
const isCachedDetection = (v: unknown): v is CachedDetection => {
  if (!v || typeof v !== "object") return false;
  const { at, result } = v as { at?: unknown; result?: Partial<ForgeDetectionResult> };
  return typeof at === "number" && !!result && DETECTED_TYPES.includes(result.type as DetectedForgeType)
    && (result.source === "http_probe" || result.source === "fallback");
};

export function fileForgeDetectionCache(stateDir: string): ForgeDetectionCache {
  const path = join(stateDir, FORGE_CACHE_FILE);
  const load = (): Record<string, unknown> => {
    try { const v = JSON.parse(readFileSync(path, "utf8")) as unknown; return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {}; }
    catch { return {}; }
  };
  return {
    read(baseUrl, nowMs) {
      const hit = load()[baseUrl];
      if (!isCachedDetection(hit)) return null;
      const ttl = hit.result.source === "fallback" ? FORGE_FALLBACK_CACHE_TTL_MS : FORGE_PROBE_CACHE_TTL_MS;
      return nowMs - hit.at >= 0 && nowMs - hit.at < ttl ? hit.result : null;
    },
    write(baseUrl, result, nowMs) {
      try {
        const entries = Object.entries(load()).filter(([k, v]) => k !== baseUrl && isCachedDetection(v)) as [string, CachedDetection][];
        entries.sort((a, b) => b[1].at - a[1].at);
        const next = Object.fromEntries([[baseUrl, { at: nowMs, result }], ...entries.slice(0, FORGE_CACHE_MAX_ENTRIES - 1)]);
        mkdirSync(stateDir, { recursive: true });
        const tmp = `${path}.${process.pid}.tmp`;
        writeFileSync(tmp, `${JSON.stringify(next)}\n`, { encoding: "utf8", mode: 0o600 });
        renameSync(tmp, path);
      } catch {}
    },
  };
}

function apiBaseFor(type: DetectedForgeType, baseUrl: string | null): string | null {
  if (!baseUrl) return null;
  const clean = trimTrailingSlash(baseUrl);
  if (type === "github") return clean === "https://github.com" ? "https://api.github.com" : `${clean}/api/v3`;
  return type === "gitlab" ? `${clean}/api/v4` : type === "gitea" ? `${clean}/api/v1` : null;
}

export async function detectForge(input: {
  readonly configuredType?: "auto" | DetectedForgeType; readonly configuredBaseUrl?: string;
  readonly remoteUrl: string | null; readonly fetchFn?: FetchLike; readonly probeTimeoutMs?: number;
  /** `refreshCache` skips the cached answer but still stores the new one (used by init/doctor). */
  readonly cache?: ForgeDetectionCache; readonly refreshCache?: boolean; readonly nowMs?: number;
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
    const nowMs = input.nowMs ?? Date.now();
    const cached = input.refreshCache ? null : input.cache?.read(baseUrl, nowMs);
    if (cached) return cached;
    const timeoutMs = input.probeTimeoutMs ?? DEFAULT_FORGE_PROBE_TIMEOUT_MS;
    const fetchFn = input.fetchFn ?? defaultFetch(timeoutMs);
    let result: ForgeDetectionResult = { type: "generic-git", baseUrl, apiBaseUrl: null, source: "fallback" };
    for (const [type, path, apiSuffix] of PROBES) {
      try {
        const res = await fetchFn(`${baseUrl}${path}`, { method: "GET", headers: { Accept: "application/json" }, timeoutMs });
        await cancelUnreadBody(res);
        if (res.ok || res.status === 401) { result = { type, baseUrl, apiBaseUrl: `${baseUrl}${apiSuffix}`, source: "http_probe" }; break; }
      } catch {}
    }
    input.cache?.write(baseUrl, result, nowMs);
    return result;
  }
  return { type: "generic-git", baseUrl, apiBaseUrl: null, source: "fallback" };
}
