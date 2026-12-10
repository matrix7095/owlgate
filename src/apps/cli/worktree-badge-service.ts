import { spawnSync } from "node:child_process";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import { resolveOrcaCliBin } from "../../adapters/orca-cli/index.js";
import {
  computeRestoredWorktreeDisplay, extractUserBaselineFromCurrent, formatDecoratedWorktreeDisplay,
  parseWorktreeBadgeConfig, parseWorktreeBadgeLease, WORKTREE_BADGE_LEASE_PREFIX, WORKTREE_BADGE_SETTING_KEY,
  type WorktreeBadgeConfig, type WorktreeBadgeLease, type WorktreeBadgeStage, type WorktreeBadgeStyle,
} from "../../kernel/worktree-badge.js";
import type { OrcaPort, OrcaWorktreeDisplayInfo } from "../../ports/orca.js";
import type { StorePort } from "../../ports/store.js";

const ACTIVE_LEASE_BUFFER_MS = 5 * 60_000;
const MIN_ACTIVE_LEASE_TTL_MS = 15 * 60_000;
const HUMAN_LEASE_TTL_MS = 24 * 60 * 60_000;
const RECONCILE_GRACE_MS = 10_000;

export function leaseKeyForWorktree(worktreePath: string): string {
  return `${WORKTREE_BADGE_LEASE_PREFIX}${normalizeWorktreePath(worktreePath)}`;
}

export function toStableWorktreeSelector(worktreeId: string | null | undefined, worktreePath: string): string {
  const id = (worktreeId ?? "").trim();
  if (id) {
    if (/^(?:id|path|identity|folder):/.test(id)) return id;
    return `id:${id}`;
  }
  return `path:${worktreePath}`;
}

export function loadWorktreeBadgeConfig(store: StorePort): WorktreeBadgeConfig {
  return parseWorktreeBadgeConfig(store.getSetting(WORKTREE_BADGE_SETTING_KEY));
}

export function saveWorktreeBadgeConfig(
  store: StorePort,
  patch: { readonly enabled?: boolean; readonly style?: WorktreeBadgeStyle },
): WorktreeBadgeConfig {
  const current = loadWorktreeBadgeConfig(store);
  const next: WorktreeBadgeConfig = {
    enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
    style: patch.style !== undefined ? patch.style : current.style,
  };
  store.setSetting(WORKTREE_BADGE_SETTING_KEY, JSON.stringify(next));
  return next;
}

export function listWorktreeBadgeLeases(store: StorePort): readonly { readonly key: string; readonly raw: string; readonly lease: WorktreeBadgeLease }[] {
  const rows = store.listSettingsByPrefix(WORKTREE_BADGE_LEASE_PREFIX);
  const out: { readonly key: string; readonly raw: string; readonly lease: WorktreeBadgeLease }[] = [];
  for (const row of rows) {
    const lease = parseWorktreeBadgeLease(row.value);
    if (lease) out.push({ key: row.key, raw: row.value, lease });
  }
  return out;
}

function shouldReconcileLease(
  store: StorePort,
  lease: WorktreeBadgeLease,
  nowMs: number,
  forceClearAll: boolean,
): boolean {
  if (forceClearAll) return true;
  const expiresMs = Date.parse(lease.expiresAt);
  if (Number.isFinite(expiresMs) && expiresMs <= nowMs) return true;
  const updatedMs = Date.parse(lease.updatedAt);
  if (Number.isFinite(updatedMs) && nowMs - updatedMs < RECONCILE_GRACE_MS) return false;
  const caseRec = store.getCase(lease.caseId);
  if (!caseRec) return true;
  if (lease.stage === "human") {
    if (caseRec.status === "human") return false;
    if (
      lease.validWhileCaseStatus
      && caseRec.status === lease.validWhileCaseStatus
      && (!lease.validWhileCaseUpdatedAt || caseRec.updatedAt === lease.validWhileCaseUpdatedAt)
    ) {
      return false;
    }
    return true;
  }
  return caseRec.status !== "running";
}

export function hasReconcilableWorktreeBadgeLeases(
  store: StorePort,
  opts: { readonly forceClearAll?: boolean; readonly nowMs?: number } = {},
): boolean {
  const allRows = store.listSettingsByPrefix(WORKTREE_BADGE_LEASE_PREFIX);
  if (allRows.length === 0) return false;
  const nowMs = opts.nowMs ?? Date.now();
  const forceClearAll = opts.forceClearAll === true;
  for (const row of allRows) {
    const lease = parseWorktreeBadgeLease(row.value);
    if (!lease || shouldReconcileLease(store, lease, nowMs, forceClearAll)) return true;
  }
  return false;
}

