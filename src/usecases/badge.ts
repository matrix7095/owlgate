import { existsSync } from "node:fs";
import { normalizeWorktreePath } from "../adapters/fs/path.js";
import {
  computeRestoredWorktreeDisplay, extractUserBaselineFromCurrent, formatDecoratedWorktreeDisplay, parseWorktreeBadgeConfig, parseWorktreeBadgeLease, resolveOwnedLeasePrefixes,
  WORKTREE_BADGE_LEASE_PREFIX, WORKTREE_BADGE_SETTING_KEY, type WorktreeBadgeConfig, type WorktreeBadgeLease, type WorktreeBadgeStage, type WorktreeBadgeStyle,
} from "../kernel/worktree-badge.js";
import type { OrcaPort, OrcaWorktreeDisplayInfo } from "../ports/orca.js";
import type { CaseRecord, StorePort } from "../ports/store.js";

/**
 * The icon before a worktree's name in Orca while a case runs there or waits for the owner. A lease in the ledger holds the name that the
 * user gave. It is written before Orca is asked to change the name, so that no failure leaves an icon that nobody can remove. Each write
 * first checks that the lease is still the one that was read, because another process can work on the same worktree.
 */
const LEASE_BUFFER_MS = 5 * 60_000, MIN_LEASE_MS = 15 * 60_000, HUMAN_LEASE_MS = 24 * 60 * 60_000;
/** A lease this young can belong to a case that is just starting. */
const GRACE_MS = 10_000;

/** An Orca that can show names. Older ones cannot. */
type NamingOrca = OrcaPort & Required<Pick<OrcaPort, "getWorktreeInfo" | "setWorktreeDisplay">>;
interface LeaseRow { readonly key: string; readonly raw: string; readonly lease: WorktreeBadgeLease }
const canName = (orca: OrcaPort): orca is NamingOrca => Boolean(orca.getWorktreeInfo && orca.setWorktreeDisplay);

export const leaseKeyForWorktree = (worktreePath: string): string => `${WORKTREE_BADGE_LEASE_PREFIX}${normalizeWorktreePath(worktreePath)}`;
export function toStableWorktreeSelector(worktreeId: string | null | undefined, worktreePath: string): string {
  const id = worktreeId?.trim();
  return !id ? `path:${worktreePath}` : /^(?:id|path|identity|folder):/.test(id) ? id : `id:${id}`;
}

export const loadWorktreeBadgeConfig = (store: StorePort): WorktreeBadgeConfig => parseWorktreeBadgeConfig(store.getSetting(WORKTREE_BADGE_SETTING_KEY));
export function saveWorktreeBadgeConfig(store: StorePort, patch: { readonly enabled?: boolean; readonly style?: WorktreeBadgeStyle }): WorktreeBadgeConfig {
  const { enabled, style } = loadWorktreeBadgeConfig(store), next = { enabled: patch.enabled ?? enabled, style: patch.style ?? style };
  store.setSetting(WORKTREE_BADGE_SETTING_KEY, JSON.stringify(next));
  return next;
}

function readLeases(store: StorePort): { readonly leases: readonly LeaseRow[]; readonly corrupt: readonly Omit<LeaseRow, "lease">[] } {
  const rows = store.listSettingsByPrefix(WORKTREE_BADGE_LEASE_PREFIX).map(({ key, value: raw }) => ({ key, raw, lease: parseWorktreeBadgeLease(raw) }));
  return { leases: rows.flatMap(({ key, raw, lease }) => (lease ? [{ key, raw, lease }] : [])), corrupt: rows.filter((row) => !row.lease) };
}
export const listWorktreeBadgeLeases = (store: StorePort): readonly LeaseRow[] => readLeases(store).leases;

const isUnchanged = (store: StorePort, key: string, raw: string): boolean => store.getSetting(key) === raw;
function deleteIfUnchanged(store: StorePort, { key, raw }: Omit<LeaseRow, "lease">): boolean {
  if (!isUnchanged(store, key, raw)) return false;
  store.deleteSetting(key);
  return true;
}

