import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { clearStatusForwards } from "./status-forward.js";
import { isPanelStatus } from "../../shared/panel-status.js";
import { callHost } from "../host-rpc.js";
import type {
  CachedHostList, CliHostsRes, CoalescedReadOnlyEntry, EnvCommandPriority, EnvQueueState, HostApiBridge,
  HostApiProjectRow, HostApiSyncTerminalHandle, HostApiWorkspaceRow, InFlightSyncTerminal, NoPairedCache,
  PersistedEnvWorktree, RepoOptionView, StatusSession, SyncTerminalHandle,
} from "./types.js";
import { SYNC_TERMINAL_IDLE_MS } from "./types.js";

export const resolvePluginRoot = (): string => {
  const c = fileURLToPath(import.meta.url);
  return c.endsWith(".ts") ? resolve(dirname(c), "..", "..", "..", "..") : resolve(dirname(c), "..");
};

export const envState: {
  cacheEpoch: number;
  hostApiWorkspaceCacheEpoch: number;
  syncTerminalEpoch: number;
  syncTransportDeactivated: boolean;
  cliHostsCache: { readonly atMs: number; readonly stamp: string | null; readonly epoch: number; readonly result: CliHostsRes } | null;
  nextCoalesceObjId: number;
  pluginVersion: string;
} = {
  cacheEpoch: 0,
  hostApiWorkspaceCacheEpoch: 0,
  syncTerminalEpoch: 0,
  syncTransportDeactivated: false,
  cliHostsCache: null,
  nextCoalesceObjId: 1,
  pluginVersion: "",
};

export function setRuntimePluginVersion(version: string): void {
  envState.pluginVersion = version;
}

export function getRuntimePluginVersion(): string {
  if (envState.pluginVersion) return envState.pluginVersion;
  try {
    const manifestPath = join(resolvePluginRoot(), "orca-plugin.json");
    if (existsSync(manifestPath)) {
      const parsed: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (parsed && typeof parsed === "object" && "version" in parsed && typeof parsed.version === "string" && parsed.version.trim()) {
        envState.pluginVersion = parsed.version.trim();
        return envState.pluginVersion;
      }
    }
  } catch {}
  return envState.pluginVersion;
}

export const envWorktreeCache = new Map<string, PersistedEnvWorktree>();
export const envProjectSetupsCache = new Map<string, { readonly repos: readonly RepoOptionView[]; readonly hiddenPaths: readonly string[]; readonly ambiguousNames: readonly string[]; readonly fromWorkspaceFallback: boolean; readonly stamp: string | null }>();
export const envReposStale = new Set<string>();
export const hostApiWorkspaceCache = new WeakMap<HostApiBridge, CachedHostList<HostApiWorkspaceRow>>();
export const hostApiNoPairedWorkspaces: NoPairedCache = new WeakMap();
export const hostApiProjectCache = new WeakMap<HostApiBridge, CachedHostList<HostApiProjectRow>>();
export const hostApiNoPairedProjects: NoPairedCache = new WeakMap();
export const hostApiSendTextUnsupported = new WeakSet<HostApiBridge>();
export const envSyncTerminals = new Map<string, SyncTerminalHandle>();
export const hostApiSyncTerminals = new Map<string, HostApiSyncTerminalHandle>();
export const envStatusTerminals = new Map<string, SyncTerminalHandle>();
export const hostStatusTerminals = new Map<string, HostApiSyncTerminalHandle>();
export const statusSessions = new Map<string, StatusSession>();
const syncIdleTimers = new Map<string, ReturnType<typeof setTimeout>>();
export const statusCapabilities = new Map<string, { identity: string; retryAt: number }>();
export const inFlightSyncTerminals = new Map<string, InFlightSyncTerminal>();
export const inFlightHostApiTerminals = new Map<string, { readonly terminalId: string; readonly hostApi: HostApiBridge }>();
export const inFlightCreatePromises = new Set<Promise<void>>();
export const inFlightClosePromises = new Set<Promise<void>>();
export const envCommandQueues = new Map<string, EnvQueueState>();
export const sweptOrphanEpochs = new Map<string, number>();
export const activeExecControllers = new Set<{ readonly controller: AbortController; readonly epoch: number }>();
export const inFlightReadOnlyEnvCommands = new Map<string, CoalescedReadOnlyEntry>();
const coalesceObjIds = new WeakMap<object, number>();

export const coalesceObjKey = (obj: object | undefined): string => {
  if (!obj) return "0";
  let id = coalesceObjIds.get(obj);
  if (!id) { id = envState.nextCoalesceObjId++; coalesceObjIds.set(obj, id); }
  return String(id);
};

