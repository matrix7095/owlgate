import { plugin } from "orca";
import { m, type SupportedLocale } from "../i18n/index.js";
import {
  mergePolicySavePatch as mergePatchForPanel,
  normRepoPathKey as normalizeScopePath,
  subtractPolicySavePatch as subtractPatch,
} from "../policy-utils.js";
import type {
  PolicySavePatch, PolicySummaryView, V1ActionResult, V1PanelSnapshot,
} from "../v1-panel-service.js";
import { resolveDelegationSaveNotice } from "./delegation.js";
import {
  applyPatchOptimistically, buildDraftFromPolicy, canonicalizeScopeKey,
  expectHash, expectRepoPath, GLOBAL_SCOPE, rebaseDirtyDraftOntoPolicy,
  sameScopePath, type DraftState, type ScopedPolicyEntry,
} from "./policy-draft.js";
import type { NoticeView } from "./primitives.js";

const REQ_TIMEOUT_MS = 60_000;

interface InFlightConfigSaveEntry {
  readonly seq: number;
  readonly patch: PolicySavePatch;
  readonly fallbackOk: string;
  settled: boolean;
  ok?: boolean;
  conflict?: boolean;
  conflictKind?: "content_hash" | "target_path";
  error?: string;
  message?: string;
  policy?: PolicySummaryView;
  snapshot?: V1PanelSnapshot;
}

const configSaveSeqByLane = new Map<string, number>();
const configInFlightCountByLane = new Map<string, number>();
const configInFlightEntriesByLane = new Map<string, InFlightConfigSaveEntry[]>();
const configRollbackByLane = new Map<string, { readonly policy: PolicySummaryView; readonly snapshot: V1PanelSnapshot | null }>();
const configOptimisticPolicyByLane = new Map<string, PolicySummaryView>();
const repoFallbackInvalidatedHosts = new Set<string>();

export const scopedCacheKey = (hostId: string, scopeKey: string): string =>
  `${hostId}\0${scopeKey === GLOBAL_SCOPE ? GLOBAL_SCOPE : normalizeScopePath(scopeKey)}`;

export const isLaneBusy = (laneKey: string): boolean => (configInFlightCountByLane.get(laneKey) ?? 0) > 0;
export const getOptimisticLanePolicy = (laneKey: string): PolicySummaryView | undefined => configOptimisticPolicyByLane.get(laneKey);
export const hasOptimisticLanePolicy = (laneKey: string): boolean => configOptimisticPolicyByLane.has(laneKey);
export const isRepoFallbackInvalidated = (hostId: string): boolean => repoFallbackInvalidatedHosts.has(hostId);
export const clearRepoFallbackInvalidated = (hostId: string): void => { repoFallbackInvalidatedHosts.delete(hostId); };

export interface ConfigSaveContext {
  readonly scopeKey: string;
  readonly locale: SupportedLocale;
  readonly readCurHost: () => string;
  readonly readCurScopeRaw: () => string;
  readonly isSettingsTabActive: () => boolean;
  readonly readDisplayedSnapshot: () => V1PanelSnapshot | null;
  readonly isHostSnap: (s: V1PanelSnapshot | null | undefined, hostId: string) => s is V1PanelSnapshot;
  readonly readDraft: () => DraftState;
  readonly setDraft: (next: DraftState) => void;
  readonly syncDraftFromPolicy: (pol: PolicySummaryView, scopeKey: string, hostId: string) => void;
  readonly setScopedPolicy: (entry: ScopedPolicyEntry | null) => void;
  readonly setSettingsScope: (scope: string) => void;
  readonly setPendingScope: (scope: string | null) => void;
  readonly setConflictRetry: (val: { readonly hostId: string; readonly scopeKey: string; readonly patch: PolicySavePatch } | null) => void;
  readonly setPendingAction: (key: string | null) => void;
  readonly readPendingAction: () => string | null;
  readonly adjustSaveInFlight: (delta: 1 | -1) => void;
  readonly closePickerOpen: () => void;
  readonly setNotice: (notice: NoticeView | null) => void;
  readonly setStaleError: (hostError?: string | null) => void;
  readonly setDisplayOverlay: (snap: V1PanelSnapshot | null) => void;
  readonly setRawSnapshotAndCache: (hostId: string, snap: V1PanelSnapshot) => void;
  readonly applySnapshot: (snap: V1PanelSnapshot, fromPush: boolean) => void;
  readonly patchHostSnapshotsInPlace: (hostId: string, fn: (s: V1PanelSnapshot) => V1PanelSnapshot, opts?: { readonly includePanelAtoms?: boolean }) => void;
  readonly rememberScopedPolicy: (hostId: string, scopeKey: string, pol: PolicySummaryView | undefined) => void;
  readonly invalidateHostRepoScopedCache: (hostId: string, exceptScopeKey?: string) => void;
  readonly clearGlobalScopedCache: (hostId: string) => void;
  readonly loadScopedPolicy: (scopeKey: string, opts: { readonly silent?: boolean; readonly preserveDirty?: boolean; readonly skipCache?: boolean }) => void;
  readonly clearScriptTest?: () => void;
}