/** Tells whether a lease outlived the case it stands for. Reads each case once. */
function leaseJudge(store: StorePort, nowMs: number): (lease: WorktreeBadgeLease) => boolean {
  const cases = new Map<string, CaseRecord | null>();
  const readCase = (id: string): CaseRecord | null => {
    if (!cases.has(id)) cases.set(id, store.getCase(id));
    return cases.get(id) ?? null;
  };
  return ({ caseId, stage, expiresAt, updatedAt, validWhileCaseStatus, validWhileCaseUpdatedAt }) => {
    if (Date.parse(expiresAt) <= nowMs) return true;
    if (nowMs - Date.parse(updatedAt) < GRACE_MS) return false;
    const found = readCase(caseId);
    if (!found) return true;
    if (stage !== "human") return found.status !== "running";
    const stillValid = Boolean(validWhileCaseStatus) && found.status === validWhileCaseStatus && (!validWhileCaseUpdatedAt || found.updatedAt === validWhileCaseUpdatedAt);
    return found.status !== "human" && !stillValid;
  };
}

export function hasReconcilableWorktreeBadgeLeases(store: StorePort, opts: { readonly forceClearAll?: boolean; readonly nowMs?: number } = {}): boolean {
  const { leases, corrupt } = readLeases(store), isOver = leaseJudge(store, opts.nowMs ?? Date.now());
  return corrupt.length > 0 || leases.some(({ lease }) => opts.forceClearAll === true || isOver(lease));
}

async function readWorktree(orca: NamingOrca, selector: string, worktreePath: string, cwd: string): Promise<OrcaWorktreeDisplayInfo | null> {
  const byPath = `path:${worktreePath}`, found = await orca.getWorktreeInfo(selector, cwd).catch(() => null);
  return found ?? (selector === byPath ? null : await orca.getWorktreeInfo(byPath, cwd).catch(() => null));
}
const readLeased = (orca: NamingOrca, lease: WorktreeBadgeLease, cwd: string) => readWorktree(orca, toStableWorktreeSelector(lease.worktreeId, lease.worktreePath), lease.worktreePath, cwd);

/** Gives the worktree its name back. True when nothing of the lease is left to undo. */
async function restoreName(orca: NamingOrca, lease: WorktreeBadgeLease, cwd: string): Promise<boolean> {
  const info = await readLeased(orca, lease, cwd);
  if (!info) return !existsSync(lease.worktreePath);
  const restore = computeRestoredWorktreeDisplay(info.displayName, lease), isNamed = restore.action === "noop";
  if (isNamed && !lease.markedUnread) return true;
  return orca.setWorktreeDisplay({
    worktree: toStableWorktreeSelector(info.id, lease.worktreePath), cwd, ...(isNamed ? {} : { displayName: restore.displayName }), ...(lease.markedUnread ? { unread: false } : {}),
  }).catch(() => false);
}

export interface ReconcileWorktreeBadgesOptions { readonly forceClearAll?: boolean; readonly nowMs?: number; readonly onlyWorktreePath?: string; readonly excludeWorktreePath?: string }

/** Removes the icons of cases that ended without doing so. Orca is resolved only when there is something to remove. */
export async function reconcileWorktreeBadgesIfNeeded(store: StorePort, resolveOrca: () => OrcaPort, opts: ReconcileWorktreeBadgesOptions = {}): Promise<number> {
  const { leases, corrupt } = readLeases(store), isOver = leaseJudge(store, opts.nowMs ?? Date.now());
  const only = opts.onlyWorktreePath && normalizeWorktreePath(opts.onlyWorktreePath), except = opts.excludeWorktreePath && normalizeWorktreePath(opts.excludeWorktreePath);
  const over = leases.filter(({ lease }) => {
    const path = normalizeWorktreePath(lease.worktreePath);
    return (!only || path === only) && (!except || path !== except) && (opts.forceClearAll === true || isOver(lease));
  });
  for (const row of corrupt) deleteIfUnchanged(store, row);
  const orca = over.length > 0 ? resolveOrca() : null;
  if (!orca || !canName(orca)) return 0;
  let cleared = 0;
  for (const row of over) {
    if (!isUnchanged(store, row.key, row.raw)) continue;
    if (await restoreName(orca, row.lease, row.lease.worktreePath).catch(() => false) && deleteIfUnchanged(store, row)) cleared += 1;
  }
  return cleared;
}

