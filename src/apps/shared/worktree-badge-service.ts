import { existsSync } from "node:fs";
import { normalizeWorktreePath } from "../../adapters/fs/path.js";
import {
  computeRestoredWorktreeDisplay, extractUserBaselineFromCurrent, formatDecoratedWorktreeDisplay,
  parseWorktreeBadgeConfig, parseWorktreeBadgeLease, resolveOwnedLeasePrefixes,
  WORKTREE_BADGE_LEASE_PREFIX, WORKTREE_BADGE_SETTING_KEY,
  type WorktreeBadgeConfig, type WorktreeBadgeLease, type WorktreeBadgeStage, type WorktreeBadgeStyle,
} from "../../kernel/worktree-badge.js";
import type { OrcaPort, OrcaWorktreeDisplayInfo } from "../../ports/orca.js";
import type { CaseRecord, StorePort } from "../../ports/store.js";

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

type CaseLookupCache = Map<string, CaseRecord | null>;

function getCachedCase(store: StorePort, cache: CaseLookupCache, caseId: string): CaseRecord | null {
  if (cache.has(caseId)) return cache.get(caseId) ?? null;
  const rec = store.getCase(caseId);
  cache.set(caseId, rec);
  return rec;
}

function shouldReconcileLease(
  store: StorePort,
  lease: WorktreeBadgeLease,
  nowMs: number,
  forceClearAll: boolean,
  caseCache: CaseLookupCache,
): boolean {
  if (forceClearAll) return true;
  const expiresMs = Date.parse(lease.expiresAt);
  if (Number.isFinite(expiresMs) && expiresMs <= nowMs) return true;
  const updatedMs = Date.parse(lease.updatedAt);
  if (Number.isFinite(updatedMs) && nowMs - updatedMs < RECONCILE_GRACE_MS) return false;
  const caseRec = getCachedCase(store, caseCache, lease.caseId);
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
  const caseCache: CaseLookupCache = new Map();
  for (const row of allRows) {
    const lease = parseWorktreeBadgeLease(row.value);
    if (!lease || shouldReconcileLease(store, lease, nowMs, forceClearAll, caseCache)) return true;
  }
  return false;
}

async function resolveWorktreeInfo(
  orca: OrcaPort,
  primarySelector: string,
  worktreePath: string,
  cwd?: string,
): Promise<OrcaWorktreeDisplayInfo | null> {
  if (!orca.getWorktreeInfo) return null;
  const direct = await orca.getWorktreeInfo(primarySelector, cwd).catch(() => null);
  if (direct) return direct;
  const pathSelector = `path:${worktreePath}`;
  if (primarySelector === pathSelector) return null;
  return await orca.getWorktreeInfo(pathSelector, cwd).catch(() => null);
}