export const clearReadOnlyCoalesceForEnv = (envName: string): void => {
  for (const [k, entry] of inFlightReadOnlyEnvCommands) if (entry.envName === envName) inFlightReadOnlyEnvCommands.delete(k);
};

export function computePollSleepMs(attempt: number, elapsedMs: number, baseIntervalMs: number): number {
  if (baseIntervalMs <= 0) return 0;
  if (baseIntervalMs < 100) return baseIntervalMs;
  if (attempt <= 0) return Math.min(80, baseIntervalMs);
  if (attempt === 1) return Math.min(150, baseIntervalMs);
  if (elapsedMs < 1_100) return 300;
  if (elapsedMs < 3_500) return 600;
  return 1_000;
}

export const sleep = (ms: number, opts?: { readonly unref?: boolean }): Promise<void> =>
  new Promise((r) => { const t = setTimeout(r, ms); if (opts?.unref) t.unref?.(); });
export const pathSegments = (p: string): string[] => p.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
export const normalizeWinPath = (p: string): string => p.replace(/[\\/]+/g, "\\").replace(/\\$/, "").toLowerCase();
export const trimOpt = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
export const isSyncAborted = (startEpoch: number): boolean => envState.syncTransportDeactivated || envState.syncTerminalEpoch !== startEpoch;
export const subTermArgs = (op: string, envName: string, handle: string, ...extra: string[]): string[] => ["terminal", op, "--environment", envName, "--terminal", handle, ...extra];
export const nestedWorktreeParent = (p: string): string => { const parts = pathSegments(p); const gp = parts.length >= 3 ? parts[parts.length - 3]!.toLowerCase() : ""; return gp === "workspaces" || gp === "worktrees" ? (parts[parts.length - 2] ?? "") : ""; };
export const trackClose = (p: Promise<unknown>): Promise<void> => { const s = p.then(() => undefined, () => undefined); inFlightClosePromises.add(s); void s.finally(() => inFlightClosePromises.delete(s)); return s; };
export const trackCreate = <T,>(p: Promise<T>): Promise<T> => { const s = p.then(() => undefined, () => undefined); inFlightCreatePromises.add(s); return p.finally(() => inFlightCreatePromises.delete(s)); };

export async function withCallTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  const ms = Math.max(50, Math.round(timeoutMs));
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        timer.unref?.();
      }),
    ]);
  } finally { if (timer !== null) clearTimeout(timer); }
}

export function activateSyncTerminals(): void { envState.syncTransportDeactivated = false; }

export async function clearSyncTerminals(opts: { readonly close?: boolean; readonly deactivate?: boolean; readonly timeoutMs?: number } = {}): Promise<void> {
  const prevEpoch = envState.syncTerminalEpoch;
  envState.syncTerminalEpoch += 1;
  clearStatusForwards();
  inFlightReadOnlyEnvCommands.clear();
  for (const session of statusSessions.values()) clearTimeout(session.expiry);
  statusSessions.clear();
  for (const timer of syncIdleTimers.values()) clearTimeout(timer);
  syncIdleTimers.clear();
  if (opts.deactivate) {
    envState.syncTransportDeactivated = true;
    for (const entry of activeExecControllers) if (entry.epoch <= prevEpoch) entry.controller.abort();
  }
  const closeTimeoutMs = opts.timeoutMs ?? (opts.deactivate ? 1_800 : 6_000);
  const deadline = Date.now() + closeTimeoutMs;
  const remaining = () => Math.max(50, deadline - Date.now());
  if (inFlightCreatePromises.size > 0) {
    const budget = opts.deactivate ? Math.min(Math.max(50, Math.floor(closeTimeoutMs / 2)), remaining()) : remaining();
    await withCallTimeout(Promise.all([...inFlightCreatePromises]), budget, "inFlightCreatePromises").catch(() => {});
  }
  const targets = new Map<string, InFlightSyncTerminal>(inFlightSyncTerminals);
  for (const [envName, h] of [...envSyncTerminals, ...envStatusTerminals]) targets.set(h.handle, { envName, handle: h.handle, orcaBin: h.orcaBin, runJson: h.runJson });
  const hostTargets = new Map<string, { readonly terminalId: string; readonly hostApi: HostApiBridge }>(inFlightHostApiTerminals);
  for (const h of [...hostApiSyncTerminals.values(), ...hostStatusTerminals.values()]) hostTargets.set(h.terminalId, { terminalId: h.terminalId, hostApi: h.hostApi });
  envStatusTerminals.clear(); hostStatusTerminals.clear(); statusCapabilities.clear();
  envSyncTerminals.clear(); hostApiSyncTerminals.clear(); inFlightSyncTerminals.clear(); inFlightHostApiTerminals.clear(); sweptOrphanEpochs.clear();
  if (opts.close !== false) {
    const closeBudget = remaining();
    await withCallTimeout(Promise.all([
      ...[...targets.values()].map((t) => t.runJson(t.orcaBin, subTermArgs("close", t.envName, t.handle), closeBudget).catch(() => {})),
      ...[...hostTargets.values()].map((t) => withCallTimeout(callHost(t.hostApi, "terminal.close", { terminalId: t.terminalId }), closeBudget, "terminal.close").catch(() => {})),
      ...[...inFlightClosePromises],
    ]), closeBudget, "clearSyncTerminals").catch(() => {});
  }
}