export const reconcileWorktreeBadges = async (store: StorePort, orca: OrcaPort, opts: ReconcileWorktreeBadgesOptions = {}): Promise<number> =>
  (canName(orca) ? reconcileWorktreeBadgesIfNeeded(store, () => orca, opts) : 0);

function withoutFallbacks({ fallbackAppliedPrefixes: _dropped, ...lease }: WorktreeBadgeLease): WorktreeBadgeLease { return lease; }

interface NameChange {
  readonly key: string; readonly next: WorktreeBadgeLease; readonly previous: WorktreeBadgeLease | null; readonly previousRaw: string | null;
  readonly before: OrcaWorktreeDisplayInfo; readonly cwd: string; readonly markUnread: boolean;
}

/** Writes the lease, then changes the name. When Orca does not confirm the change, the name it shows now decides which lease stays. */
async function applyName(store: StorePort, orca: NamingOrca, change: NameChange): Promise<boolean> {
  const { key, previous, before, cwd } = change, next = withoutFallbacks(change.next), worktree = toStableWorktreeSelector(before.id, next.worktreePath);
  const older = previous ? resolveOwnedLeasePrefixes(previous).filter((prefix) => prefix !== next.appliedPrefix) : [];
  const settled = JSON.stringify(next), pending = older.length > 0 ? JSON.stringify({ ...next, fallbackAppliedPrefixes: older }) : settled;
  const settle = (raw: string) => { if (raw !== pending) store.setSetting(key, raw); };
  store.setSetting(key, pending);
  const applied = await orca.setWorktreeDisplay({ worktree, displayName: next.decoratedDisplayName, cwd, ...(change.markUnread ? { unread: true } : {}) }).catch(() => false);
  const isOurs = isUnchanged(store, key, pending);
  if (applied) {
    if (isOurs) settle(settled);
    return true;
  }
  const now = isOurs ? await orca.getWorktreeInfo(worktree, cwd).catch(() => null) : null;
  if (!now || !isUnchanged(store, key, pending)) return false;
  const isNew = now.displayName === next.decoratedDisplayName && (before.displayName !== next.decoratedDisplayName || !next.markedUnread || now.isUnread === true);
  if (isNew) {
    settle(settled);
    return true;
  }
  if (now.displayName === before.displayName && (!next.markedUnread || now.isUnread === before.isUnread)) {
    if (change.previousRaw === null) store.deleteSetting(key);
    else store.setSetting(key, change.previousRaw);
  }
  return false;
}

/** Shows the icons that are out in another style. */
export async function refreshActiveWorktreeBadgesForStyle(store: StorePort, orca: OrcaPort, style: WorktreeBadgeStyle, opts: { readonly nowMs?: number } = {}): Promise<number> {
  if (!canName(orca)) return 0;
  const nowMs = opts.nowMs ?? Date.now(), isOver = leaseJudge(store, nowMs);
  let updated = 0;
  for (const row of listWorktreeBadgeLeases(store)) {
    if (!isOver(row.lease) && isUnchanged(store, row.key, row.raw) && await restyle(store, orca, row, style, nowMs)) updated += 1;
  }
  return updated;
}

async function restyle(store: StorePort, orca: NamingOrca, { key, raw, lease }: LeaseRow, style: WorktreeBadgeStyle, nowMs: number): Promise<boolean> {
  const cwd = lease.worktreePath, before = await readLeased(orca, lease, cwd);
  if (!before || !isUnchanged(store, key, raw)) return false;
  const own = extractUserBaselineFromCurrent(before.displayName, before.displayNameMode, lease), shown = formatDecoratedWorktreeDisplay(own.originalDisplayName, lease.stage, style, lease.round);
  const next = { ...withoutFallbacks(lease), ...own, ...shown, updatedAt: new Date(nowMs).toISOString() };
  const isShown = shown.decoratedDisplayName === before.displayName && own.originalDisplayName === lease.originalDisplayName && own.originalDisplayNameMode === lease.originalDisplayNameMode;
  if (!isShown) return applyName(store, orca, { key, next, previous: lease, previousRaw: raw, before, cwd, markUnread: false });
  const isStale = Boolean(lease.fallbackAppliedPrefixes?.length) || lease.decoratedDisplayName !== shown.decoratedDisplayName || lease.appliedPrefix !== shown.appliedPrefix;
  if (isStale) store.setSetting(key, JSON.stringify(next));
  return false;
}

