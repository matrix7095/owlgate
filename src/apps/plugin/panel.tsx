import {
  Box, Button, env, Heading, IconButton, plugin, read, set, Stack, Text, type PanelContext,
} from "orca";
import { syncBadge } from "./sync-state.js";
import { compareSemver } from "../../kernel/utils.js";
import { formatLocalHostLabel, m, resolveLocale } from "./i18n/index.js";
import { CandidateEditor, CLOSED_PICKER, SourceBadgeOrReset, type RoleKey } from "./panel/candidate-editor.js";
import { isLaneBusy, runConfigMutation, runOptimisticConfigSave, scopedCacheKey } from "./panel/config-save.js";
import { formatRemainingLeaseMs, getLeaseTtlPresets } from "./panel/delegation.js";
import { IDLE_SCRIPT_TEST } from "./panel/delegation-section.js";
import { closeReviewDrawer, drawerHost, resetReviewDetail, ReviewDrawer, toggleReviewDrawer } from "./panel/review-drawer.js";
import { PanelFooter } from "./panel/footer.js";
import { formatClockTime } from "./panel/format.js";
import { DEFAULT_BADGE_CFG, GuidanceCard, WorktreeBadgeCard } from "./panel/guidance-card.js";
import { HostMenu, HostMenuTrigger } from "./panel/host-menu.js";
import { computePersistentStatusNotice, PanelNoticeSlots } from "./panel/notice.js";
import {
  changePanelLocale, checkHostCliUpdate, copyTextWithNotice, grantDelegationLease,
  handleJump, handleOpenFindingFile, installHostCli, makeConfigSaveCtx, pingActiveHost,
  reviewDelegationDecision, revokeDelegationLease, saveScriptDemo, testDelegationScript,
  toggleCliAutoUpdate, toggleHostPaused, toggleWorktreeBadge, updateOwlGatePlugin,
} from "./panel/panel-actions.js";
import { applyPassiveWorktree, initPanel, switchHost, syncFollowWorkspaceNow } from "./panel/panel-host-sync.js";
import {
  hydrateScopeFromCache, hydrateSettingsSubTab, loadDiagnostics, loadGuidanceStatus,
  loadModels, loadQuotas, refreshSnapshot, resolveWorktreeDisplayName, scheduleRemoteAgentRefresh,
} from "./panel/panel-loaders.js";
import { applySnapshot } from "./panel/panel-snapshot.js";
import {
  activeTab, activeWorktreeAtom, checkingUpdateAtom, clearAllTimers,
  clearTransientReceipt, cliAutoUpdateTipOpenAtom, computeDelegationHeaderRemainingMs, configSaveInFlightAtom, conflictRetryAtom, curHost, curLocalePref,
  curScopeRaw, customTzModeAtom, delegationClockTickAtom, diagStateAtom, draftAtom, emptyPreviewAtom,
  expandedRubricIdAtom, expandedStepAtom, focusScopeAtom, followWorkspaceAtom, pendingHostAtom, returnScopeAtom, guidanceBusyAtom,
  guidanceCache, guidanceStateAtom, hostCache, hostMenuOpenAtom, invalidateNavigation, isHostSnap, isPanelVisible, jumpingStepKeyAtom,
  knownHostsAtom, lastFetchErrorAtom, leaseDrawerOpenAtom, leaseScopeAtom,
  leaseTtlPresetAtom, listScopeAtom, liveSnapshotAtom, loadingAtom,
  modelsAtom, modelsStateAtom, newRubricOpenAtom, newRubricSlugAtom, normalizeListScope,
  normalizeSettingsTab, normalizeTab, noticeAtom, pendingActionAtom, pendingScopeAtom,
  pickerAtom, pingingAtom, quotasCache, quotasStateAtom, readDisplayedSnapshot,
  previewAtom, refreshingAtom, resolveActiveScope, reviewingCaseIdAtom, scopedLoadingAtom, scopedMatches,
  scopedPolicyAtom, scriptDemoIdAtom, scriptDemoOpenAtom, scriptTestStateAtom,
  selectedRepoAtom, selectedWorktreeAtom, seqs, settingsScopeAtom, settingsTabAtom,
  staleSnapshotAtom, syncDraftFromPolicy, syncEmptyWorktreePreview,
  syncKeepAliveTimer, timerRuntime, worktreeBadgeTipOpenAtom,
} from "./panel/panel-store.js";
import {
  canonicalizeScopeKey, expectHash, expectRepoPath, sameScopePath, validateConfigDraft,
  type CandidateDraft, type DraftState,
} from "./panel/policy-draft.js";
import {
  buildManualUpgradeCmd, GhostIcon, GLOBAL_SCOPE, Grow, HRow, modelIconPath,
  NoShrink, SplitRow, StatusPill, type Tone,
} from "./panel/primitives.js";
import { RubricsSection } from "./panel/rubrics-section.js";
import { resolveSettingsRepoScope, SettingsPolicyView } from "./panel/settings-policy.js";
import { copyDiagnostics } from "./panel/sync-trace.js";
import { buildFallbackDiagText, SystemTab } from "./panel/system-tab.js";
import { Chip, Segmented, TimelineView } from "./panel/timeline.js";
import { mergePolicySavePatch as mergePatchForPanel } from "./policy-utils.js";
import type { PipelineStepView, V1PanelSnapshot, V1WorkspaceHostResponse } from "./v1-panel-service.js";
import { normalizeWorktreePath } from "./worktree-path.js";

export { buildManualUpgradeCmd, modelIconPath, normalizeWorktreePath };