const extractPolicyFromRes = (res: V1ActionResult | null | undefined, actionScope: string, exactRepoMatch: boolean) => {
  const snapFresh = Boolean(res?.snapshot && !res.snapshot.dataStale && !res.snapshot.cliMissing);
  if (res?.policy) return res.policy;
  if (!snapFresh) return undefined;
  if (actionScope === GLOBAL_SCOPE) return res?.snapshot?.globalPolicy;
  const snapRepo = res?.snapshot?.repoRoot;
  return snapRepo && (exactRepoMatch ? snapRepo === actionScope : sameScopePath(snapRepo, actionScope)) ? res?.snapshot?.policy : undefined;
};

function bumpLaneCount(ctx: ConfigSaveContext, laneKey: string, delta: 1 | -1): void {
  const nextCnt = Math.max(0, (configInFlightCountByLane.get(laneKey) ?? (delta < 0 ? 1 : 0)) + delta);
  if (nextCnt === 0) configInFlightCountByLane.delete(laneKey);
  else configInFlightCountByLane.set(laneKey, nextCnt);
  ctx.adjustSaveInFlight(delta);
}

function applyResSnap(ctx: ConfigSaveContext, nextSnap: V1PanelSnapshot, pol: PolicySummaryView | undefined, stillOnHost: boolean, okStaleGuard: boolean): void {
  if (stillOnHost && okStaleGuard && nextSnap.dataStale && !pol) ctx.setStaleError(nextSnap.hostError);
  else ctx.applySnapshot(nextSnap, !stillOnHost);
}

function applyScopePol(ctx: ConfigSaveContext, actionHost: string, targetScope: string, pol: PolicySummaryView, preserveDirty: boolean, curDraft: DraftState): void {
  ctx.setScopedPolicy({ hostId: actionHost, scopeKey: targetScope, policy: pol });
  if (preserveDirty) ctx.setDraft(rebaseDirtyDraftOntoPolicy(curDraft, pol, actionHost, targetScope));
  else ctx.syncDraftFromPolicy(pol, targetScope, actionHost);
}

