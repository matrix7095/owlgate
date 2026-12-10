import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { parseAvailabilityScriptOutput, type DelegationScriptProbeResult } from "../../kernel/delegation.js";

const DEFAULT_TIMEOUT_MS = 2_000;
const DEFAULT_CACHE_TTL_MS = 60_000;

interface CachedProbe {
  readonly fetchedAtMs: number;
  readonly result: DelegationScriptProbeResult;
}

const probeCache = new Map<string, CachedProbe>();

export function clearDelegationProbeCache(): void {
  probeCache.clear();
}

export function getCachedDelegationScriptProbe(opts: {
  readonly script: string;
  readonly nowMs?: number;
  readonly timezone?: string | null;
  readonly repo?: string | null;
  readonly cacheTtlMs?: number;
  readonly env?: NodeJS.ProcessEnv;
}): DelegationScriptProbeResult | null {
  const nowMs = opts.nowMs ?? Date.now();
  const cacheTtlMs = Math.max(0, opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
  if (cacheTtlMs === 0) return null;
  const resolved = resolveProbeScriptPath(opts.script, opts.env);
  const tz = opts.timezone?.trim() || "UTC";
  const repo = opts.repo?.trim() || "";
  const hit = probeCache.get(`${resolved}::${tz}::${repo}`);
  return hit && nowMs - hit.fetchedAtMs < cacheTtlMs ? hit.result : null;
}

export function resolveProbeScriptPath(rawScript: string, env?: NodeJS.ProcessEnv): string {
  const trimmed = rawScript.trim();
  if (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    const home = env?.["HOME"]?.trim() || env?.["USERPROFILE"]?.trim() || homedir();
    return join(home, trimmed.slice(2));
  }
  return isAbsolute(trimmed) ? trimmed : resolve(trimmed);
}

export interface RunDelegationScriptOptions {
  readonly script: string;
  readonly nowMs?: number;
  readonly timezone?: string | null;
  readonly repo?: string | null;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  readonly bypassCache?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export async function runDelegationScriptProbe(opts: RunDelegationScriptOptions): Promise<DelegationScriptProbeResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const timeoutMs = Math.max(200, Math.min(5_000, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const cacheTtlMs = Math.max(0, opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
  const resolved = resolveProbeScriptPath(opts.script, opts.env);
  const tz = opts.timezone?.trim() || "UTC";
  const repo = opts.repo?.trim() || "";
  const cacheKey = `${resolved}::${tz}::${repo}`;

  if (!opts.bypassCache && cacheTtlMs > 0) {
    const hit = probeCache.get(cacheKey);
    if (hit && nowMs - hit.fetchedAtMs < cacheTtlMs) return hit.result;
  }

  if (!existsSync(resolved)) {
    const res: DelegationScriptProbeResult = { ok: false, error: `Script not found: ${resolved}`, durationMs: 0 };
    if (!opts.bypassCache && cacheTtlMs > 0) probeCache.set(cacheKey, { fetchedAtMs: nowMs, result: res });
    return res;
  }

  const startedAt = Date.now();
  const childEnv: NodeJS.ProcessEnv = {
    ...(opts.env ?? process.env),
    OWLGATE_NOW_ISO: new Date(nowMs).toISOString(),
    OWLGATE_TIMEZONE: tz,
    ...(repo ? { OWLGATE_REPO: repo } : {}),
  };

  const result = await new Promise<DelegationScriptProbeResult>((done) => {
    const isJs = /\.(mjs|cjs|js)$/i.test(resolved);
    const isPy = /\.py$/i.test(resolved);
    const isPs1 = /\.ps1$/i.test(resolved);
    const [cmd, args]: [string, string[]] = isJs
      ? [process.execPath, [resolved]]
      : isPy
        ? [process.platform === "win32" ? "python" : "python3", [resolved]]
        : isPs1
          ? ["pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", resolved]]
          : [resolved, []];

    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 64 * 1024, encoding: "utf8", env: childEnv, windowsHide: true }, (err, stdout, stderr) => {
      const durationMs = Math.max(0, Date.now() - startedAt);
      if (err) {
        const timedOut = (err as { killed?: boolean; code?: string | number }).killed === true || (err as { code?: string | number }).code === "ETIMEDOUT";
        const detail = stderr?.trim() || err.message;
        done({ ok: false, error: timedOut ? `Script timed out after ${timeoutMs}ms` : detail, durationMs });
        return;
      }
      const parsed = parseAvailabilityScriptOutput(stdout ?? "");
      if (!parsed) {
        done({ ok: false, error: `Invalid script output (expected online|resting|default or JSON): ${(stdout ?? "").trim().slice(0, 120) || "(empty)"}`, durationMs });
        return;
      }
      done({ ok: true, state: parsed.state, reason: parsed.reason, durationMs });
    });
  });

  if (!opts.bypassCache && cacheTtlMs > 0) probeCache.set(cacheKey, { fetchedAtMs: nowMs, result });
  return result;
}