async function restoreWorktreeFromLease(
  orca: OrcaPort,
  lease: WorktreeBadgeLease,
  cwd?: string,
): Promise<boolean> {
  if (!orca.getWorktreeInfo || !orca.setWorktreeDisplay) return false;
  const selector = toStableWorktreeSelector(lease.worktreeId, lease.worktreePath);
  const info = await resolveWorktreeInfo(orca, selector, lease.worktreePath, cwd);
  if (!info) return !existsSync(lease.worktreePath);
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

function isLeaseUnchanged(store: StorePort, key: string, expectedRaw: string): boolean {
  return store.getSetting(key) === expectedRaw;
}

function deleteLeaseIfUnchanged(store: StorePort, key: string, expectedRaw: string): boolean {
  if (!isLeaseUnchanged(store, key, expectedRaw)) return false;
  store.deleteSetting(key);
  return true;
}

function stripFallbackAppliedPrefixes(lease: WorktreeBadgeLease): WorktreeBadgeLease {
  if (!lease.fallbackAppliedPrefixes?.length) return lease;
  const { fallbackAppliedPrefixes: _dropped, ...clean } = lease;
  return clean;
}

function buildPreApplyLease(
  nextLease: WorktreeBadgeLease,
  prevLease: WorktreeBadgeLease | null,
): WorktreeBadgeLease {
  if (!prevLease) return nextLease;
  const fallbacks = resolveOwnedLeasePrefixes(prevLease).filter((prefix) => prefix !== nextLease.appliedPrefix);
  if (fallbacks.length === 0) return nextLease;
  return { ...nextLease, fallbackAppliedPrefixes: fallbacks };
}

async function persistLeaseAndApply(
  store: StorePort,
  key: string,
  opts: {
    readonly nextLease: WorktreeBadgeLease;
    readonly prevLease: WorktreeBadgeLease | null;
    readonly rollbackRaw: string | null;
    readonly beforeInfo: OrcaWorktreeDisplayInfo;
    readonly apply: () => Promise<boolean>;
    readonly verifyCurrent: () => Promise<OrcaWorktreeDisplayInfo | null>;
  },
): Promise<boolean> {
  const cleanLease = stripFallbackAppliedPrefixes(opts.nextLease);
  const preApplyLease = buildPreApplyLease(cleanLease, opts.prevLease);
  const preApplyRaw = JSON.stringify(preApplyLease);
  const cleanRaw = preApplyLease === cleanLease ? preApplyRaw : JSON.stringify(cleanLease);
  store.setSetting(key, preApplyRaw);
  const ok = await opts.apply().catch(() => false);
  if (ok) {
    if (cleanRaw !== preApplyRaw && isLeaseUnchanged(store, key, preApplyRaw)) {
      store.setSetting(key, cleanRaw);
    }
    return true;
  }
  if (!isLeaseUnchanged(store, key, preApplyRaw)) return false;

  const currentInfo = await opts.verifyCurrent().catch(() => null);
  if (!currentInfo || !isLeaseUnchanged(store, key, preApplyRaw)) return false;

  const targetDisplay = opts.nextLease.decoratedDisplayName;
  const targetUnreadApplied = !opts.nextLease.markedUnread || currentInfo.isUnread === true;
  const landed = currentInfo.displayName === targetDisplay
    && (opts.beforeInfo.displayName !== targetDisplay || targetUnreadApplied);
  if (landed) {
    if (cleanRaw !== preApplyRaw) store.setSetting(key, cleanRaw);
    return true;
  }

  const unchanged = currentInfo.displayName === opts.beforeInfo.displayName
    && (!opts.nextLease.markedUnread || currentInfo.isUnread === opts.beforeInfo.isUnread);
  if (unchanged) {
    if (opts.rollbackRaw !== null) store.setSetting(key, opts.rollbackRaw);
    else store.deleteSetting(key);
  }
  return false;
}

export interface ReconcileWorktreeBadgesOptions {
  readonly forceClearAll?: boolean;
  readonly nowMs?: number;
  readonly onlyWorktreePath?: string;
  readonly excludeWorktreePath?: string;
}

export async function reconcileWorktreeBadgesIfNeeded(
  store: StorePort,
  resolveOrca: () => OrcaPort,
  opts: ReconcileWorktreeBadgesOptions = {},
): Promise<number> {
  const allRows = store.listSettingsByPrefix(WORKTREE_BADGE_LEASE_PREFIX);
  if (allRows.length === 0) return 0;
  const nowMs = opts.nowMs ?? Date.now();
  const forceClearAll = opts.forceClearAll === true;
  const onlyNorm = opts.onlyWorktreePath ? normalizeWorktreePath(opts.onlyWorktreePath) : null;
  const excludeNorm = opts.excludeWorktreePath ? normalizeWorktreePath(opts.excludeWorktreePath) : null;
  const caseCache: CaseLookupCache = new Map();
  const corruptRows: { readonly key: string; readonly raw: string }[] = [];
  const candidates: { readonly key: string; readonly raw: string; readonly lease: WorktreeBadgeLease }[] = [];

  for (const row of allRows) {
    const lease = parseWorktreeBadgeLease(row.value);
    if (!lease) {
      corruptRows.push({ key: row.key, raw: row.value });
      continue;
    }
    const normWt = normalizeWorktreePath(lease.worktreePath);
    if (onlyNorm && normWt !== onlyNorm) continue;
    if (excludeNorm && normWt === excludeNorm) continue;
    if (!shouldReconcileLease(store, lease, nowMs, forceClearAll, caseCache)) continue;
    candidates.push({ key: row.key, raw: row.value, lease });
  }

  for (const row of corruptRows) {
    deleteLeaseIfUnchanged(store, row.key, row.raw);
  }
  if (candidates.length === 0) return 0;

  const orca = resolveOrca();
  if (!orca.getWorktreeInfo || !orca.setWorktreeDisplay) return 0;
  let cleared = 0;
  for (const { key, raw, lease } of candidates) {
    if (!isLeaseUnchanged(store, key, raw)) continue;
    const restored = await restoreWorktreeFromLease(orca, lease, lease.worktreePath).catch(() => false);
    if (restored && deleteLeaseIfUnchanged(store, key, raw)) {
      cleared += 1;
    }
  }
  return cleared;
}

export async function reconcileWorktreeBadges(
  store: StorePort,
  orca: OrcaPort,
  opts: ReconcileWorktreeBadgesOptions = {},
): Promise<number> {
  if (!orca.getWorktreeInfo || !orca.setWorktreeDisplay) return 0;
  return reconcileWorktreeBadgesIfNeeded(store, () => orca, opts);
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
  const caseCache: CaseLookupCache = new Map();
  let updated = 0;

  for (const { key, raw, lease } of entries) {
    if (shouldReconcileLease(store, lease, nowMs, false, caseCache)) continue;
    if (!isLeaseUnchanged(store, key, raw)) continue;
    const selector = toStableWorktreeSelector(lease.worktreeId, lease.worktreePath);
    const info = await resolveWorktreeInfo(orca, selector, lease.worktreePath, lease.worktreePath);
    if (!info) continue;

    const baseline = extractUserBaselineFromCurrent(info.displayName, info.displayNameMode, lease);
    const { decoratedDisplayName, appliedPrefix } = formatDecoratedWorktreeDisplay(
      baseline.originalDisplayName,
      lease.stage,
      style,
      lease.round,
    );
    if (decoratedDisplayName === info.displayName && baseline.originalDisplayName === lease.originalDisplayName && baseline.originalDisplayNameMode === lease.originalDisplayNameMode) {
      const leaseNeedsReconcile = Boolean(lease.fallbackAppliedPrefixes?.length)
        || lease.decoratedDisplayName !== decoratedDisplayName
        || lease.appliedPrefix !== appliedPrefix;
      if (leaseNeedsReconcile && isLeaseUnchanged(store, key, raw)) {
        const reconciledLease: WorktreeBadgeLease = {
          ...stripFallbackAppliedPrefixes(lease),
          decoratedDisplayName,
          appliedPrefix,
          updatedAt: new Date(nowMs).toISOString(),
        };
        store.setSetting(key, JSON.stringify(reconciledLease));
      }
      continue;
    }
    if (!isLeaseUnchanged(store, key, raw)) continue;
    const nextLease: WorktreeBadgeLease = {
      ...stripFallbackAppliedPrefixes(lease),
      originalDisplayName: baseline.originalDisplayName,
      originalDisplayNameMode: baseline.originalDisplayNameMode,
      decoratedDisplayName,
      appliedPrefix,
      updatedAt: new Date(nowMs).toISOString(),
    };
    const targetSelector = toStableWorktreeSelector(info.id, lease.worktreePath);
    const ok = await persistLeaseAndApply(store, key, {
      nextLease,
      prevLease: lease,
      rollbackRaw: raw,
      beforeInfo: info,
      apply: () =>
        orca.setWorktreeDisplay!({
          worktree: targetSelector,
          displayName: decoratedDisplayName,
          cwd: lease.worktreePath,
        }),
      verifyCurrent: () => orca.getWorktreeInfo!(targetSelector, lease.worktreePath),
    });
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
  const info = await resolveWorktreeInfo(orca, "current", input.worktreePath, input.repoRoot);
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

  const targetSelector = toStableWorktreeSelector(info.id, input.worktreePath);
  return persistLeaseAndApply(store, key, {
    nextLease,
    prevLease: existingLease,
    rollbackRaw: prevRaw || null,
    beforeInfo: info,
    apply: () =>
      orca.setWorktreeDisplay!({
        worktree: targetSelector,
        displayName: decoratedDisplayName,
        ...(input.stage === "human" ? { unread: true } : {}),
        cwd: input.repoRoot,
      }),
    verifyCurrent: () => orca.getWorktreeInfo!(targetSelector, input.repoRoot),
  });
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
  if (ok && raw !== null) {
    deleteLeaseIfUnchanged(store, key, raw);
  }
  return ok;
}