async function restoreWorktreeFromLease(
  orca: OrcaPort,
  lease: WorktreeBadgeLease,
  cwd?: string,
): Promise<boolean> {
  if (!orca.getWorktreeInfo || !orca.setWorktreeDisplay) return false;
  const selector = toStableWorktreeSelector(lease.worktreeId, lease.worktreePath);
  const info = (await orca.getWorktreeInfo(selector, cwd).catch(() => null))
    ?? (await orca.getWorktreeInfo(`path:${lease.worktreePath}`, cwd).catch(() => null));
  if (!info) return false;
  const restore = computeRestoredWorktreeDisplay(info.displayName, lease);
  const targetSelector = toStableWorktreeSelector(info.id, lease.worktreePath);
  if (restore.action === "noop" && !lease.markedUnread) return true;
  return await orca.setWorktreeDisplay({
    worktree: targetSelector,
    ...(restore.action !== "noop" ? { displayName: restore.displayName } : {}),
    ...(lease.markedUnread ? { unread: false } : {}),
    ...(cwd ? { cwd } : {}),
  }).catch(() => false);
}

export async function reconcileWorktreeBadges(
  store: StorePort,
  orca: OrcaPort,
  opts: {
    readonly forceClearAll?: boolean;
    readonly nowMs?: number;
    readonly onlyWorktreePath?: string;
    readonly excludeWorktreePath?: string;
  } = {},
): Promise<number> {
  if (!orca.getWorktreeInfo || !orca.setWorktreeDisplay) return 0;
  const allRows = store.listSettingsByPrefix(WORKTREE_BADGE_LEASE_PREFIX);
  if (allRows.length === 0) return 0;
  const nowMs = opts.nowMs ?? Date.now();
  const forceClearAll = opts.forceClearAll === true;
  const onlyNorm = opts.onlyWorktreePath ? normalizeWorktreePath(opts.onlyWorktreePath) : null;
  const excludeNorm = opts.excludeWorktreePath ? normalizeWorktreePath(opts.excludeWorktreePath) : null;
  let cleared = 0;

  for (const row of allRows) {
    const lease = parseWorktreeBadgeLease(row.value);
    if (!lease) {
      if (store.getSetting(row.key) === row.value) store.deleteSetting(row.key);
      continue;
    }
    const normWt = normalizeWorktreePath(lease.worktreePath);
    if (onlyNorm && normWt !== onlyNorm) continue;
    if (excludeNorm && normWt === excludeNorm) continue;
    if (!shouldReconcileLease(store, lease, nowMs, forceClearAll)) continue;

    // Re-read right before mutating Orca to avoid racing an owner transition (e.g. review -> arbitrate).
    if (store.getSetting(row.key) !== row.value) continue;
    const restored = await restoreWorktreeFromLease(orca, lease, lease.worktreePath).catch(() => false);
    // Retain recovery lease if reading or restoring the worktree title failed.
    if (restored && store.getSetting(row.key) === row.value) {
      store.deleteSetting(row.key);
      cleared += 1;
    }
  }
  return cleared;
}