export function setup(ctx: PanelContext): void {
  timerRuntime.panelVisibleAtom = ctx?.visible ?? null;
  const snapSub = plugin.on("v1.snapshot.updated", (payload) => {
    if (payload && typeof payload === "object") applySnapshot(payload as V1PanelSnapshot, true);
  });
  const hostSub = plugin.on("v1.workspaceHost.changed", (payload) => {
    if (!payload || typeof payload !== "object") return;
    const ev = payload as V1WorkspaceHostResponse;
    if (ev.workspaceId) seqs.workspaceLookup += 1;
    if (!ev.hostId || ev.unresolved) return;
    const previous = read(activeWorktreeAtom);
    const sameTarget = previous && previous.hostId === ev.hostId && previous.workspaceId === ev.workspaceId &&
      normalizeWorktreePath(previous.path) === normalizeWorktreePath(ev.worktreePath ?? ev.repoRoot);
    if (!sameTarget) { resetReviewDetail(); invalidateNavigation(); set(selectedWorktreeAtom, null); set(returnScopeAtom, null); set(expandedStepAtom, null); }
    if (!read(followWorkspaceAtom)) { applyPassiveWorktree(ev); return; }
    void switchHost(ev.hostId, {
      manual: false, auto: true, workspaceId: ev.workspaceId ?? null, repoRoot: ev.repoRoot, worktreePath: ev.worktreePath ?? ev.repoRoot ?? null,
      displayName: ev.displayName ?? null, branch: ev.branch ?? null,
    });
  });
  const previewSub = plugin.on("v1.snapshot.preview", (payload) => {
    const event = payload as { id: number; preview: V1PanelSnapshot } | null;
    if (!event?.preview || event.id !== seqs.snapshot || !read(refreshingAtom) ||
        event.preview.hostId !== curHost() || event.preview.repoRoot !== read(selectedRepoAtom)) return;
    set(previewAtom, event);
  });
  const statusSub = plugin.on("v1.status.changed", (payload) => {
    const id = (payload as { hostId?: unknown } | null)?.hostId;
    if (typeof id !== "string" || id === "local") return;
    const cached = hostCache.get(id);
    if (cached) hostCache.set(id, { ...cached, liveAtMs: 0 });
    if (id !== curHost()) return;
    if (!isPanelVisible()) { timerRuntime.dirtyHost = id; return; }
    scheduleRemoteAgentRefresh(id, true);
  });
  const agentSub = plugin.on("v1.agentStatus.changed", (payload) => {
    const activeHostId = payload && typeof payload === "object" && typeof (payload as { activeHostId?: unknown }).activeHostId === "string"
      ? (payload as { activeHostId: string }).activeHostId
      : undefined;
    scheduleRemoteAgentRefresh(activeHostId);
  });
  ctx.subscriptions.push(snapSub, hostSub, agentSub, statusSub, previewSub, { dispose: () => { closeReviewDrawer(); clearAllTimers(); timerRuntime.panelVisibleAtom = null; } });
  void initPanel();
}

function pinHost(target: string): void {
  set(pendingHostAtom, null);
  set(followWorkspaceAtom, false);
  if (target === curHost()) seqs.workspaceLookup += 1;
  else void switchHost(target, { manual: true });
}

function selectHost(target: string): void {
  if (target !== curHost() && read(draftAtom).dirty) {
    set(pendingScopeAtom, null);
    set(pendingHostAtom, target);
    return;
  }
  pinHost(target);
}

function followWorkspace(): void {
  set(pendingHostAtom, null);
  set(followWorkspaceAtom, true);
  void syncFollowWorkspaceNow();
}

function PendingHostChange({ target, hostId, disabled, locale }: {
  readonly target: { value: string; label: string }; readonly hostId: string; readonly disabled: boolean;
  readonly locale: ReturnType<typeof resolveLocale>;
}) {
  const lo = { locale };
  return (
    <Box background="muted" radius="sm" padding="sm" gap="xs" direction="column">
      <Text size="xs">{m.settings_host_discard({ host: target.label }, lo)}</Text>
      <HRow wrap>
        <Button size="xs" variant="outline" onPress={() => set(pendingHostAtom, null)}>{m.common_cancel({}, lo)}</Button>
        <Button size="xs" variant="outline" tone="warning" disabled={disabled} onPress={() => {
          if (read(pendingHostAtom) !== target.value || curHost() !== hostId) return;
          pinHost(target.value);
        }}>{m.settings_host_confirm({}, lo)}</Button>
      </HRow>
    </Box>
  );
}

function setScope(next: ReturnType<typeof normalizeListScope>, reset = false) {
  resetReviewDetail();
  if (reset) { invalidateNavigation(); set(selectedWorktreeAtom, null); set(returnScopeAtom, null); }
  set(listScopeAtom, next); set(expandedStepAtom, null); syncEmptyWorktreePreview();
}

function versionAction(hostId: string, scope: ReturnType<typeof normalizeListScope>, locale: ReturnType<typeof resolveLocale>) {
  const lo = { locale };
  return {
    open: drawerHost() === hostId,
    tip: m.review_diag_tip({ scope: scope === "host" ? m.scope_host({}, lo) : scope === "project" ? m.scope_project({}, lo) : m.scope_worktree({}, lo) }, lo),
    toggle: () => { set(leaseDrawerOpenAtom, false); set(hostMenuOpenAtom, false); void toggleReviewDrawer(hostId); },
  };
}

