import { statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { DelegationQuietWindow } from "../../contracts/index.js";
import {
  isWithinQuietWindow, parseAvailabilityScriptOutput, parseClockMinutes,
  type DelegationScriptProbeResult,
} from "../../kernel/delegation.js";
import { resolveGlobalPolicyPath } from "../fs/policy-paths.js";
import { BoundedMap } from "../fs/stat-cache.js";
import { runAsync, runSync } from "../process.js";

const DEFAULT_TIMEOUT_MS = 2_000;
const DEFAULT_CACHE_TTL_MS = 60_000;
const MAX_PROBE_CACHE_ENTRIES = 64;
const MAX_OUTPUT_BYTES = 64 * 1024;

interface CachedProbe {
  readonly fetchedAtMs: number;
  readonly fileSig: string | null;
  readonly result: DelegationScriptProbeResult;
}

const probeCache = new BoundedMap<string, CachedProbe>(MAX_PROBE_CACHE_ENTRIES);

export function clearDelegationProbeCache(): void {
  probeCache.clear();
}

/** A host-wide test must neither inherit a repository nor populate the runtime's repository-free cache. */
export function globalProbeOptions(env: NodeJS.ProcessEnv = process.env) {
  const entries = Object.entries(env).filter(([key]) => (process.platform === "win32" ? key.toUpperCase() : key) !== "OWLGATE_REPO");
  return { env: Object.fromEntries(entries), cacheTtlMs: 0 };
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

function normalizeProbeQuietWindow(
  raw: DelegationQuietWindow | null | undefined,
  fallbackTz: string,
): DelegationQuietWindow | null {
  if (!raw) return null;
  const start = raw.start.trim(), end = raw.end.trim();
  const s = parseClockMinutes(start), e = parseClockMinutes(end);
  if (s === null || e === null || s === e) return null;
  return { start, end, timezone: raw.timezone.trim() || fallbackTz };
}

function buildProbeEnv(opts: {
  readonly nowMs: number;
  readonly tz: string;
  readonly repo: string;
  readonly quietWindow: DelegationQuietWindow | null;
  readonly inQuietWindow: boolean | null;
  readonly env?: NodeJS.ProcessEnv;
}): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {
    ...(opts.env ?? process.env),
    OWLGATE_NOW_ISO: new Date(opts.nowMs).toISOString(),
    OWLGATE_TIMEZONE: opts.tz,
    ...(opts.repo ? { OWLGATE_REPO: opts.repo } : {}),
  };
  if (opts.quietWindow && opts.inQuietWindow !== null) {
    next["OWLGATE_QUIET_START"] = opts.quietWindow.start;
    next["OWLGATE_QUIET_END"] = opts.quietWindow.end;
    next["OWLGATE_IN_QUIET_WINDOW"] = opts.inQuietWindow ? "1" : "0";
  } else {
    delete next["OWLGATE_QUIET_START"];
    delete next["OWLGATE_QUIET_END"];
    delete next["OWLGATE_IN_QUIET_WINDOW"];
  }
  return next;
}

export interface RunDelegationScriptOptions {
  readonly script: string;
  readonly nowMs?: number;
  readonly timezone?: string | null;
  readonly quietWindow?: DelegationQuietWindow | null;
  readonly repo?: string | null;
  readonly timeoutMs?: number;
  readonly cacheTtlMs?: number;
  readonly bypassCache?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

type PreparedProbe =
  | { readonly hit: DelegationScriptProbeResult }
  | {
    readonly hit: null; readonly nowMs: number; readonly timeoutMs: number; readonly cacheTtlMs: number;
    readonly cacheKey: string; readonly fileSig: string; readonly cmd: string; readonly args: string[]; readonly childEnv: NodeJS.ProcessEnv;
  };

function readProbeFileSignature(resolved: string): string | null {
  try {
    const st = statSync(resolved);
    return `${st.mtimeMs}:${st.size}:${st.mode}`;
  } catch {
    return null;
  }
}

function prepareProbe(opts: RunDelegationScriptOptions): PreparedProbe {
  const nowMs = opts.nowMs ?? Date.now();
  const timeoutMs = Math.max(200, Math.min(5_000, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const cacheTtlMs = Math.max(0, opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
  const resolved = resolveProbeScriptPath(opts.script, opts.env);
  const tz = opts.timezone?.trim() || opts.quietWindow?.timezone?.trim() || "UTC";
  const repo = opts.repo?.trim() || "";
  const quietWindow = normalizeProbeQuietWindow(opts.quietWindow, tz);
  const inQuietWindow = quietWindow ? isWithinQuietWindow(nowMs, quietWindow) : null;
  const qwSig = quietWindow
    ? `${quietWindow.start}-${quietWindow.end}@${quietWindow.timezone}:${inQuietWindow ? "1" : "0"}`
    : "none";
  const cacheKey = `${resolved}::${tz}::${repo}::${qwSig}`;
  const fileSig = readProbeFileSignature(resolved);
  if (!opts.bypassCache && cacheTtlMs > 0) {
    const hit = probeCache.get(cacheKey);
    if (hit && hit.fileSig === fileSig && nowMs >= hit.fetchedAtMs && nowMs - hit.fetchedAtMs < cacheTtlMs) {
      return { hit: hit.result };
    }
  }
  if (fileSig === null) {
    const res: DelegationScriptProbeResult = { ok: false, error: `Script not found: ${resolved}`, durationMs: 0 };
    if (cacheTtlMs > 0) probeCache.set(cacheKey, { fetchedAtMs: nowMs, fileSig: null, result: res });
    return { hit: res };
  }
  const [cmd, args] = resolveProbeCommand(resolved);
  const childEnv = buildProbeEnv({ nowMs, tz, repo, quietWindow, inQuietWindow, ...(opts.env ? { env: opts.env } : {}) });
  return { hit: null, nowMs, timeoutMs, cacheTtlMs, cacheKey, fileSig, cmd, args, childEnv };
}

function finalizeProbeResult(
  prep: Exclude<PreparedProbe, { readonly hit: DelegationScriptProbeResult }>,
  result: DelegationScriptProbeResult,
): DelegationScriptProbeResult {
  if (prep.cacheTtlMs > 0) probeCache.set(prep.cacheKey, { fetchedAtMs: prep.nowMs, fileSig: prep.fileSig, result });
  return result;
}

function parseProbeSuccess(text: string, startedAt: number): DelegationScriptProbeResult {
  const durationMs = Math.max(0, Date.now() - startedAt);
  const parsed = parseAvailabilityScriptOutput(text);
  return parsed
    ? { ok: true, state: parsed.state, reason: parsed.reason, durationMs }
    : {
      ok: false,
      error: `Invalid script output (expected online|resting|default or JSON): ${text.trim().slice(0, 120) || "(empty)"}`,
      durationMs,
    };
}

interface ProbeFailure { readonly timedOut: boolean; readonly stderr: string; readonly message: string }
const parseProbeFailure = ({ timedOut, stderr, message }: ProbeFailure, timeoutMs: number, startedAt: number): DelegationScriptProbeResult =>
  ({ ok: false, error: timedOut ? `Script timed out after ${timeoutMs}ms` : stderr.trim() || message, durationMs: Math.max(0, Date.now() - startedAt) });

const optionsFor = ({ timeoutMs, childEnv }: { readonly timeoutMs: number; readonly childEnv: NodeJS.ProcessEnv }) => ({ timeoutMs, env: childEnv, maxOutputBytes: MAX_OUTPUT_BYTES });

export function runDelegationScriptProbeSync(opts: RunDelegationScriptOptions): DelegationScriptProbeResult {
  const prep = prepareProbe(opts);
  if (prep.hit) return prep.hit;
  const startedAt = Date.now();
  try {
    return finalizeProbeResult(prep, parseProbeSuccess(runSync(prep.cmd, prep.args, optionsFor(prep)), startedAt));
  } catch (err) {
    const { code, stderr, message } = err as { code?: unknown; stderr?: unknown; message?: string };
    return finalizeProbeResult(prep, parseProbeFailure({ timedOut: code === "ETIMEDOUT", stderr: typeof stderr === "string" ? stderr : "", message: message ?? String(err) }, prep.timeoutMs, startedAt));
  }
}

export async function runDelegationScriptProbe(opts: RunDelegationScriptOptions): Promise<DelegationScriptProbeResult> {
  const prep = prepareProbe(opts);
  if (prep.hit) return prep.hit;
  const startedAt = Date.now(), { stdout, stderr, exitCode, timedOut, startError } = await runAsync(prep.cmd, prep.args, optionsFor(prep));
  if (exitCode === 0 && !timedOut) return finalizeProbeResult(prep, parseProbeSuccess(stdout, startedAt));
  return finalizeProbeResult(prep, parseProbeFailure({ timedOut, stderr, message: startError ?? `Command failed: ${[prep.cmd, ...prep.args].join(" ")}` }, prep.timeoutMs, startedAt));
}
