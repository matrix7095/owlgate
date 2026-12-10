import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseAvailabilityScriptOutput, type DelegationScriptProbeResult } from "../../kernel/delegation.js";
import { resolveGlobalPolicyPath } from "../fs/policy.js";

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

export function resolveTrustedProbeBaseDir(env?: NodeJS.ProcessEnv): string {
  const globalPolicyPath = resolveGlobalPolicyPath(env);
  if (globalPolicyPath && isAbsolute(globalPolicyPath)) return dirname(globalPolicyPath);
  const home = env?.["HOME"]?.trim() || env?.["USERPROFILE"]?.trim() || homedir();
  return join(home, ".config", "owlgate");
}

export function resolveProbeScriptPath(rawScript: string, env?: NodeJS.ProcessEnv): string {
  const trimmed = rawScript.trim();
  if (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    const home = env?.["HOME"]?.trim() || env?.["USERPROFILE"]?.trim() || homedir();
    return join(home, trimmed.slice(2));
  }
  if (isAbsolute(trimmed)) return trimmed;
  // Anchor relative global script paths strictly to the trusted personal config directory, NEVER process.cwd().
  const baseDir = resolveTrustedProbeBaseDir(env);
  const candidate = resolve(baseDir, trimmed);
  const rel = relative(baseDir, candidate);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return join(baseDir, ".invalid-probe-traversal");
  }
  return candidate;
}

function resolveProbeCommand(resolved: string): [string, string[]] {
  const isJs = /\.(mjs|cjs|js)$/i.test(resolved);
  const isPy = /\.py$/i.test(resolved);
  const isPs1 = /\.ps1$/i.test(resolved);
  return isJs
    ? [process.execPath, [resolved]]
    : isPy
      ? [process.platform === "win32" ? "python" : "python3", [resolved]]
      : isPs1
        ? ["pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", resolved]]
        : [resolved, []];
}

function buildProbeEnv(opts: { readonly nowMs: number; readonly tz: string; readonly repo: string; readonly env?: NodeJS.ProcessEnv }): NodeJS.ProcessEnv {
  return {
    ...(opts.env ?? process.env),
    OWLGATE_NOW_ISO: new Date(opts.nowMs).toISOString(),
    OWLGATE_TIMEZONE: opts.tz,
    ...(opts.repo ? { OWLGATE_REPO: opts.repo } : {}),
  };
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

export function runDelegationScriptProbeSync(opts: RunDelegationScriptOptions): DelegationScriptProbeResult {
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
    if (cacheTtlMs > 0) probeCache.set(cacheKey, { fetchedAtMs: nowMs, result: res });
    return res;
  }

  const startedAt = Date.now();
  const [cmd, args] = resolveProbeCommand(resolved);
  const childEnv = buildProbeEnv({ nowMs, tz, repo, ...(opts.env ? { env: opts.env } : {}) });
  let result: DelegationScriptProbeResult;
  try {
    const stdout = execFileSync(cmd, args, {
      timeout: timeoutMs,
      maxBuffer: 64 * 1024,
      encoding: "utf8",
      env: childEnv,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const durationMs = Math.max(0, Date.now() - startedAt);
    const parsed = parseAvailabilityScriptOutput(stdout ?? "");
    result = parsed
      ? { ok: true, state: parsed.state, reason: parsed.reason, durationMs }
      : { ok: false, error: `Invalid script output (expected online|resting|default or JSON): ${(stdout ?? "").trim().slice(0, 120) || "(empty)"}`, durationMs };
  } catch (err) {
    const durationMs = Math.max(0, Date.now() - startedAt);
    const e = err as { killed?: boolean; code?: string | number; stderr?: string | Buffer; message?: string };
    const timedOut = e.killed === true || e.code === "ETIMEDOUT";
    const stderrText = typeof e.stderr === "string" ? e.stderr.trim() : Buffer.isBuffer(e.stderr) ? e.stderr.toString("utf8").trim() : "";
    result = { ok: false, error: timedOut ? `Script timed out after ${timeoutMs}ms` : (stderrText || e.message || String(err)), durationMs };
  }

  if (cacheTtlMs > 0) probeCache.set(cacheKey, { fetchedAtMs: nowMs, result });
  return result;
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
    if (cacheTtlMs > 0) probeCache.set(cacheKey, { fetchedAtMs: nowMs, result: res });
    return res;
  }

  const startedAt = Date.now();
  const childEnv = buildProbeEnv({ nowMs, tz, repo, ...(opts.env ? { env: opts.env } : {}) });
  const [cmd, args] = resolveProbeCommand(resolved);

  const result = await new Promise<DelegationScriptProbeResult>((done) => {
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

  if (cacheTtlMs > 0) probeCache.set(cacheKey, { fetchedAtMs: nowMs, result });
  return result;
}