export default function Panel() {
  void read(delegationClockTickAtom);
  if (timerRuntime.panelVisibleAtom) syncKeepAliveTimer(Boolean(read(timerRuntime.panelVisibleAtom)));
  const rawSnap = readDisplayedSnapshot(), hostId = curHost();
  const snap = isHostSnap(rawSnap, hostId) ? rawSnap : null;
  const isLoading = read(loadingAtom) && !snap, isRefreshing = read(refreshingAtom);
  const tab = normalizeTab(read(activeTab)), sTab = normalizeSettingsTab(read(settingsTabAtom));
  const notice = read(noticeAtom), pending = read(pendingActionAtom), isBusy = pending !== null;
  const models = read(modelsAtom), mState = read(modelsStateAtom), diag = read(diagStateAtom);
  const draft = read(draftAtom), picker = read(pickerAtom);
  const repoPath = read(selectedRepoAtom) || snap?.repoRoot || "";
  const targetCliVersion = snap?.pluginVersion ?? null;
  const cliIsIncompatible = Boolean(snap && !snap.cliMissing && !snap.dataStale && snap.hostError && snap.cliUpdateAvailable);
  const cliIsOutdated = Boolean(snap && !snap.cliMissing && (
    cliIsIncompatible || Boolean(snap.cliVersion && targetCliVersion && compareSemver(targetCliVersion, snap.cliVersion) > 0)
  ));
  const cliIsNewer = Boolean(snap && !snap.cliMissing && snap.cliVersion && targetCliVersion && compareSemver(snap.cliVersion, targetCliVersion) > 0);
  const isDarkTheme = env?.theme?.colorScheme !== "light";
  const localePref = curLocalePref(), locale = resolveLocale(localePref, env?.locale), lo = { locale };

  const hosts = snap?.hosts?.length ? snap.hosts : read(knownHostsAtom);
  const currentHost = hosts.find((h) => h.hostId === hostId);
  const hostLabel = currentHost
    ? formatLocalHostLabel(currentHost.hostId, currentHost.label, locale)
    : (hostId === "local" ? m.common_local({}, lo) : hostId.replace(/^env:/, ""));
  const menuHosts = currentHost
    ? hosts : [{ hostId, label: hostLabel, kind: hostId === "local" ? "local" as const : "environment" as const, reachable: true, stale: false }, ...hosts];
  const follow = read(followWorkspaceAtom);

  const { scopeKey } = resolveActiveScope(curScopeRaw(), snap, hostId, false);
  const isGlobalScope = scopeKey === GLOBAL_SCOPE, scopeRepoRoot = isGlobalScope ? null : scopeKey;
  const scopedEntry = read(scopedPolicyAtom), scopeLoading = read(scopedLoadingAtom);
  const livePol = scopedMatches(scopedEntry, hostId, scopeKey) ? scopedEntry.policy : scopeLoading ? null : (snap?.policy ?? null);
  const isDirty = draft.dirty && draft.scope === scopeKey;
  const pendingHost = read(pendingHostAtom);
  const pendingTarget = draft.dirty && pendingHost && pendingHost !== hostId ? menuHosts.find((h) => h.hostId === pendingHost) : undefined;
  const activePol = isDirty && scopedMatches(draft.baseline, hostId, scopeKey) ? draft.baseline.policy : livePol;
  const isStaleSnapshot = Boolean(read(staleSnapshotAtom) || (!snap?.cliMissing && (snap?.dataStale || snap?.persistPruned || currentHost?.stale)));
  const lastFetchErr = read(lastFetchErrorAtom), hostReady = Boolean(snap && !snap.cliMissing && !isStaleSnapshot && !snap.hostError);
  const cliUpgradeReady = Boolean(snap && !isRefreshing && read(liveSnapshotAtom) && (snap.cliMissing || (cliIsOutdated && currentHost?.reachable !== false && !currentHost?.stale)));
  const cliActionLocked = isBusy || (isStaleSnapshot && !cliUpgradeReady), locked = isBusy || !hostReady || scopeLoading;

  const effectivePresence: "online" | "resting" = snap?.delegation?.presence ?? snap?.presence ?? "online";
  const activeLease = snap?.delegation?.activeLease ?? null;
  const repoDelegationDisabled = Boolean(snap?.delegation && (snap.delegation.enabled === false || snap.delegation.reasonCode === "disabled_in_repo"));
  const globalDelegationDisabled = snap?.globalPolicy?.delegation?.enabled === false;
  const remainingLeaseText = formatRemainingLeaseMs(computeDelegationHeaderRemainingMs(snap, Date.now(), timerRuntime.snapshotReceivedAtMs));
  const headerStatus: { readonly tone: Tone; readonly text: string; readonly countdown?: boolean } = !snap
    ? (isLoading || isRefreshing || !lastFetchErr
      ? { tone: "neutral", text: m.header_status_connecting({}, lo) }
      : syncBadge(locale, currentHost, lastFetchErr, false))
    : snap.cliMissing ? { tone: "warning", text: m.header_status_disconnected({}, lo) }
      : isStaleSnapshot || snap.hostError ? syncBadge(locale, currentHost, lastFetchErr ?? snap.hostError, isRefreshing)
        : snap.paused ? { tone: "warning", text: m.header_status_paused({}, lo) }
          : effectivePresence === "resting"
            ? { tone: "success", countdown: Boolean(remainingLeaseText), text: remainingLeaseText ? m.header_status_delegated_rem({ rem: remainingLeaseText }, lo) : m.header_status_delegated({}, lo) }
            : { tone: "success", text: m.header_status_active({}, lo) };

  const draftCheck = validateConfigDraft(draft, activePol, locale);
  const canSave = Boolean(isDirty && activePol && draftCheck.ok && draftCheck.hasChanges && !locked && (isGlobalScope || scopeRepoRoot));
  const showSaveBar = Boolean(tab === "settings" && sTab === "review" && snap && isDirty);
  const leaseDrawerOpen = read(leaseDrawerOpenAtom);
  const footerOwnsAccent = showSaveBar || (hostReady && (leaseDrawerOpen || effectivePresence === "resting"));
  const saveCtx = makeConfigSaveCtx(scopeKey, locale);
  const patchDraft = (update: Partial<DraftState>) => {
    const cur = read(draftAtom);
    set(draftAtom, {
      ...cur, ...update, dirty: true, scope: scopeKey,
      baseline: scopedMatches(cur.baseline, hostId, scopeKey) ? cur.baseline : livePol ? { hostId, scopeKey, policy: livePol } : cur.baseline,
    });
  };
  const updateCandidates = (role: RoleKey, fn: (prev: readonly CandidateDraft[]) => readonly CandidateDraft[]) => {
    const cur = read(draftAtom);
    patchDraft(role === "oracle" ? { oracle: fn(cur.oracle) } : { reviewer: fn(cur.reviewer) });
  };
  const applyScopeSwitch = (nextScope: string) => {
    clearTransientReceipt();
    set(pendingScopeAtom, null); set(conflictRetryAtom, null); set(settingsScopeAtom, nextScope);
    set(draftAtom, { ...read(draftAtom), dirty: false, baseline: null }); set(pickerAtom, CLOSED_PICKER); set(customTzModeAtom, false);
    hydrateScopeFromCache(hostId, nextScope, !isStaleSnapshot ? snap : null, { preserveDirty: false });
  };
  const handleUnsetRepoKeys = (keys: readonly string[]) => {
    if (!scopeRepoRoot || isDirty || scopeLoading) return;
    const ep = expectRepoPath(activePol), rh = expectHash(activePol, "repo");
    void runConfigMutation(
      saveCtx, "unset-config", "v1.config.unset",
      { scope: "repo", repoRoot: scopeRepoRoot, keys, ...(rh !== undefined ? { expectHash: rh } : {}), ...(ep ? { expectPath: ep } : {}) },
      m.settings_unset_ok({}, lo), { nonBlocking: true },
    );
  };
  const laneSaveInFlight = isLaneBusy(scopedCacheKey(hostId, scopeKey)) || isLaneBusy(scopedCacheKey(hostId, GLOBAL_SCOPE));
  const persistentNotice = computePersistentStatusNotice({
    snap, isLoading: isLoading || (!snap && (isRefreshing || !lastFetchErr)), isRefreshing, isStaleSnapshot, lastFetchErr, hostLabel, locale,
    cliIsOutdated, cliActionLocked, targetCliVersion, pendingAction: pending,
    suppressAccentPrimary: footerOwnsAccent,
    onRetry: () => void refreshSnapshot(undefined, true),
    onCopy: () => void copyDiagnostics(hostId, locale, curHost, (text, ok) => copyTextWithNotice(text, ok, locale), buildFallbackDiagText(hostId, snap, [])),
    onInstallCli: () => installHostCli(repoPath, locale),
  });
  const footerUpgradeOwnsAccent = Boolean(!snap?.cliMissing && cliIsOutdated && !footerOwnsAccent && !persistentNotice?.hasAccentPrimary);
  const hasAnyAccentPrimary = footerOwnsAccent || footerUpgradeOwnsAccent || Boolean(persistentNotice?.hasAccentPrimary);

  const conflictRetry = read(conflictRetryAtom);
  const conflictRetryReady = Boolean(conflictRetry && conflictRetry.hostId === hostId && conflictRetry.scopeKey === scopeKey && hostReady && !isBusy && !scopeLoading && activePol);
  const conflictOverwriteAction = conflictRetryReady && conflictRetry ? {
    label: m.notice_conflict_overwrite({}, lo),
    onPress: () => {
      const base = livePol ?? activePol;
      if (!base) return;
      if (isDirty) {
        const later = validateConfigDraft(read(draftAtom), draft.baseline?.policy ?? base, locale);
        if (!later.ok) { set(noticeAtom, { tone: "warning", text: later.reason }); return; }
        const combined = mergePatchForPanel(conflictRetry.patch, later.patch);
        if (Object.keys(combined).length === 0) {
          set(conflictRetryAtom, null); syncDraftFromPolicy(base, scopeKey, hostId);
          set(noticeAtom, { tone: "success", text: m.notice_conflict_up_to_date({}, lo) }); return;
        }
        runOptimisticConfigSave(saveCtx, combined, base, m.notice_saved_overwrite({}, lo)); return;
      }
      runOptimisticConfigSave(saveCtx, conflictRetry.patch, base, m.notice_saved_overwrite({}, lo));
    },
  } : null;

  const activeWt = read(activeWorktreeAtom), selectedWtPath = read(selectedWorktreeAtom);
  const scope = normalizeListScope(read(listScopeAtom)), focus = read(focusScopeAtom);
  const canDiagnose = tab === "timeline" && hostReady && !showSaveBar;
  const diagnosing = canDiagnose && drawerHost() === hostId && !leaseDrawerOpen;
  const activeWtSummary = activeWt
    ? { hostId: activeWt.hostId, path: activeWt.path, repoRoot: activeWt.repoRoot ?? null, displayName: activeWt.displayName, branch: activeWt.branch ?? null }
    : null;
  const resolvedRepoScope = resolveSettingsRepoScope({
    snap, hostId, scopeKey, isGlobalScope, activeWtSummary,
    resolveWorktreeDisplayName: (p) => resolveWorktreeDisplayName(p, null, snap),
  });
  const handleTabChange = (nextRaw: string) => {
    const next = normalizeTab(nextRaw);
    closeReviewDrawer();
    clearTransientReceipt();
    set(activeTab, next);
    if (timerRuntime.panelVisibleAtom) syncKeepAliveTimer(isPanelVisible());
    if (next !== "settings") { set(pickerAtom, CLOSED_PICKER); set(pendingScopeAtom, null); syncEmptyWorktreePreview(); return; }
    let curScope = curScopeRaw();
    const curDraft = read(draftAtom);
    if (curScope !== GLOBAL_SCOPE && !curDraft.dirty && activeWt && activeWt.hostId === hostId && snap) {
      const candidatePath = activeWt.repoRoot || activeWt.path;
      if (candidatePath && !snap.hiddenRepoPaths?.some((h) => sameScopePath(h, candidatePath))) {
        const canonicalTarget = canonicalizeScopeKey(candidatePath, snap.repos ?? [], snap.hiddenRepoPaths);
        if (canonicalTarget !== GLOBAL_SCOPE && !sameScopePath(canonicalTarget, curScope)) {
          curScope = canonicalTarget; set(settingsScopeAtom, canonicalTarget); set(pendingScopeAtom, null);
        }
      }
    }
    if (!(curDraft.dirty && curDraft.scope === curScope)) hydrateScopeFromCache(hostId, curScope, snap, { preserveDirty: true });
    hydrateSettingsSubTab(normalizeSettingsTab(read(settingsTabAtom)), hostId, false);
  };

  const renderSourceReset = (keys: readonly string[], dis: boolean) => (
    <SourceBadgeOrReset
      isGlobalScope={isGlobalScope} fieldSources={activePol?.fieldSources} keys={keys}
      disabled={dis} isDirty={isDirty} scopeLoading={scopeLoading} laneSaveInFlight={laneSaveInFlight}
      locale={locale} onUnset={handleUnsetRepoKeys}
    />
  );
  const qState = read(quotasStateAtom);
  const quotaSnapshots = qState.hostId === hostId ? qState.agents : (quotasCache.get(hostId)?.agents ?? []);
  const quotaInstalledAgents = qState.hostId === hostId ? qState.installedAgents : (quotasCache.get(hostId)?.installedAgents ?? []);
  const leasePresets = getLeaseTtlPresets(locale);
  const lastTimelineSync = snap?.timelineSyncedAt && Number.isFinite(Date.parse(snap.timelineSyncedAt)) ? snap.timelineSyncedAt : snap?.lastSuccessAt;
  const early = read(previewAtom);
  const timelinePreview = !snap && isRefreshing && early?.id === seqs.snapshot && early.preview.hostId === hostId &&
    early.preview.repoRoot === repoPath && normalizeListScope(read(listScopeAtom)) === "worktree" &&
    !selectedWtPath && activeWt?.hostId === hostId && activeWt.path === repoPath ? early.preview : null;
  const previewTargetWt = selectedWtPath || (activeWtSummary?.hostId === hostId ? activeWtSummary.path : (snap?.repoRoot ?? null));
  const previewKey = previewTargetWt ? `${hostId}::${normalizeWorktreePath(previewTargetWt)}` : "";
  const emptyPreviewState = read(emptyPreviewAtom);
  const makeCandidateEditor = (role: RoleKey, title: string, roleDesc: string) => (
    <CandidateEditor
      role={role} title={title} roleDesc={roleDesc}
      list={role === "oracle" ? draft.oracle : draft.reviewer}
      familyMode={role === "oracle" ? draft.oracleFamily : draft.reviewerFamily}
      quotaDraft={draft.quota} quotaSnapshots={quotaSnapshots}
      models={models} modelsLoading={mState.loading} modelsHostMatches={mState.hostId === hostId}
      modelsFetchedAt={mState.fetchedAt} modelsWarnings={mState.warnings} modelsError={mState.error}
      picker={picker} locked={locked} isDarkTheme={isDarkTheme} locale={locale}
      sourceResetNode={renderSourceReset([`roles.${role}`, `cross_family.${role}`], locked)}
      readLatestList={() => (role === "oracle" ? read(draftAtom).oracle : read(draftAtom).reviewer)}
      readPicker={() => read(pickerAtom)} setPicker={(next) => set(pickerAtom, next)}
      patchDraft={patchDraft} updateCandidates={updateCandidates} onRefreshModels={() => void loadModels(true)}
    />
  );

  return (
    <Box direction="column" gap="xs" height="100%" minHeight={0}>
      <Box direction="column" gap="xs" shrink={false}>
        <SplitRow>
          <Grow>
            <HRow wrap={headerStatus.countdown === true || headerStatus.text.length > 8}>
              <NoShrink><Heading level={2}>OwlGate</Heading></NoShrink>
              <Chip tone={headerStatus.tone} label={headerStatus.text} pill fit={headerStatus.countdown === true || headerStatus.text.length > 8} />
            </HRow>
          </Grow>
          <NoShrink>
            <HRow>
              <HostMenuTrigger label={formatLocalHostLabel(hostId, currentHost?.label ?? hostLabel, locale, true)} fullLabel={hostLabel} follow={follow} locale={locale} />
              <GhostIcon
                icon="refresh" label={m.common_refresh({}, lo)}
                tooltip={snap?.cliMissing ? `${m.header_refresh_tip({}, lo)} (${m.system_footer_cli_missing({}, lo)})` : m.header_refresh_tip({}, lo)}
                size="sm" disabled={isRefreshing} onPress={() => void refreshSnapshot(undefined, true)}
              />
              <IconButton
                icon="settings" label={m.common_settings({}, lo)}
                tooltip={tab === "settings" ? m.header_settings_back_tip({}, lo) : m.header_settings_open_tip({}, lo)}
                size="sm" variant={tab === "settings" ? "solid" : "ghost"} tone={tab === "settings" ? "accent" : "neutral"}
                onPress={() => handleTabChange(tab === "settings" ? "timeline" : "settings")}
              />
            </HRow>
          </NoShrink>
        </SplitRow>
        <HostMenu hosts={menuHosts} hostId={hostId} currentStatus={headerStatus} follow={follow} locale={locale} onFollow={followWorkspace} onPin={selectHost} />
        {snap && isStaleSnapshot && !persistentNotice && tab === "settings" && lastTimelineSync
          ? <Text muted size="xs">{m.timeline_stale_prior({ clock: formatClockTime(lastTimelineSync, locale) }, lo)}</Text>
          : null}
        {pendingTarget ? <PendingHostChange target={{ value: pendingTarget.hostId, label: formatLocalHostLabel(pendingTarget.hostId, pendingTarget.label, locale, true) }} hostId={hostId} disabled={isBusy || laneSaveInFlight} locale={locale} /> : null}
        <PanelNoticeSlots
          persistent={persistentNotice} receipt={notice} conflictOverwriteAction={conflictOverwriteAction}
          cliActionLocked={cliActionLocked} locale={locale}
          onDismissReceipt={() => { set(noticeAtom, null); set(conflictRetryAtom, null); }}
        />
      </Box>
      <Box direction="column" gap="sm" grow minHeight={0} scroll="y">
        {tab === "settings" ? (
          <Stack gap="sm">
            <SplitRow>
              <HRow>
                <Button variant="ghost" size="xs" onPress={() => handleTabChange("timeline")}>{m.settings_back_timeline({}, lo)}</Button>
                <Text size="sm" weight="semibold">{isDirty ? m.settings_title_dirty({}, lo) : m.settings_title({}, lo)}</Text>
              </HRow>
              <HRow>
                {read(configSaveInFlightAtom) > 0 ? <StatusPill tone="neutral" label={m.common_syncing({}, lo)} /> : null}
                {isDirty ? <StatusPill tone="warning" label={m.common_unsaved({}, lo)} /> : null}
              </HRow>
            </SplitRow>
            <Segmented
              items={[
                { id: "review", label: isDirty ? m.settings_tab_policy_dirty({}, lo) : m.settings_tab_policy({}, lo), active: sTab === "review", onPress: () => { clearTransientReceipt(); set(settingsTabAtom, "review"); hydrateSettingsSubTab("review", hostId, false); } },
                { id: "system", label: m.settings_tab_system({}, lo), active: sTab === "system", onPress: () => { clearTransientReceipt(); set(settingsTabAtom, "system"); hydrateSettingsSubTab("system", hostId, false); } },
              ]}
            />
            {sTab === "review" ? (
              <SettingsPolicyView
                snap={snap} isLoading={isLoading} hostReady={hostReady} isStaleSnapshot={isStaleSnapshot}
                scopeKey={scopeKey} isGlobalScope={isGlobalScope} isDirty={isDirty} isBusy={isBusy} locked={locked}
                laneSaveInFlight={laneSaveInFlight} pendingScope={read(pendingScopeAtom)} activePol={activePol}
                draft={draft} fieldErrors={draftCheck.fieldErrors}
                models={models} modelsLoading={mState.loading} modelsWarnings={mState.warnings}
                quotaSnapshots={quotaSnapshots} quotaInstalledAgents={quotaInstalledAgents}
                quotaLoading={qState.hostId === hostId && qState.loading && quotaSnapshots.length === 0}
                quotaError={qState.hostId === hostId ? qState.error : null}
                resolvedRepoScope={resolvedRepoScope} scriptTest={read(scriptTestStateAtom)}
                customTzMode={read(customTzModeAtom)} demoOpen={read(scriptDemoOpenAtom)} demoId={read(scriptDemoIdAtom)}
                isDarkTheme={isDarkTheme} locale={locale}
                reviewerEditor={makeCandidateEditor("reviewer", "Reviewer", m.settings_reviewer_desc({}, lo))}
                oracleEditor={makeCandidateEditor("oracle", "Oracle", m.settings_oracle_desc({}, lo))}
                rubricsSection={
                  <RubricsSection
                    rubricsCatalog={snap?.rubricsCatalog ?? []} rubricsDraft={draft.rubrics}
                    fieldSources={activePol?.fieldSources} isGlobalScope={isGlobalScope} hostId={hostId}
                    activeRepoScopeKey={resolvedRepoScope.activeRepoScopeKey}
                    locked={locked} suppressAccentPrimary={hasAnyAccentPrimary}
                    expandedId={read(expandedRubricIdAtom)} newOpen={read(newRubricOpenAtom)} newSlug={read(newRubricSlugAtom)}
                    locale={locale} renderSourceBadgeOrReset={renderSourceReset}
                    readLatestRubrics={() => read(draftAtom).rubrics} readNewSlug={() => read(newRubricSlugAtom)}
                    setExpandedId={(id) => set(expandedRubricIdAtom, id)} setNewOpen={(o) => set(newRubricOpenAtom, o)} setNewSlug={(s) => set(newRubricSlugAtom, s)}
                    patchDraft={patchDraft} applySnapshot={(s) => applySnapshot(s, false)} setNotice={(n) => set(noticeAtom, n)}
                  />
                }
                renderSourceBadgeOrReset={renderSourceReset}
                readLatestQuota={() => read(draftAtom).quota} readLatestDelegation={() => read(draftAtom).delegation}
                readScriptTest={() => read(scriptTestStateAtom)} patchDraft={patchDraft}
                onSwitchScopeSegment={(next) => { if (next !== scopeKey) { if (isDirty) set(pendingScopeAtom, next); else applyScopeSwitch(next); } }}
                onConfirmDiscardScope={applyScopeSwitch} onCancelPendingScope={() => set(pendingScopeAtom, null)}
                onUnsetKeys={handleUnsetRepoKeys} onRefreshQuotas={() => void loadQuotas(true)}
                onSetCustomTzMode={(en) => set(customTzModeAtom, en)} onSetScriptTest={(st) => set(scriptTestStateAtom, st)}
                onSetDemoOpen={(o) => set(scriptDemoOpenAtom, o)} onSetDemoId={(id) => set(scriptDemoIdAtom, id)}
                onTestDelegationScript={() => void testDelegationScript(locale)}
                onSaveScriptDemo={(demo) => saveScriptDemo(demo, locale)}
                onCopyText={(t, ok) => copyTextWithNotice(t, ok, locale)}
              />
            ) : (
              <SystemTab
                hostId={hostId} hostLabel={hostLabel} currentHost={currentHost} snap={snap}
                isLoading={isLoading} isRefreshing={isRefreshing} isStaleSnapshot={isStaleSnapshot} lastFetchErr={lastFetchErr}
                isBusy={isBusy} isPinging={read(pingingAtom)} isCheckingUpdate={read(checkingUpdateAtom)} pendingAction={pending}
                cliIsOutdated={cliIsOutdated} cliIsNewer={cliIsNewer} cliActionLocked={cliActionLocked} targetCliVersion={targetCliVersion}
                locale={locale} localePref={localePref}
                models={models} modelsHostMatches={mState.hostId === hostId} modelsFetchedAt={mState.fetchedAt} modelsWarnings={mState.warnings}
                diag={diag}
                diagnostics={[...mState.warnings, ...(snap?.hostError ? [`host: ${snap.hostError}`] : []), ...(activePol?.error ? [`policy: ${activePol.error}`] : [])]}
                suppressAccentPrimary={hasAnyAccentPrimary}
                guidanceCard={
                  <GuidanceCard
                    hostId={hostId} hostReady={hostReady} isBusy={isBusy} isDarkTheme={isDarkTheme} locale={locale}
                    gState={read(guidanceStateAtom)} gBusy={read(guidanceBusyAtom)}
                    readCurHost={curHost} readGuidanceState={() => read(guidanceStateAtom)}
                    readCachedGuidance={(h) => guidanceCache.get(h)?.status ?? null}
                    saveCachedGuidance={(h, st) => guidanceCache.set(h, { status: st, fetchedAtMs: Date.now() })}
                    clearCachedGuidance={(h) => guidanceCache.del(h)}
                    setGuidanceState={(st) => set(guidanceStateAtom, st)}
                    readGuidanceBusy={() => read(guidanceBusyAtom)} setGuidanceBusy={(k) => set(guidanceBusyAtom, k)}
                    setNotice={(n) => set(noticeAtom, n)} onRefreshGuidance={() => void loadGuidanceStatus(true)}
                  />
                }
                worktreeBadgeCard={
                  <WorktreeBadgeCard
                    badgeCfg={snap?.worktreeBadge ?? DEFAULT_BADGE_CFG} disabled={!hostReady || Boolean(snap?.cliMissing)}
                    tipOpen={read(worktreeBadgeTipOpenAtom)} locale={locale}
                    onToggleTip={() => set(worktreeBadgeTipOpenAtom, !read(worktreeBadgeTipOpenAtom))}
                    onToggleEnabled={(checked) => toggleWorktreeBadge(checked, snap, repoPath, locale)}
                  />
                }
                readCurHost={curHost} onPing={() => void pingActiveHost(locale)}
                onChangeLocale={changePanelLocale}
                onInstallCli={(opts) => installHostCli(repoPath, locale, opts)}
                onCheckUpdate={() => checkHostCliUpdate(repoPath, locale)}
                cliAutoUpdateTipOpen={read(cliAutoUpdateTipOpenAtom)}
                onToggleCliAutoUpdateTip={() => set(cliAutoUpdateTipOpenAtom, !read(cliAutoUpdateTipOpenAtom))}
                onToggleCliAutoUpdate={(checked) => toggleCliAutoUpdate(checked, repoPath, locale)}
                onUpdatePlugin={() => void updateOwlGatePlugin(locale)}
                onReloadDiagnostics={loadDiagnostics}
                onCopyText={(t, ok) => copyTextWithNotice(t, ok, locale)}
                setNotice={(n) => set(noticeAtom, n)}
              />
            )}
          </Stack>
        ) : (
          <TimelineView
            snap={snap ?? timelinePreview} isLoading={isLoading && !timelinePreview} hostId={hostId} hostLabel={hostLabel} scope={scope}
            activeWt={activeWtSummary} selectedWorktreePath={selectedWtPath} expandedStepKey={timelinePreview ? null : read(expandedStepAtom)}
            jumpingStepKey={read(jumpingStepKeyAtom)} reviewingCaseId={read(reviewingCaseIdAtom)} models={models} isStaleSnapshot={Boolean(timelinePreview) || isStaleSnapshot}
            hideInlineStale={Boolean(timelinePreview) || persistentNotice?.kind === "stale"}
            suppressAccentPrimary={hasAnyAccentPrimary || diagnosing}
            lastSuccessClock={lastTimelineSync ? formatClockTime(lastTimelineSync, locale) : null}
            emptyPreview={emptyPreviewState.key === previewKey ? emptyPreviewState.preview : null}
            locale={locale} localePref={localePref}
            attentionOnly={focus?.host === hostId && focus.scope === scope}
            onFilter={(enabled) => set(focusScopeAtom, enabled ? { host: hostId, scope } : null)}
            returnScope={selectedWtPath ? read(returnScopeAtom) : null}
            onReturn={(next) => setScope(next, true)}
            onScopeChange={(next) => setScope(next, Boolean(selectedWtPath))}
            onSelectWorktree={(wtPath) => { invalidateNavigation(); set(returnScopeAtom, scope); set(selectedWorktreeAtom, wtPath); setScope("worktree"); }}
            onToggleStep={(stepKey) => set(expandedStepAtom, read(expandedStepAtom) === stepKey ? null : stepKey)}
            onJumpStep={(step: PipelineStepView, worktreePath: string, mode: "open" | "resume" = step.verdict === "running" || step.sessionAlive ? "open" : "resume") => void handleJump({
              stepKey: step.key,
              workspaceId: activeWt && activeWt.hostId === hostId && normalizeWorktreePath(activeWt.path) === normalizeWorktreePath(worktreePath) ? (activeWt.workspaceId ?? null) : null,
              sessionId: step.sessionId, terminalHandle: step.terminalHandle, worktreePath,
              agent: step.agent, startedAt: step.startedAt, running: mode === "open", allowResume: mode !== "open",
            })}
            onOpenFile={(worktreePath, file, line) => void handleOpenFindingFile(worktreePath, file, line)}
            onOpenPolicySettings={() => { set(settingsTabAtom, "review"); handleTabChange("settings"); }}
            onCopyCommand={(cmd) => copyTextWithNotice(cmd, m.timeline_why_copied({ cmd }, lo), locale)}
            {...(hostReady ? { onReviewDecision: (caseId, action) => reviewDelegationDecision(caseId, action, repoPath, locale) } : {})}
          />
        )}
      </Box>
      {diagnosing && snap ? <ReviewDrawer snap={snap} scope={scope} hostLabel={hostLabel} activeWt={activeWtSummary}
        selected={selectedWtPath} locale={locale} primary={!hasAnyAccentPrimary}
        onCopy={(text) => copyTextWithNotice(text, m.review_diag_copied({}, lo), locale)} /> : null}
      <PanelFooter
        diagnostics={canDiagnose ? versionAction(hostId, scope, locale) : null}
        snap={snap} hostReady={hostReady} locale={locale} isBusy={isBusy} pendingAction={pending}
        cliIsOutdated={cliIsOutdated} cliActionLocked={cliActionLocked} targetCliVersion={targetCliVersion}
        effectivePresence={effectivePresence} activeLease={activeLease} repoPath={repoPath}
        repoDelegationDisabled={repoDelegationDisabled} globalDelegationDisabled={globalDelegationDisabled}
        leaseDrawerOpen={leaseDrawerOpen} leasePreset={read(leaseTtlPresetAtom)} leasePresets={leasePresets}
        leaseScope={read(leaseScopeAtom)}
        showSaveBar={showSaveBar} canSave={canSave} draftOk={draftCheck.ok} draftReason={draftCheck.ok ? null : draftCheck.reason}
        hasTopAccentPrimary={Boolean(persistentNotice?.hasAccentPrimary)}
        onSaveConfig={() => { set(pendingHostAtom, null); if (!scopeLoading && activePol && draftCheck.ok && draftCheck.hasChanges) runOptimisticConfigSave(saveCtx, draftCheck.patch, activePol, m.notice_saved({}, lo)); }}
        onDiscardConfig={() => { set(pendingHostAtom, null); const resetPol = livePol ?? activePol; if (resetPol) syncDraftFromPolicy(resetPol, scopeKey, hostId); set(scriptTestStateAtom, IDLE_SCRIPT_TEST); set(pickerAtom, { ...read(pickerAtom), open: null }); }}
        onInstallCli={() => installHostCli(repoPath, locale)}
        onUpdatePlugin={() => void updateOwlGatePlugin(locale)}
        onSetPaused={(paused) => toggleHostPaused(paused, repoPath, locale)}
        onToggleLeaseDrawer={() => { closeReviewDrawer(); set(hostMenuOpenAtom, false); const next = !read(leaseDrawerOpenAtom); if (next) set(leaseScopeAtom, repoPath && !repoDelegationDisabled ? "repo" : "global"); set(leaseDrawerOpenAtom, next); }}
        onCloseLeaseDrawer={() => set(leaseDrawerOpenAtom, false)}
        onSelectLeasePreset={(id) => set(leaseTtlPresetAtom, id)}
        onSelectLeaseScope={(sc) => set(leaseScopeAtom, sc)}
        onGrantLease={() => grantDelegationLease(leasePresets, repoPath, locale, repoDelegationDisabled)}
        onRevokeLease={() => revokeDelegationLease(repoPath, locale)}
      />
    </Box>
  );
}
