import { compareSemver } from "../../../kernel/utils.js";

/** Decides when the CLI of a host is updated without being asked, and when that stops because it keeps failing. */
export const CLI_AUTO_UPDATE_ENV_KEY = "OWLGATE_AUTO_UPDATE_CLI";
export const CLI_AUTO_UPDATE_COOLDOWN_MS = 60_000;
export const CLI_AUTO_UPDATE_MAX_FAILURES = 2;

export interface CliAutoUpdateBreakerEntry {
  /** The failures count only for this version. */
  readonly targetVersion: string; readonly failures: number; readonly nextRetryAtMs: number; readonly tripped: boolean;
  /** Trying again cannot help. */ readonly permanent?: boolean; /** The owner installed this CLI in another way. */ readonly unmanaged?: boolean; readonly reason?: string;
}
export type CliAutoUpdateStatus = "idle" | "syncing" | "deferred_busy" | "skipped_unmanaged" | "tripped";
export interface CliAutoUpdateHostState { readonly status: CliAutoUpdateStatus; readonly detail?: string }

type SkipReason = "disabled" | "env_disabled" | "missing_cli" | "up_to_date" | "newer_cli" | "unreachable" | "in_flight" | "cooldown" | "tripped";
export type CliAutoUpdateDecision = { readonly action: "sync" } | { readonly action: "defer"; readonly reason: "running_pipeline" } | { readonly action: "skip"; readonly reason: SkipReason };
export interface CliAutoUpdateEvalInput {
  readonly enabled: boolean; readonly envDisabled: boolean; readonly reachable: boolean; readonly inFlight: boolean; readonly cliMissing: boolean; readonly cliVersion: string | null;
  readonly pluginVersion: string; readonly hasRunningPipeline: boolean; readonly breaker: CliAutoUpdateBreakerEntry | undefined; readonly nowMs: number;
}

const PERMANENT_ERROR_RE = /node\s*>=\s*24|shim-preserved|unmanaged|no usable.*workspace|no workspace|工作区|not a regular file|not a directory/i;
export const isPermanentCliAutoUpdateError = (detail: string): boolean => PERMANENT_ERROR_RE.test(detail);
export const isEnvCliAutoUpdateDisabled = (env: Readonly<Record<string, string | undefined>> = process.env): boolean => ["0", "false", "off", "no"].includes(env[CLI_AUTO_UPDATE_ENV_KEY]?.trim().toLowerCase() ?? "");

export function evaluateCliAutoUpdate({ enabled, envDisabled, reachable, inFlight, cliMissing, cliVersion, pluginVersion, hasRunningPipeline, breaker, nowMs }: CliAutoUpdateEvalInput): CliAutoUpdateDecision {
  const skip = (reason: SkipReason) => ({ action: "skip", reason } as const);
  if (envDisabled) return skip("env_disabled");
  if (!enabled) return skip("disabled");
  if (inFlight) return skip("in_flight");
  if (!reachable) return skip("unreachable");
  if (cliMissing || !cliVersion) return skip("missing_cli");
  const order = compareSemver(pluginVersion, cliVersion), failed = breaker?.targetVersion === pluginVersion ? breaker : undefined;
  if (order <= 0) return skip(order === 0 ? "up_to_date" : "newer_cli");
  if (failed?.tripped) return skip("tripped");
  if (failed && nowMs < failed.nextRetryAtMs) return skip("cooldown");
  return hasRunningPipeline ? { action: "defer", reason: "running_pipeline" } : { action: "sync" };
}

export function recordCliAutoUpdateFailure(
  before: CliAutoUpdateBreakerEntry | undefined, targetVersion: string, nowMs: number, detail: string, { forceTrip, unmanaged }: { readonly forceTrip?: boolean; readonly unmanaged?: boolean } = {},
): CliAutoUpdateBreakerEntry {
  const failures = (before?.targetVersion === targetVersion ? before.failures : 0) + 1, isPermanent = Boolean(forceTrip || unmanaged || isPermanentCliAutoUpdateError(detail)), tripped = isPermanent || failures >= CLI_AUTO_UPDATE_MAX_FAILURES;
  return { targetVersion, failures, nextRetryAtMs: tripped ? Number.POSITIVE_INFINITY : nowMs + CLI_AUTO_UPDATE_COOLDOWN_MS, tripped, ...(isPermanent ? { permanent: true } : {}), ...(unmanaged ? { unmanaged } : {}), reason: detail };
}

export function deriveCliAutoUpdateHostState(breaker: CliAutoUpdateBreakerEntry | undefined, pluginVersion: string, inFlight: boolean, deferredBusy: boolean): CliAutoUpdateHostState {
  if (inFlight) return { status: "syncing" };
  if (deferredBusy) return { status: "deferred_busy" };
  if (!breaker?.tripped || breaker.targetVersion !== pluginVersion) return { status: "idle" };
  return { status: breaker.unmanaged ? "skipped_unmanaged" : "tripped", ...(breaker.reason ? { detail: breaker.reason } : {}) };
}