export async function runConfigMutation(
  ctx: ConfigSaveContext,
  key: string,
  method: string,
  payload: Record<string, unknown>,
  fallbackOk: string,
  opts: { readonly nonBlocking?: boolean } = {},
): Promise<boolean> {
  const lo = { locale: ctx.locale };
  const actionHost = ctx.readCurHost(), actionScope = ctx.scopeKey, laneKey = scopedCacheKey(actionHost, actionScope);
  if (opts.nonBlocking) bumpLaneCount(ctx, laneKey, 1);
  else ctx.setPendingAction(key);
  ctx.setNotice(null);
  try {
    const res = await plugin.request<V1ActionResult>(method, { hostId: actionHost, locale: ctx.locale, ...payload }, { timeoutMs: REQ_TIMEOUT_MS });
    const nextPol = extractPolicyFromRes(res, actionScope, true);
    if (res?.ok) {
      if (method === "v1.config.promote") {
        ctx.invalidateHostRepoScopedCache(actionHost, actionScope);
        ctx.clearGlobalScopedCache(actionHost);
        if (res.snapshot?.globalPolicy) ctx.rememberScopedPolicy(actionHost, GLOBAL_SCOPE, res.snapshot.globalPolicy);
      } else if (actionScope === GLOBAL_SCOPE) ctx.invalidateHostRepoScopedCache(actionHost);
      if (nextPol) ctx.rememberScopedPolicy(actionHost, actionScope, nextPol);
    }
    if (ctx.readCurHost() !== actionHost) {
      if (res?.snapshot && !(res.ok && res.snapshot.dataStale && !res.policy)) ctx.applySnapshot(res.snapshot, true);
      return Boolean(res?.ok);
    }
    const scopeBeforeSnap = ctx.readCurScopeRaw();
    if (res?.snapshot) applyResSnap(ctx, res.snapshot, res.policy, true, Boolean(res.ok));
    const curAfter = ctx.readCurScopeRaw();
    const resolvedScope = canonicalizeScopeKey(actionScope, res?.snapshot?.repos ?? ctx.readDisplayedSnapshot()?.repos ?? [], res?.snapshot?.hiddenRepoPaths ?? ctx.readDisplayedSnapshot()?.hiddenRepoPaths);
    const sameScope = scopeBeforeSnap === actionScope && (curAfter === actionScope || curAfter === resolvedScope);
    if (res?.conflict) {
      if (sameScope) {
        const curDraft = ctx.readDraft(), preserveDirty = Boolean(opts.nonBlocking && curDraft.dirty && curDraft.scope === curAfter);
        if (!preserveDirty) ctx.setDraft({ ...curDraft, dirty: false, baseline: null });
        ctx.setPendingScope(null);
        ctx.setConflictRetry(null);
        if (curAfter !== resolvedScope) ctx.setSettingsScope(resolvedScope);
        if (nextPol) { ctx.rememberScopedPolicy(actionHost, resolvedScope, nextPol); applyScopePol(ctx, actionHost, resolvedScope, nextPol, preserveDirty, curDraft); }
        else if (!preserveDirty) { ctx.setScopedPolicy(null); ctx.loadScopedPolicy(resolvedScope, { skipCache: true }); }
      }
      ctx.setNotice({ tone: "warning", text: res.error ?? m.notice_conflict_reloaded({}, lo) });
      return false;
    }
    if (res?.ok) {
      ctx.setConflictRetry(null);
      if (sameScope) {
        const curDraft = ctx.readDraft(), preserveDirty = Boolean(opts.nonBlocking && curDraft.dirty && curDraft.scope === curAfter);
        if (nextPol) applyScopePol(ctx, actionHost, actionScope, nextPol, preserveDirty, curDraft);
        else if (!preserveDirty) ctx.setDraft({ ...curDraft, dirty: false, baseline: null });
        if (!preserveDirty) ctx.closePickerOpen();
      }
      ctx.setNotice({ tone: "success", text: res.message ?? fallbackOk });
      return true;
    }
    ctx.setNotice({ tone: "danger", text: res?.error ?? res?.message ?? m.common_operation_failed({}, lo) });
    return false;
  } catch (err) {
    if (ctx.readCurHost() === actionHost) ctx.setNotice({ tone: "danger", text: err instanceof Error ? err.message : m.common_operation_failed({}, lo) });
    return false;
  } finally {
    if (opts.nonBlocking) bumpLaneCount(ctx, laneKey, -1);
    else if (ctx.readPendingAction() === key) ctx.setPendingAction(null);
  }
}