function readWorktreeInfoSync(selector: string, cwd?: string): OrcaWorktreeDisplayInfo | null {
  const res = spawnSync(resolveOrcaCliBin(), ["worktree", "show", "--worktree", selector, "--json"], {
    encoding: "utf8",
    timeout: 5_000,
    ...(cwd ? { cwd } : {}),
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (res.status !== 0 || !res.stdout?.trim()) return null;
  try {
    const parsed = JSON.parse(res.stdout.trim()) as { ok?: boolean; result?: { worktree?: Record<string, unknown> } & Record<string, unknown> };
    const raw = parsed.ok && parsed.result ? (parsed.result.worktree ?? parsed.result) : null;
    if (!raw || typeof raw !== "object") return null;
    const id = typeof raw["id"] === "string" ? raw["id"].trim() : "";
    const path = typeof raw["path"] === "string" ? raw["path"].trim() : "";
    const displayName = typeof raw["displayName"] === "string" ? raw["displayName"] : "";
    const displayNameMode: "auto" | "fixed" = raw["displayNameMode"] === "auto" ? "auto" : "fixed";
    if (!id && !path) return null;
    return { id: id || `path:${path}`, path, displayName, displayNameMode };
  } catch { return null; }
}

function setWorktreeDisplaySync(selector: string, displayName: string | undefined, unread: boolean | undefined, cwd?: string): boolean {
  const args = ["worktree", "set", "--worktree", selector];
  if (displayName !== undefined) args.push("--display-name", displayName);
  if (unread === true) args.push("--unread");
  else if (unread === false) args.push("--read");
  args.push("--json");
  const res = spawnSync(resolveOrcaCliBin(), args, {
    encoding: "utf8",
    timeout: 5_000,
    ...(cwd ? { cwd } : {}),
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (res.status !== 0) return false;
  try { return Boolean((JSON.parse(res.stdout.trim()) as { ok?: boolean }).ok); } catch { return res.status === 0; }
}

export function reconcileWorktreeBadgesSync(
  store: StorePort,
  opts: { readonly forceClearAll?: boolean; readonly nowMs?: number } = {},
): number {
  const allRows = store.listSettingsByPrefix(WORKTREE_BADGE_LEASE_PREFIX);
  if (allRows.length === 0) return 0;
  const nowMs = opts.nowMs ?? Date.now();
  const forceClearAll = opts.forceClearAll === true;
  let cleared = 0;
  for (const row of allRows) {
    const lease = parseWorktreeBadgeLease(row.value);
    if (!lease) {
      if (store.getSetting(row.key) === row.value) store.deleteSetting(row.key);
      continue;
    }
    if (!shouldReconcileLease(store, lease, nowMs, forceClearAll)) continue;
    if (store.getSetting(row.key) !== row.value) continue;
    const selector = toStableWorktreeSelector(lease.worktreeId, lease.worktreePath);
    const info = readWorktreeInfoSync(selector, lease.worktreePath) ?? readWorktreeInfoSync(`path:${lease.worktreePath}`, lease.worktreePath);
    if (!info) continue;
    const restore = computeRestoredWorktreeDisplay(info.displayName, lease);
    const targetSelector = toStableWorktreeSelector(info.id, lease.worktreePath);
    const restored = (restore.action === "noop" && !lease.markedUnread)
      ? true
      : setWorktreeDisplaySync(targetSelector, restore.action !== "noop" ? restore.displayName : undefined, lease.markedUnread ? false : undefined, lease.worktreePath);
    if (restored && store.getSetting(row.key) === row.value) {
      store.deleteSetting(row.key);
      cleared += 1;
    }
  }
  return cleared;
}

export async function refreshActiveWorktreeBadgesForStyle(
  store: StorePort,
  orca: OrcaPort,
  style: WorktreeBadgeStyle,
  opts: { readonly nowMs?: number } = {},
): Promise<number> {
  if (!orca.getWorktreeInfo || !orca.setWorktreeDisplay) return 0;
  const entries = listWorktreeBadgeLeases(store);
  if (entries.length === 0) return 0;
  const nowMs = opts.nowMs ?? Date.now();
  let updated = 0;

  for (const { key, raw, lease } of entries) {
    if (shouldReconcileLease(store, lease, nowMs, false)) continue;
    if (store.getSetting(key) !== raw) continue;
    const selector = toStableWorktreeSelector(lease.worktreeId, lease.worktreePath);
    const info = (await orca.getWorktreeInfo(selector, lease.worktreePath).catch(() => null))
      ?? (await orca.getWorktreeInfo(`path:${lease.worktreePath}`, lease.worktreePath).catch(() => null));
    if (!info) continue;

    // Preserve any user manual rename made while this lease was active.
    const baseline = extractUserBaselineFromCurrent(info.displayName, info.displayNameMode, lease);
    const { decoratedDisplayName, appliedPrefix } = formatDecoratedWorktreeDisplay(
      baseline.originalDisplayName,
      lease.stage,
      style,
      lease.round,
    );
    if (decoratedDisplayName === info.displayName && baseline.originalDisplayName === lease.originalDisplayName && baseline.originalDisplayNameMode === lease.originalDisplayNameMode) {
      continue;
    }
    if (store.getSetting(key) !== raw) continue;
    const nextLease: WorktreeBadgeLease = {
      ...lease,
      originalDisplayName: baseline.originalDisplayName,
      originalDisplayNameMode: baseline.originalDisplayNameMode,
      decoratedDisplayName,
      appliedPrefix,
      updatedAt: new Date(nowMs).toISOString(),
    };
    const nextRaw = JSON.stringify(nextLease);
    store.setSetting(key, nextRaw);
    const ok = await orca.setWorktreeDisplay({
      worktree: toStableWorktreeSelector(info.id, lease.worktreePath),
      displayName: decoratedDisplayName,
      cwd: lease.worktreePath,
    }).catch(() => false);
    if (ok) {
      updated += 1;
    } else if (store.getSetting(key) === nextRaw) {
      // Revert lease snapshot if the style update write failed so the previous decorated title stays restorable.
      store.setSetting(key, raw);
    }
  }
  return updated;
}

export async function acquireWorktreeBadge(
  store: StorePort,
  orca: OrcaPort,
  input: {
    readonly repoRoot: string;
    readonly worktreePath: string;
    readonly caseId: string;
    readonly stage: WorktreeBadgeStage;
    readonly round: number;
    readonly timeoutMinutes?: number;
    readonly validWhileCaseStatus?: string;
    readonly validWhileCaseUpdatedAt?: string;
    readonly nowMs?: number;
  },
): Promise<boolean> {
  if (!orca.getWorktreeInfo || !orca.setWorktreeDisplay) return false;
  const nowMs = input.nowMs ?? Date.now();
  await reconcileWorktreeBadges(store, orca, {
    nowMs,
    excludeWorktreePath: input.worktreePath,
  }).catch(() => {});

  const config = loadWorktreeBadgeConfig(store);
  if (!config.enabled) return false;

  const key = leaseKeyForWorktree(input.worktreePath);
  const prevRaw = store.getSetting(key);
  const existingLease = parseWorktreeBadgeLease(prevRaw);
  const info = (await orca.getWorktreeInfo("current", input.repoRoot).catch(() => null))
    ?? (await orca.getWorktreeInfo(`path:${input.worktreePath}`, input.repoRoot).catch(() => null));
  if (!info) return false;

  const baseline = extractUserBaselineFromCurrent(info.displayName, info.displayNameMode, existingLease);
  const { decoratedDisplayName, appliedPrefix } = formatDecoratedWorktreeDisplay(
    baseline.originalDisplayName,
    input.stage,
    config.style,
    input.round,
  );
  const ttlMs = input.stage === "human"
    ? HUMAN_LEASE_TTL_MS
    : Math.max(Math.round((input.timeoutMinutes ?? 15) * 60_000), MIN_ACTIVE_LEASE_TTL_MS) + ACTIVE_LEASE_BUFFER_MS;
  const markedUnread = input.stage === "human";

  const nextLease: WorktreeBadgeLease = {
    worktreePath: normalizeWorktreePath(input.worktreePath),
    worktreeId: info.id,
    caseId: input.caseId,
    stage: input.stage,
    round: Math.max(1, Math.floor(input.round || 1)),
    originalDisplayName: baseline.originalDisplayName,
    originalDisplayNameMode: baseline.originalDisplayNameMode,
    decoratedDisplayName,
    appliedPrefix,
    markedUnread,
    ...(input.validWhileCaseStatus ? { validWhileCaseStatus: input.validWhileCaseStatus } : {}),
    ...(input.validWhileCaseUpdatedAt ? { validWhileCaseUpdatedAt: input.validWhileCaseUpdatedAt } : {}),
    updatedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
  };

  // Persist lease BEFORE mutating Orca so crash recovery always has the original displayName & mode.
  const nextRaw = JSON.stringify(nextLease);
  store.setSetting(key, nextRaw);
  const ok = await orca.setWorktreeDisplay({
    worktree: toStableWorktreeSelector(info.id, input.worktreePath),
    displayName: decoratedDisplayName,
    ...(input.stage === "human" ? { unread: true } : {}),
    cwd: input.repoRoot,
  }).catch(() => false);
  if (!ok && store.getSetting(key) === nextRaw) {
    if (prevRaw) store.setSetting(key, prevRaw);
    else store.deleteSetting(key);
  }
  return ok;
}

export async function settleWorktreeBadge(
  store: StorePort,
  orca: OrcaPort,
  input: {
    readonly repoRoot: string;
    readonly worktreePath: string;
    readonly caseId: string;
    readonly outcome: "clear" | "human";
    readonly round?: number;
    readonly validWhileCaseStatus?: string;
    readonly validWhileCaseUpdatedAt?: string;
    readonly nowMs?: number;
  },
): Promise<boolean> {
  if (!orca.getWorktreeInfo || !orca.setWorktreeDisplay) return false;
  if (input.outcome === "human") {
    return acquireWorktreeBadge(store, orca, {
      repoRoot: input.repoRoot,
      worktreePath: input.worktreePath,
      caseId: input.caseId,
      stage: "human",
      round: input.round ?? 1,
      ...(input.validWhileCaseStatus ? { validWhileCaseStatus: input.validWhileCaseStatus } : {}),
      ...(input.validWhileCaseUpdatedAt ? { validWhileCaseUpdatedAt: input.validWhileCaseUpdatedAt } : {}),
      ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {}),
    });
  }
  const key = leaseKeyForWorktree(input.worktreePath);
  const raw = store.getSetting(key);
  const lease = parseWorktreeBadgeLease(raw);
  if (!lease) return false;
  if (lease.caseId !== input.caseId) return false;

  const ok = await restoreWorktreeFromLease(orca, lease, input.repoRoot).catch(() => false);
  // Retain the recovery lease if reading or restoring the worktree title failed.
  if (ok && store.getSetting(key) === raw) {
    store.deleteSetting(key);
  }
  return ok;
}
