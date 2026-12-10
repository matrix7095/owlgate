import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import {
  applyWorktreeBadgePrefix, computeRestoredWorktreeDisplay, parseWorktreeBadgeConfig, parseWorktreeBadgeLease,
  stripManagedWorktreeBadgePrefix, WORKTREE_BADGE_LEASE_PREFIX, WORKTREE_BADGE_SETTING_KEY,
  type WorktreeBadgeConfig, type WorktreeBadgeLease, type WorktreeBadgeStage, type WorktreeBadgeStyle,
} from "../../kernel/worktree-badge.js";
import type { OrcaPort } from "../../ports/orca.js";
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
  if (lease.stage === "human") return caseRec.status !== "human";
  return caseRec.status !== "running";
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
  const ok = await orca.setWorktreeDisplay({
    worktree: targetSelector,
    ...(restore.action !== "noop" ? { displayName: restore.displayName } : {}),
    ...(lease.markedUnread ? { unread: false } : {}),
    ...(cwd ? { cwd } : {}),
  }).catch(() => false);
  return ok;
}

export async function reconcileWorktreeBadges(
  store: StorePort,
  orca: OrcaPort,
  opts: {
    readonly forceClearAll?: boolean;
    readonly nowMs?: number;
    readonly onlyWorktreePath?: string;
    readonly excludeWorktreePath?: string;
    readonly isFake?: boolean;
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
    await restoreWorktreeFromLease(orca, lease, lease.worktreePath).catch(() => false);
    // Re-read right before deleting the lease row so concurrent updates are never clobbered.
    if (store.getSetting(row.key) === row.value) {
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
  opts: { readonly isFake?: boolean; readonly nowMs?: number } = {},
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
    const cleanBase = stripManagedWorktreeBadgePrefix(info.displayName) || lease.originalDisplayName;
    const nextDecorated = applyWorktreeBadgePrefix(cleanBase, lease.stage, style, lease.round);
    if (nextDecorated === info.displayName) continue;
    if (store.getSetting(key) !== raw) continue;
    const nextLease: WorktreeBadgeLease = {
      ...lease,
      decoratedDisplayName: nextDecorated,
      updatedAt: new Date(nowMs).toISOString(),
    };
    store.setSetting(key, JSON.stringify(nextLease));
    const ok = await orca.setWorktreeDisplay({
      worktree: toStableWorktreeSelector(info.id, lease.worktreePath),
      displayName: nextDecorated,
      cwd: lease.worktreePath,
    }).catch(() => false);
    if (ok) updated += 1;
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
    readonly isFake?: boolean;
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
  const existingLease = parseWorktreeBadgeLease(store.getSetting(key));
  const info = (await orca.getWorktreeInfo("current", input.repoRoot).catch(() => null))
    ?? (await orca.getWorktreeInfo(`path:${input.worktreePath}`, input.repoRoot).catch(() => null));
  if (!info) return false;

  const cleanCurrent = stripManagedWorktreeBadgePrefix(info.displayName);
  const preserveOriginal = Boolean(existingLease && info.displayName === existingLease.decoratedDisplayName);
  const originalDisplayName = preserveOriginal ? existingLease!.originalDisplayName : cleanCurrent;
  const originalDisplayNameMode = preserveOriginal ? existingLease!.originalDisplayNameMode : info.displayNameMode;
  const decoratedDisplayName = applyWorktreeBadgePrefix(originalDisplayName, input.stage, config.style, input.round);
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
    originalDisplayName,
    originalDisplayNameMode,
    decoratedDisplayName,
    markedUnread,
    updatedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
  };

  // Persist lease BEFORE mutating Orca so crash recovery always has the original displayName & mode.
  store.setSetting(key, JSON.stringify(nextLease));
  const ok = await orca.setWorktreeDisplay({
    worktree: toStableWorktreeSelector(info.id, input.worktreePath),
    displayName: decoratedDisplayName,
    ...(input.stage === "human" ? { unread: true } : {}),
    cwd: input.repoRoot,
  }).catch(() => false);
  if (!ok && !existingLease && store.getSetting(key) === JSON.stringify(nextLease)) {
    store.deleteSetting(key);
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
    readonly isFake?: boolean;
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
      ...(input.nowMs !== undefined ? { nowMs: input.nowMs } : {}),
    });
  }
  const key = leaseKeyForWorktree(input.worktreePath);
  const raw = store.getSetting(key);
  const lease = parseWorktreeBadgeLease(raw);
  if (!lease) return false;
  if (lease.caseId !== input.caseId) return false;

  const ok = await restoreWorktreeFromLease(orca, lease, input.repoRoot).catch(() => false);
  if (store.getSetting(key) === raw) {
    store.deleteSetting(key);
  }
  return ok;
}