export function closeTerminals(envName: string, cli: Map<string, SyncTerminalHandle>, host: Map<string, HostApiSyncTerminalHandle>): void {
  const h = cli.get(envName);
  if (h) { cli.delete(envName); trackClose(h.runJson(h.orcaBin, subTermArgs("close", envName, h.handle), 6_000)); }
  const hh = host.get(envName);
  if (hh) { host.delete(envName); trackClose(withCallTimeout(callHost(hh.hostApi, "terminal.close", { terminalId: hh.terminalId }), 6_000, "terminal.close")); }
}

export function closeStatusSession(envName: string): void {
  clearTimeout(statusSessions.get(envName)?.expiry);
  statusSessions.delete(envName);
  closeTerminals(envName, envStatusTerminals, hostStatusTerminals);
}

export function closeSyncTerminalForEnv(envName: string): void {
  closeStatusSession(envName);
  statusCapabilities.delete(envName);
  clearTimeout(syncIdleTimers.get(envName));
  syncIdleTimers.delete(envName);
  closeTerminals(envName, envSyncTerminals, hostApiSyncTerminals);
}

export function touchSyncTerminalIdle(envName: string): void {
  clearTimeout(syncIdleTimers.get(envName));
  const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
    if (syncIdleTimers.get(envName) !== timer) return;
    if (envCommandQueues.get(envName)?.running) { touchSyncTerminalIdle(envName); return; }
    syncIdleTimers.delete(envName);
    closeTerminals(envName, envSyncTerminals, hostApiSyncTerminals);
  }, SYNC_TERMINAL_IDLE_MS);
  timer.unref?.();
  syncIdleTimers.set(envName, timer);
}

export function invalidateHostApiWorkspaceCache(): void { envState.hostApiWorkspaceCacheEpoch += 1; }
export function clearOrcaEnvCaches(): void {
  envState.cacheEpoch += 1;
  envState.hostApiWorkspaceCacheEpoch += 1;
  envState.cliHostsCache = null;
  envWorktreeCache.clear();
  envProjectSetupsCache.clear();
  envReposStale.clear();
  inFlightReadOnlyEnvCommands.clear();
}
export function invalidatePairedEnvRepos(envName?: string): void {
  envState.hostApiWorkspaceCacheEpoch += 1;
  if (envName) envReposStale.add(envName);
  else { for (const k of envWorktreeCache.keys()) envReposStale.add(k); for (const k of envProjectSetupsCache.keys()) envReposStale.add(k); }
}

export function classifyRemoteCommandPriority(args: readonly string[]): EnvCommandPriority {
  if (isPanelStatus(args)) return "low";
  const [cmd = "", sub = ""] = args;
  if (cmd === "quotas") return "low";
  if (cmd === "policy" && sub === "test") return "low";
  if (cmd === "guidance" && (sub === "" || sub === "status")) return "low";
  if (cmd === "config" && sub === "path") return "low";
  return "high";
}

export function enqueueEnvCommand<T>(
  envName: string,
  fn: () => Promise<T>,
  priority: EnvCommandPriority = "high",
  opts: { readonly isReadOnly?: boolean } = {},
): Promise<T> {
  if (!opts.isReadOnly) clearReadOnlyCoalesceForEnv(envName);
  let state = envCommandQueues.get(envName);
  if (!state) {
    state = { running: false, high: [], low: [] };
    envCommandQueues.set(envName, state);
  }
  const q = state;
  const pump = () => {
    if (q.running) return;
    const nextJob = q.high.shift() ?? q.low.shift();
    if (!nextJob) {
      if (envCommandQueues.get(envName) === q) envCommandQueues.delete(envName);
      return;
    }
    q.running = true;
    nextJob();
  };
  return new Promise<T>((resolvePromise, reject) => {
    const runJob = () => {
      Promise.resolve()
        .then(fn)
        .then(resolvePromise, reject)
        .finally(() => {
          q.running = false;
          pump();
        });
    };
    (priority === "low" ? q.low : q.high).push(runJob);
    pump();
  });
}