/** The case that an icon stands for. The two `validWhile` fields keep a `human` icon while a case with another status waits for the owner. */
interface BadgeCase { readonly repoRoot: string; readonly worktreePath: string; readonly caseId: string; readonly validWhileCaseStatus?: string; readonly validWhileCaseUpdatedAt?: string; readonly nowMs?: number }

export async function acquireWorktreeBadge(
  store: StorePort, orca: OrcaPort, input: BadgeCase & { readonly stage: WorktreeBadgeStage; readonly round: number; readonly timeoutMinutes?: number },
): Promise<boolean> {
  if (!canName(orca)) return false;
  const { repoRoot: cwd, worktreePath, caseId, stage, validWhileCaseStatus, validWhileCaseUpdatedAt } = input, nowMs = input.nowMs ?? Date.now(), isHuman = stage === "human";
  await reconcileWorktreeBadges(store, orca, { nowMs, excludeWorktreePath: worktreePath }).catch(() => {});
  const { enabled, style } = loadWorktreeBadgeConfig(store);
  if (!enabled) return false;
  const key = leaseKeyForWorktree(worktreePath), previousRaw = store.getSetting(key), previous = parseWorktreeBadgeLease(previousRaw);
  const before = await readWorktree(orca, "current", worktreePath, cwd);
  if (!before) return false;
  const own = extractUserBaselineFromCurrent(before.displayName, before.displayNameMode, previous);
  const lastsMs = isHuman ? HUMAN_LEASE_MS : Math.max(Math.round((input.timeoutMinutes ?? 15) * 60_000), MIN_LEASE_MS) + LEASE_BUFFER_MS;
  const next: WorktreeBadgeLease = {
    worktreePath: normalizeWorktreePath(worktreePath), worktreeId: before.id, caseId, stage, round: Math.max(1, Math.floor(input.round || 1)),
    ...own, ...formatDecoratedWorktreeDisplay(own.originalDisplayName, stage, style, input.round), markedUnread: isHuman,
    ...(validWhileCaseStatus ? { validWhileCaseStatus } : {}), ...(validWhileCaseUpdatedAt ? { validWhileCaseUpdatedAt } : {}),
    updatedAt: new Date(nowMs).toISOString(), expiresAt: new Date(nowMs + lastsMs).toISOString(),
  };
  return applyName(store, orca, { key, next, previous, previousRaw: previousRaw || null, before, cwd, markUnread: isHuman });
}

/** Removes the icon of a case that ended, or turns it into the one that asks for the owner. */
export async function settleWorktreeBadge(store: StorePort, orca: OrcaPort, input: BadgeCase & { readonly outcome: "clear" | "human"; readonly round?: number }): Promise<boolean> {
  if (!canName(orca)) return false;
  if (input.outcome === "human") return acquireWorktreeBadge(store, orca, { ...input, stage: "human", round: input.round ?? 1 });
  const key = leaseKeyForWorktree(input.worktreePath), raw = store.getSetting(key), lease = parseWorktreeBadgeLease(raw);
  if (!lease || raw === null || lease.caseId !== input.caseId) return false;
  const isRestored = await restoreName(orca, lease, input.repoRoot).catch(() => false);
  if (isRestored) deleteIfUnchanged(store, { key, raw });
  return isRestored;
}

/** Changes the setting and brings the icons that are shown now in line with it. A repeated switch of the style draws them again, because the last try can have failed. */
export async function changeBadgeConfig(
  store: StorePort, resolveOrca: () => OrcaPort, patch: { readonly enabled?: boolean; readonly style?: WorktreeBadgeStyle }, isStyleSwitch = false,
): Promise<{ readonly config: WorktreeBadgeConfig; readonly cleared: number; readonly refreshed: number }> {
  const { style: before } = loadWorktreeBadgeConfig(store), config = saveWorktreeBadgeConfig(store, patch);
  if (!config.enabled) return { config, refreshed: 0, cleared: isStyleSwitch ? 0 : await reconcileWorktreeBadges(store, resolveOrca(), { forceClearAll: true }).catch(() => 0) };
  return { config, cleared: 0, refreshed: config.style === before && !isStyleSwitch ? 0 : await refreshActiveWorktreeBadgesForStyle(store, resolveOrca(), config.style).catch(() => 0) };
}