export function runOptimisticConfigSave(
  ctx: ConfigSaveContext,
  patch: PolicySavePatch,
  basePol: PolicySummaryView,
  fallbackOk: string,
): void {
  const lo = { locale: ctx.locale };
  const actionHost = ctx.readCurHost(), actionScope = ctx.scopeKey, actionIsGlobal = actionScope === GLOBAL_SCOPE;
  const actionRepoRoot = actionIsGlobal ? null : actionScope, layerScope: "global" | "repo" = actionIsGlobal ? "global" : "repo";
  const h = expectHash(basePol, layerScope), p = actionIsGlobal ? undefined : expectRepoPath(basePol);
  const laneKey = scopedCacheKey(actionHost, actionScope), reqSeq = (configSaveSeqByLane.get(laneKey) ?? 0) + 1;
  configSaveSeqByLane.set(laneKey, reqSeq);
  const entry: InFlightConfigSaveEntry = { seq: reqSeq, patch, fallbackOk, settled: false };
  const laneEntries = configInFlightEntriesByLane.get(laneKey) ?? [];
  laneEntries.push(entry);
  configInFlightEntriesByLane.set(laneKey, laneEntries);
  const curSnap = ctx.readDisplayedSnapshot();
  if (!configRollbackByLane.has(laneKey)) configRollbackByLane.set(laneKey, { policy: basePol, snapshot: ctx.isHostSnap(curSnap, actionHost) ? curSnap : null });
  const optimisticPol = applyPatchOptimistically(basePol, patch, layerScope);
  configOptimisticPolicyByLane.set(laneKey, optimisticPol);
  ctx.rememberScopedPolicy(actionHost, actionScope, optimisticPol);
  if (actionIsGlobal) { ctx.invalidateHostRepoScopedCache(actionHost); repoFallbackInvalidatedHosts.add(actionHost); }
  const patchSnapPolicy = (s: V1PanelSnapshot, pol: PolicySummaryView): V1PanelSnapshot =>
    actionIsGlobal ? { ...s, globalPolicy: pol } : actionRepoRoot && s.repoRoot && sameScopePath(s.repoRoot, actionRepoRoot) ? { ...s, policy: pol } : s;
  if (ctx.isHostSnap(curSnap, actionHost)) ctx.patchHostSnapshotsInPlace(actionHost, (s) => patchSnapPolicy(s, optimisticPol), { includePanelAtoms: true });
  ctx.setScopedPolicy({ hostId: actionHost, scopeKey: actionScope, policy: optimisticPol });
  ctx.syncDraftFromPolicy(optimisticPol, actionScope, actionHost);
  ctx.closePickerOpen();
  ctx.setConflictRetry(null);
  ctx.setNotice(null);
  bumpLaneCount(ctx, laneKey, 1);

  const finalizeLaneBatch = () => {
    const entries = configInFlightEntriesByLane.get(laneKey);
    if (!entries || !entries.every((e) => e.settled)) return;
    configInFlightEntriesByLane.delete(laneKey);
    const rollback = configRollbackByLane.get(laneKey);
    configRollbackByLane.delete(laneKey);
    configOptimisticPolicyByLane.delete(laneKey);
    const ordered = [...entries].sort((a, b) => a.seq - b.seq);
    const confirmed = ordered.filter((e) => e.ok === true), conflicts = ordered.filter((e) => e.conflict === true);
    const ordinaryFails = ordered.filter((e) => !e.ok && !e.conflict);
    const lastConfirmed = confirmed[confirmed.length - 1], lastConflict = conflicts[conflicts.length - 1];
    const stillOnHost = ctx.readCurHost() === actionHost, scopeBeforeSnap = ctx.readCurScopeRaw();
    const refSnap = lastConflict?.snapshot ?? lastConfirmed?.snapshot ?? ctx.readDisplayedSnapshot();
    const resolvedScope = canonicalizeScopeKey(actionScope, refSnap?.repos ?? [], refSnap?.hiddenRepoPaths);
    const sameScope = stillOnHost && (scopeBeforeSnap === actionScope || scopeBeforeSnap === resolvedScope || sameScopePath(scopeBeforeSnap, resolvedScope));

    if (lastConflict) {
      if (actionIsGlobal) repoFallbackInvalidatedHosts.delete(actionHost);
      if (lastConflict.policy) ctx.rememberScopedPolicy(actionHost, resolvedScope, lastConflict.policy);
      if (lastConflict.snapshot) {
        const curDraftPre = ctx.readDraft();
        if (stillOnHost && sameScope && curDraftPre.dirty && curDraftPre.scope === scopeBeforeSnap) {
          if (lastConflict.snapshot.overlay || lastConflict.snapshot.policyPlaceholder) ctx.setDisplayOverlay(lastConflict.snapshot);
          else ctx.setRawSnapshotAndCache(actionHost, lastConflict.snapshot);
        } else ctx.applySnapshot(lastConflict.snapshot, !stillOnHost);
      }
      if (!stillOnHost) return;
      if (sameScope) {
        const curDraft = ctx.readDraft(), hasNewDirty = Boolean(curDraft.dirty && curDraft.scope === ctx.readCurScopeRaw());
        ctx.setPendingScope(null);
        if (lastConflict.conflictKind !== "target_path") {
          let combined: PolicySavePatch = {};
          for (const f of ordered) if (!f.ok) combined = mergePatchForPanel(combined, f.patch);
          ctx.setConflictRetry({ hostId: actionHost, scopeKey: resolvedScope, patch: combined });
        } else ctx.setConflictRetry(null);
        if (lastConflict.policy) {
          ctx.setScopedPolicy({ hostId: actionHost, scopeKey: resolvedScope, policy: lastConflict.policy });
          if (!hasNewDirty) ctx.syncDraftFromPolicy(lastConflict.policy, resolvedScope, actionHost);
        } else if (!hasNewDirty) { ctx.setScopedPolicy(null); ctx.loadScopedPolicy(resolvedScope, { skipCache: true }); }
      }
      ctx.setNotice({ tone: "warning", text: lastConflict.error ?? m.notice_conflict_reloaded({}, lo) });
      return;
    }

    if (lastConfirmed) {
      if (actionIsGlobal) { ctx.invalidateHostRepoScopedCache(actionHost); repoFallbackInvalidatedHosts.delete(actionHost); }
      if (lastConfirmed.policy) ctx.rememberScopedPolicy(actionHost, resolvedScope, lastConfirmed.policy);
      if (lastConfirmed.snapshot) applyResSnap(ctx, lastConfirmed.snapshot, lastConfirmed.policy, stillOnHost, true);
      else if (lastConfirmed.policy) ctx.patchHostSnapshotsInPlace(actionHost, (s) => patchSnapPolicy(s, lastConfirmed.policy!), { includePanelAtoms: stillOnHost });
      if (!stillOnHost) return;
      ctx.setConflictRetry(null);
      const curScopeNow = ctx.readCurScopeRaw(), curDraft = ctx.readDraft(), hasNewDirty = Boolean(curDraft.dirty && curDraft.scope === curScopeNow);
      const pol = lastConfirmed.policy;
      let recovered = false;
      if (sameScope && pol) {
        ctx.setScopedPolicy({ hostId: actionHost, scopeKey: resolvedScope, policy: pol });
        if (ordinaryFails.length === 0) {
          if (hasNewDirty && curDraft.baseline) {
            ctx.setDraft({
              ...curDraft,
              baseline: {
                ...curDraft.baseline,
                policy: { ...curDraft.baseline.policy, ...(pol.hashes ? { hashes: pol.hashes } : {}), ...(pol.layers ? { layers: pol.layers } : {}), path: pol.path },
              },
            });
          } else if (!hasNewDirty) ctx.syncDraftFromPolicy(pol, resolvedScope, actionHost);
        } else {
          let unpersisted: PolicySavePatch = {};
          for (const f of ordinaryFails.filter((e) => e.seq < lastConfirmed.seq)) {
            let later: PolicySavePatch = {};
            for (const c of confirmed) if (c.seq > f.seq) later = mergePatchForPanel(later, c.patch);
            const rem = subtractPatch(f.patch, later);
            if (Object.keys(rem).length > 0) unpersisted = mergePatchForPanel(unpersisted, rem);
          }
          recovered = Object.keys(unpersisted).length > 0;
          const targetPol = recovered ? applyPatchOptimistically(pol, unpersisted, layerScope) : pol;
          if (hasNewDirty) ctx.setDraft({ ...rebaseDirtyDraftOntoPolicy(curDraft, targetPol, actionHost, curScopeNow), baseline: { hostId: actionHost, scopeKey: curScopeNow, policy: pol } });
          else if (recovered) ctx.setDraft({ ...buildDraftFromPolicy(targetPol, resolvedScope, actionHost), dirty: true, baseline: { hostId: actionHost, scopeKey: resolvedScope, policy: pol } });
          else ctx.syncDraftFromPolicy(pol, resolvedScope, actionHost);
        }
      } else if (!sameScope && actionIsGlobal && ctx.isSettingsTabActive() && curScopeNow !== GLOBAL_SCOPE) {
        ctx.loadScopedPolicy(curScopeNow, { silent: true, preserveDirty: true, skipCache: true });
      }
      if (confirmed.some((e) => Boolean(e.patch.delegation))) ctx.clearScriptTest?.();
      if (ordinaryFails.length === 0) {
        ctx.setNotice(resolveDelegationSaveNotice({
          confirmedPatches: confirmed.map((e) => e.patch),
          snapshot: lastConfirmed.snapshot,
          fallbackMessage: lastConfirmed.message ?? lastConfirmed.fallbackOk,
          locale: ctx.locale,
        }));
      } else {
        const failedSummary = [...new Set(ordinaryFails.map((e) => e.error ?? m.common_operation_failed({}, lo)))].join("; ");
        ctx.setNotice({ tone: "danger", text: recovered ? m.notice_partial_save_failed({ detail: failedSummary }, lo) : failedSummary });
      }
      return;
    }

    if (rollback) {
      ctx.rememberScopedPolicy(actionHost, actionScope, rollback.policy);
      if (actionIsGlobal) repoFallbackInvalidatedHosts.delete(actionHost);
      ctx.patchHostSnapshotsInPlace(actionHost, (s) => patchSnapPolicy(s, rollback.policy));
      if (stillOnHost && (ctx.readCurScopeRaw() === actionScope || sameScopePath(ctx.readCurScopeRaw(), actionScope))) {
        ctx.setScopedPolicy({ hostId: actionHost, scopeKey: actionScope, policy: rollback.policy });
        const curDraft = ctx.readDraft(), curScopeNow = ctx.readCurScopeRaw();
        if (curDraft.dirty && curDraft.scope === curScopeNow) ctx.setDraft({ ...curDraft, baseline: { hostId: actionHost, scopeKey: curScopeNow, policy: rollback.policy } });
        else ctx.syncDraftFromPolicy(rollback.policy, actionScope, actionHost);
      }
    }
    if (stillOnHost) ctx.setNotice({ tone: "danger", text: ordinaryFails[ordinaryFails.length - 1]?.error ?? m.common_operation_failed({}, lo) });
  };

  void plugin.request<V1ActionResult>("v1.config.save", {
    hostId: actionHost, scope: layerScope, ...(actionRepoRoot ? { repoRoot: actionRepoRoot } : {}),
    ...(h !== undefined ? { expectHash: h } : {}), ...(p ? { expectPath: p } : {}), patch, locale: ctx.locale,
  }, { timeoutMs: REQ_TIMEOUT_MS }).then((res) => {
    bumpLaneCount(ctx, laneKey, -1);
    const nextPol = extractPolicyFromRes(res, actionScope, false);
    Object.assign(entry, {
      settled: true, ok: Boolean(res?.ok), conflict: Boolean(res?.conflict),
      ...(res?.conflictKind ? { conflictKind: res.conflictKind } : {}),
      ...(res?.error ? { error: res.error } : {}), ...(res?.message ? { message: res.message } : {}),
      ...(nextPol ? { policy: nextPol } : {}), ...(res?.snapshot ? { snapshot: res.snapshot } : {}),
    });
    finalizeLaneBatch();
  }).catch((err) => {
    bumpLaneCount(ctx, laneKey, -1);
    Object.assign(entry, { settled: true, ok: false, error: err instanceof Error ? err.message : m.common_operation_failed({}, lo) });
    finalizeLaneBatch();
  });
}
