import { parseRefs, REFS_FORMAT, type RefRow } from "../../kernel/git-output.js";
import { runSync, runSyncBytes, runSyncWithStatus } from "../process.js";

const DEFAULT_TIMEOUT_MS = 15_000, MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/** Timeout for one git call; `OWLGATE_GIT_TIMEOUT_MS` raises it on slow disks or large repos. */
export const resolveDefaultGitTimeoutMs = (): number => {
  const n = Number.parseInt(process.env["OWLGATE_GIT_TIMEOUT_MS"] ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_TIMEOUT_MS;
};

/** `localOnly` keeps Git from fetching anything, also for a partial clone. */
export const runGitRaw = (cwd: string, args: readonly string[], input?: string, timeoutMs = resolveDefaultGitTimeoutMs(), localOnly = false): string =>
  runSync("git", args, { cwd, input, timeoutMs, maxOutputBytes: MAX_OUTPUT_BYTES, env: localOnly ? { ...process.env, GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1" } : undefined });
export const runGit = (cwd: string, args: readonly string[], input?: string, timeoutMs = resolveDefaultGitTimeoutMs()): string =>
  runGitRaw(cwd, args, input, timeoutMs).trim();
export const runGitBytes = (cwd: string, args: readonly string[], input: string): Buffer =>
  runSyncBytes("git", args, { cwd, input, timeoutMs: resolveDefaultGitTimeoutMs(), maxOutputBytes: MAX_OUTPUT_BYTES });
/** Null when Git fails, for a question where a failure means "no". */
export const tryRunGit = (cwd: string, args: readonly string[]): string | null => { try { return runGit(cwd, args); } catch { return null; } };

/** For a command whose exit code is an answer. Null when Git did not run to its end. */
export const runGitWithStatus = (cwd: string, args: readonly string[], timeoutMs = resolveDefaultGitTimeoutMs()) =>
  runSyncWithStatus("git", args, { cwd, timeoutMs, maxOutputBytes: MAX_OUTPUT_BYTES });

/** The refs that exist among `names`, or null when Git cannot tell. */
export function readRefs(cwd: string, names: readonly string[]): ReadonlyMap<string, RefRow> | null {
  const raw = tryRunGit(cwd, ["for-each-ref", REFS_FORMAT, ...names]);
  return raw === null ? null : parseRefs(raw);
}

const CONFIG_ENV = ["GIT_DIR", "GIT_COMMON_DIR", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT"];
/** True when the environment changes what Git reads, so that only Git itself can answer. */
export const hasGitConfigEnv = (includeWorkTree = false): boolean =>
  CONFIG_ENV.some((k) => process.env[k]) || Boolean(includeWorkTree && process.env["GIT_WORK_TREE"]) || Object.keys(process.env).some((k) => k.startsWith("GIT_CONFIG_KEY_"));
