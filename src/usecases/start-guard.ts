import { existsSync } from "node:fs";
import { loadPolicy } from "../adapters/fs/policy.js";
import { resolveRepoRoot } from "../adapters/git/index.js";
import { readRemindDbState } from "../adapters/sqlite/readonly.js";
import { defaultV1DbPath } from "../adapters/sqlite/paths.js";
import { listOrcaEnvHandles } from "../kernel/orca-handle.js";
import { DEFAULT_REVIEW_CONFIG, resolveReviewConfig } from "../kernel/policy.js";
import { canInitiateGate, DEFAULT_WORKER_LIVENESS_MARGIN_MS, isRunningCaseFresh } from "../kernel/review-loop.js";

/** How long a running round counts as alive: the timeout of the first folder that has a policy, and a margin. */
export function resolveWorkerLivenessMaxAgeMs(
  dirs: readonly (string | null | undefined)[], env?: Readonly<Record<string, string | undefined>>, explicitTimeoutMinutes?: number,
): number {
  const minutes = explicitTimeoutMinutes ?? readTimeoutMinutes(dirs, env);
  return minutes * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;
}

function readTimeoutMinutes(dirs: readonly (string | null | undefined)[], env?: Readonly<Record<string, string | undefined>>): number {
  for (const dir of dirs) {
    if (!dir || !existsSync(dir)) continue;
    const loaded = loadPolicy(repoRootOr(dir), env ? { env } : undefined);
    if (loaded.ok) return resolveReviewConfig(loaded.policy).timeout_minutes;
  }
  return DEFAULT_REVIEW_CONFIG.timeout_minutes;
}

function repoRootOr(dir: string): string {
  try { return resolveRepoRoot(dir); } catch { return dir; }
}

/** A worker must never start a review or an Oracle session of its own (INV-07). It is known by its environment, or by its terminal in the ledger. */
export function checkGateInitiationWithDb(
  ctx: { readonly cwd: string; readonly env?: NodeJS.ProcessEnv; readonly v1DbPath?: string }, explicitTimeoutMinutes?: number,
): { readonly allowed: true } | { readonly allowed: false; readonly reason: string } {
  const env = ctx.env ?? process.env, dbPath = ctx.v1DbPath ?? defaultV1DbPath();
  const isActiveWorkerTerminal = listOrcaEnvHandles(env).some((terminalHandle) => {
    const active = readRemindDbState(dbPath, { terminalHandle })?.activeWorkerRound;
    return active && isRunningCaseFresh(active.updatedAt || active.startedAt, Date.now(), resolveWorkerLivenessMaxAgeMs([active.worktreePath, ctx.cwd], env, explicitTimeoutMinutes));
  });
  return canInitiateGate(env, { isActiveWorkerTerminal });
}
