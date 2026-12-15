import { env, files, plugin, read, set, type Atom } from "orca";
import { isLocalePreference, m, resolveLocale, type LocalePreference, type SupportedLocale } from "../i18n/index.js";
import type {
  V1ActionResult, V1DelegationLeaseActionResult, V1DelegationTestScriptResponse,
  V1JumpResult, V1OpenFileResponse, V1PanelSnapshot, V1PingResult, V1UpdatePluginResult,
  WorktreeBadgeConfig, WorktreeBadgeStyle,
} from "../v1-panel-service.js";
import { scopedCacheKey, type ConfigSaveContext } from "./config-save.js";
import { parseQuietWindowText, type DelegationScriptDemo, type LeaseTtlPreset } from "./delegation.js";
import { IDLE_SCRIPT_TEST } from "./delegation-section.js";
import { DEFAULT_BADGE_CFG } from "./guidance-card.js";
import { loadDiagnostics, loadScopedPolicy, refreshSnapshot } from "./panel-loaders.js";
import { applySnapshot } from "./panel-snapshot.js";
import {
  checkingUpdateAtom, cliAutoUpdateTrack, configSaveInFlightAtom, conflictRetryAtom, curHost,
  curLocale, curScopeRaw, deleteRecordKey, displayOverlaySnapshotAtom, draftAtom, errMsg,
  hostCache, INSTALL_TIMEOUT_MS, invalidateHostRepoScopedCache, isHostSnap,
  isSettingsTabActive, jumpingStepKeyAtom, lastFetchErrorAtom, leaseDrawerOpenAtom,
  leaseScopeAtom, leaseTtlPresetAtom, liveSnapshotAtom, localePrefAtom,
  normalizeSettingsTab, noticeAtom, patchHostSnapshotsInPlace, pauseTrack, pendingActionAtom,
  pendingScopeAtom, pickerAtom, pingingAtom, readDisplayedSnapshot, rememberScopedPolicy,
  REQ_TIMEOUT_MS, reviewingCaseIdAtom, scopedPolicyAtom, scopedPolicyCacheAtom,
  scriptTestStateAtom, seqs, settingsScopeAtom, settingsTabAtom, staleSnapshotAtom,
  syncDraftFromPolicy, syncWorkerLocale, worktreeBadgeTrack, writeSnapshotAtoms, type SwitchTrack,
} from "./panel-store.js";
import { GLOBAL_SCOPE, type NoticeView, type Tone } from "./primitives.js";

export async function handleJump(target: {
  readonly stepKey?: string; readonly workspaceId?: string | null;
  readonly sessionId: string | null; readonly terminalHandle: string | null; readonly worktreePath: string;
  readonly agent: string | null; readonly startedAt: string; readonly running: boolean; readonly allowResume?: boolean;
}): Promise<void> {
  if (read(jumpingStepKeyAtom) !== null) return;
  const seq = seqs.navigation;
  const lockKey = target.stepKey || target.sessionId || target.worktreePath || "__jump__";
  set(jumpingStepKeyAtom, lockKey);
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1JumpResult>("v1.jump", {
      sessionId: target.sessionId, terminalHandle: target.terminalHandle, worktreePath: target.worktreePath,
      ...(target.workspaceId ? { workspaceId: target.workspaceId } : {}),
      agent: target.agent, startedAt: target.startedAt, running: target.running,
      ...(target.allowResume !== undefined ? { allowResume: target.allowResume } : {}), hostId: curHost(), locale: curLocale(),
    });
    if (seq === seqs.navigation && res?.message) set(noticeAtom, { tone: !res.ok ? (res.mode === "error" ? "danger" : "warning") : "neutral", text: res.message });
  } catch (err) { if (seq === seqs.navigation) set(noticeAtom, { tone: "danger", text: errMsg(err, m.notice_jump_failed({}, { locale: curLocale() })) }); }
  finally { if (seq === seqs.navigation && read(jumpingStepKeyAtom) === lockKey) set(jumpingStepKeyAtom, null); }
}

export async function handleOpenFindingFile(worktreePath: string, file: string, line: number | null): Promise<void> {
  const seq = seqs.navigation;
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1OpenFileResponse>("v1.openFile", { hostId: curHost(), worktreePath, file, line, locale: curLocale() });
    if (seq === seqs.navigation && !res?.ok) set(noticeAtom, { tone: "warning", text: res?.message ?? m.notice_open_file_failed({}, { locale: curLocale() }) });
  } catch (err) { if (seq === seqs.navigation) set(noticeAtom, { tone: "warning", text: errMsg(err, m.notice_open_file_failed({}, { locale: curLocale() })) }); }
}

export async function runHostAction<T extends V1ActionResult = V1ActionResult>(
  key: string,
  method: string,
  payload: Record<string, unknown>,
  fallbackOk: string,
  opts: {
    readonly timeoutMs?: number;
    readonly busyAtom?: Atom<boolean>;
    readonly busyKeyAtom?: Atom<string | null>;
    readonly failText?: string;
    readonly reloadDiagOnHost?: boolean;
    readonly onSuccess?: (res: T) => NoticeView | undefined;
    readonly onErrorTone?: (errText: string) => Tone;
    readonly onSettled?: () => void;
  } = {},
): Promise<boolean> {
  const actionHost = curHost(), fail = opts.failText ?? m.common_operation_failed({}, { locale: curLocale() });
  const strAtom = opts.busyKeyAtom ?? pendingActionAtom;
  if (opts.busyAtom) set(opts.busyAtom, true); else set(strAtom, key);
  set(noticeAtom, null);
  try {
    const res = await plugin.request<T>(method, { hostId: actionHost, locale: curLocale(), ...payload }, { timeoutMs: opts.timeoutMs ?? REQ_TIMEOUT_MS });
    if (curHost() !== actionHost) { if (res?.snapshot) applySnapshot(res.snapshot, true); return Boolean(res?.ok); }
    if (res?.snapshot) applySnapshot(res.snapshot, false);
    opts.onSettled?.();
    if (res?.ok) {
      set(noticeAtom, opts.onSuccess?.(res) ?? { tone: "success", text: res.message ?? fallbackOk });
      return true;
    }
    const errStr = res?.error ?? res?.message ?? fail;
    set(noticeAtom, { tone: opts.onErrorTone?.(res?.error ?? "") ?? "danger", text: errStr });
    return false;
  } catch (err) {
    if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text: errMsg(err, fail) });
    return false;
  } finally {
    if (opts.busyAtom) set(opts.busyAtom, false);
    else if (read(strAtom) === key) set(strAtom, null);
    if (opts.reloadDiagOnHost && curHost() === actionHost) void loadDiagnostics();
  }
}

export function runOptimisticHostSwitch<T extends boolean | WorktreeBadgeConfig>(opts: {
  readonly method: "v1.pause.set" | "v1.worktreeBadge.set" | "v1.cliAutoUpdate.set"; readonly payload: Record<string, unknown>;
  readonly value: T; readonly track: SwitchTrack<T>; readonly readField: (s: V1PanelSnapshot) => T;
  readonly patchField: (s: V1PanelSnapshot, v: T) => V1PanelSnapshot; readonly okText: string; readonly failText: string;
  readonly repoPath: string; readonly locale: SupportedLocale;
}): void {
  const actionHost = curHost(), { reqSeq, confirmedSeq, rollback, optimistic } = opts.track;
  const reqId = (reqSeq.get(actionHost) ?? 0) + 1;
  reqSeq.set(actionHost, reqId);
  const prevSnap = readDisplayedSnapshot();
  if (!rollback.has(actionHost) && isHostSnap(prevSnap, actionHost)) rollback.set(actionHost, opts.readField(prevSnap));
  optimistic.set(actionHost, opts.value);
  if (isHostSnap(prevSnap, actionHost)) patchHostSnapshotsInPlace(actionHost, (s) => opts.patchField(s, opts.value), { includePanelAtoms: true });
  set(noticeAtom, null);
  const failRollback = (text: string) => {
    const rv = rollback.has(actionHost) ? rollback.get(actionHost)! : null;
    rollback.delete(actionHost); optimistic.delete(actionHost);
    if (rv !== null) patchHostSnapshotsInPlace(actionHost, (s) => opts.patchField(s, rv));
    if (curHost() === actionHost) set(noticeAtom, { tone: "danger", text });
  };
  void plugin.request<V1ActionResult>(opts.method, { hostId: actionHost, ...opts.payload, ...(opts.repoPath ? { repoRoot: opts.repoPath } : {}), locale: opts.locale }, { timeoutMs: REQ_TIMEOUT_MS })
    .then((res) => {
      if (reqSeq.get(actionHost) !== reqId) {
        if (res?.ok && optimistic.has(actionHost) && reqId > (confirmedSeq.get(actionHost) ?? 0)) {
          confirmedSeq.set(actionHost, reqId);
          rollback.set(actionHost, res.snapshot ? opts.readField(res.snapshot) : opts.value);
        }
        return;
      }
      if (!res?.ok) { failRollback(res?.error ?? res?.message ?? opts.failText); return; }
      rollback.delete(actionHost); optimistic.delete(actionHost);
      if (reqId > (confirmedSeq.get(actionHost) ?? 0)) confirmedSeq.set(actionHost, reqId);
      const stillOnHost = curHost() === actionHost;
      if (res.snapshot) applySnapshot(res.snapshot, !stillOnHost);
      else { const pc = hostCache.get(actionHost); if (pc) hostCache.set(actionHost, { ...pc, snapshot: opts.patchField(pc.snapshot, opts.value) }); }
      if (stillOnHost) set(noticeAtom, { tone: "success", text: res.message ?? opts.okText });
    })
    .catch((err) => { if (reqSeq.get(actionHost) === reqId) failRollback(errMsg(err, opts.failText)); });
}

export const copyTextWithNotice = (text: string, okText: string, locale: SupportedLocale) => {
  const lo = { locale }, seq = seqs.navigation;
  const notify = (notice: NoticeView) => { if (seq === seqs.navigation) set(noticeAtom, notice); };
  void plugin.request<{ readonly ok: boolean }>("diagnostics.copy", { text }, { timeoutMs: 10_000 })
    .then((res) => notify(res?.ok ? { tone: "success", text: okText } : { tone: "warning", text: m.notice_copy_no_clipboard({}, lo) }))
    .catch((err) => notify({ tone: "danger", text: m.notice_copy_failed({ detail: errMsg(err, String(err)) }, lo) }));
};

export async function pingActiveHost(locale: SupportedLocale): Promise<void> {
  const lo = { locale }, targetHost = curHost();
  set(pingingAtom, true);
  try {
    const res = await plugin.request<V1PingResult>("v1.ping", { hostId: targetHost }, { timeoutMs: REQ_TIMEOUT_MS });
    if (curHost() !== targetHost) return;
    if (res?.connectionStats) patchHostSnapshotsInPlace(targetHost, (s) => ({ ...s, connectionStats: res.connectionStats! }), { includePanelAtoms: true });
    if (!res?.ok) set(noticeAtom, { tone: "warning", text: res?.error ?? m.system_conn_ping_failed({}, lo) });
  } catch (err) {
    if (curHost() === targetHost) set(noticeAtom, { tone: "danger", text: m.system_conn_ping_failed_detail({ detail: errMsg(err, String(err)) }, lo) });
  } finally {
    set(pingingAtom, false);
  }
}

export async function testDelegationScript(locale: SupportedLocale): Promise<void> {
  const lo = { locale }, actionHost = curHost(), curDel = read(draftAtom).delegation, scriptPath = curDel.script.trim();
  if (!scriptPath) return;
  const tz = curDel.timezone.trim() || "Asia/Shanghai";
  const parsedQw = parseQuietWindowText(curDel.quietWindowText, curDel.timezone, locale);
  const startedQuietText = curDel.quietWindowText, startedTz = curDel.timezone;
  const matchesStartedDraft = () => {
    const latest = read(draftAtom).delegation;
    return curHost() === actionHost && latest.script.trim() === scriptPath && latest.quietWindowText === startedQuietText && latest.timezone === startedTz;
  };
  set(scriptTestStateAtom, { testing: true, script: scriptPath, ok: null });
  try {
    const res = await plugin.request<V1DelegationTestScriptResponse>(
      "v1.delegation.testScript",
      { hostId: actionHost, script: scriptPath, timezone: tz, ...(parsedQw.ok ? { quietWindow: parsedQw.value } : {}), locale },
      { timeoutMs: 10_000 },
    );
    if (!matchesStartedDraft()) return;
    if (res?.ok) {
      set(scriptTestStateAtom, {
        testing: false, script: scriptPath, ok: true,
        ...(res.state ? { state: res.state } : {}), ...(res.reason !== undefined ? { reason: res.reason } : {}),
      });
    } else set(scriptTestStateAtom, { testing: false, script: scriptPath, ok: false, error: res?.error ?? m.delegation_script_test_failed({}, lo) });
  } catch (err) {
    if (matchesStartedDraft()) set(scriptTestStateAtom, { testing: false, script: scriptPath, ok: false, error: errMsg(err, m.delegation_script_test_failed({}, lo)) });
  }
}

export function saveScriptDemo(demo: DelegationScriptDemo, locale: SupportedLocale): void {
  const lo = { locale };
  if (files && typeof files.saveAs === "function") {
    void files.saveAs({ suggestedName: demo.fileName, mimeType: "text/javascript", data: demo.code })
      .then((res) => { if (res?.status === "saved") set(noticeAtom, { tone: "success", text: m.delegation_demo_saved({ fileName: demo.fileName }, lo) }); })
      .catch(() => copyTextWithNotice(demo.code, m.delegation_demo_save_failed_copied({ fileName: demo.fileName }, lo), locale));
    return;
  }
  copyTextWithNotice(demo.code, m.delegation_copied_demo({ fileName: demo.fileName }, lo), locale);
}

export function installHostCli(repoPath: string, locale: SupportedLocale, opts?: { readonly reinstall?: boolean }): void {
  const lo = { locale };
  void runHostAction(
    opts?.reinstall ? "reinstall-cli" : "install-cli", "v1.installCli",
    { ...(opts?.reinstall ? { reinstall: true } : {}), ...(repoPath ? { repoRoot: repoPath } : {}) },
    opts?.reinstall ? m.notice_cli_reinstalled({}, lo) : m.notice_cli_updated({}, lo), { timeoutMs: INSTALL_TIMEOUT_MS },
  ).then(() => { if (isSettingsTabActive() && normalizeSettingsTab(read(settingsTabAtom)) === "system") void loadDiagnostics(); });
}

export function checkHostCliUpdate(repoPath: string, locale: SupportedLocale): void {
  const lo = { locale };
  void runHostAction(
    "check-update", "v1.checkUpdate", repoPath ? { repoRoot: repoPath } : {}, m.notice_update_check_done({}, lo),
    { busyAtom: checkingUpdateAtom, failText: m.notice_update_check_failed({}, lo), reloadDiagOnHost: true },
  );
}

export function toggleCliAutoUpdate(enabled: boolean, repoPath: string, locale: SupportedLocale): void {
  const lo = { locale };
  runOptimisticHostSwitch({
    method: "v1.cliAutoUpdate.set",
    payload: { enabled },
    value: enabled,
    track: cliAutoUpdateTrack,
    readField: (s) => s.cliAutoUpdate?.enabled ?? true,
    patchField: (s, v) => ({ ...s, cliAutoUpdate: { ...(s.cliAutoUpdate ?? { enabled: v }), enabled: v } }),
    okText: enabled ? m.notice_cli_auto_update_on({}, lo) : m.notice_cli_auto_update_off({}, lo),
    failText: m.notice_cli_auto_update_failed({}, lo),
    repoPath,
    locale,
  });
}

export async function updateOwlGatePlugin(locale: SupportedLocale): Promise<void> {
  const lo = { locale }, actionHost = curHost();
  set(pendingActionAtom, "update-plugin");
  set(noticeAtom, null);
  try {
    const res = await plugin.request<V1UpdatePluginResult>("v1.updatePlugin", { hostId: actionHost, locale }, { timeoutMs: 70_000 });
    if (curHost() !== actionHost) {
      if (res?.snapshot) applySnapshot(res.snapshot, true);
      return;
    }
    if (res?.snapshot) applySnapshot(res.snapshot, false);
    if (res?.ok) {
      set(noticeAtom, { tone: "success", text: res.message ?? m.notice_plugin_updating_reloading({}, lo) });
      return;
    }
    const tone: Tone = res?.status === "approval_required" || res?.status === "dev_install" ? "warning" : "danger";
    set(noticeAtom, { tone, text: res?.error ?? res?.message ?? m.notice_plugin_update_failed({}, lo) });
  } catch (err) {
    if (curHost() !== actionHost) return;
    const raw = err instanceof Error ? err.message : String(err);
    if (/disconnect|closed|abort|unloaded|disposed|restart/i.test(raw)) {
      set(noticeAtom, { tone: "neutral", text: m.notice_plugin_updating_reloading({}, lo) });
    } else {
      set(noticeAtom, { tone: "danger", text: errMsg(err, m.notice_plugin_update_failed({}, lo)) });
    }
  } finally {
    if (read(pendingActionAtom) === "update-plugin") set(pendingActionAtom, null);
    if (isSettingsTabActive() && normalizeSettingsTab(read(settingsTabAtom)) === "system" && curHost() === actionHost) {
      void loadDiagnostics();
    }
  }
}

export function changePanelLocale(raw: string): void {
  const nextPref: LocalePreference = isLocalePreference(raw) ? raw : "auto";
  set(localePrefAtom, nextPref);
  set(noticeAtom, null);
  void syncWorkerLocale(nextPref, resolveLocale(nextPref, env?.locale)).then(() => {
    if (curHost() === "local") void refreshSnapshot(undefined, false, { silent: true });
  });
}

export function toggleHostPaused(paused: boolean, repoPath: string, locale: SupportedLocale): void {
  const lo = { locale };
  runOptimisticHostSwitch({
    method: "v1.pause.set", payload: { paused }, value: paused, track: pauseTrack,
    readField: (s) => s.paused, patchField: (s, v) => ({ ...s, paused: v }),
    okText: paused ? m.notice_paused_on({}, lo) : m.notice_paused_off({}, lo), failText: m.notice_pause_failed({}, lo),
    repoPath, locale,
  });
}

export function toggleWorktreeBadge(checked: boolean, snap: V1PanelSnapshot | null, repoPath: string, locale: SupportedLocale): void {
  const lo = { locale }, cur = snap?.worktreeBadge ?? DEFAULT_BADGE_CFG;
  const nextCfg: WorktreeBadgeConfig = { enabled: checked, style: cur.style as WorktreeBadgeStyle };
  runOptimisticHostSwitch({
    method: "v1.worktreeBadge.set", payload: { enabled: checked }, value: nextCfg, track: worktreeBadgeTrack,
    readField: (s) => s.worktreeBadge ?? DEFAULT_BADGE_CFG, patchField: (s, v) => ({ ...s, worktreeBadge: v }),
    okText: checked ? m.notice_badge_enabled({}, lo) : m.notice_badge_disabled({}, lo), failText: m.notice_badge_failed({}, lo),
    repoPath, locale,
  });
}

export function grantDelegationLease(
  leasePresets: readonly LeaseTtlPreset[],
  repoPath: string,
  locale: SupportedLocale,
  repoDelegationDisabled = false,
): void {
  const lo = { locale };
  const preset = leasePresets.find((pr) => pr.id === read(leaseTtlPresetAtom)) ?? leasePresets[1]!;
  const chosenScope: "repo" | "global" = read(leaseScopeAtom) === "repo" && repoPath && !repoDelegationDisabled ? "repo" : "global";
  void runHostAction<V1DelegationLeaseActionResult>(
    "grant-lease", "v1.delegation.grantLease",
    {
      ...(repoPath ? { repoRoot: repoPath } : {}), scopeType: chosenScope,
      ...(preset.forDuration ? { forDuration: preset.forDuration } : {}),
      ...(preset.untilClock ? { untilClock: preset.untilClock } : {}),
    },
    m.delegation_granted({}, lo),
    {
      failText: m.delegation_grant_failed({}, lo),
      onSuccess: () => {
        set(leaseDrawerOpenAtom, false);
        return undefined;
      },
    },
  );
}

export function revokeDelegationLease(repoPath: string, locale: SupportedLocale): void {
  const lo = { locale };
  void runHostAction(
    "revoke-lease", "v1.delegation.revokeLease", repoPath ? { repoRoot: repoPath } : {}, m.delegation_revoked({}, lo),
    { failText: m.delegation_revoke_failed({}, lo), onSettled: () => set(leaseDrawerOpenAtom, false) },
  );
}

export function reviewDelegationDecision(caseId: string, action: "accept" | "rollback", repoPath: string, locale: SupportedLocale): void {
  const lo = { locale };
  void runHostAction(
    caseId, "v1.delegation.reviewDecision", { caseId, action, ...(repoPath ? { repoRoot: repoPath } : {}) },
    action === "accept" ? m.delegation_review_accept_ok({}, lo) : m.delegation_review_rollback_ok({}, lo),
    {
      busyKeyAtom: reviewingCaseIdAtom, failText: m.delegation_review_failed({}, lo),
      onErrorTone: (errStr) => (errStr.includes("需人工执行") || /manual (?:execution|rollback|compensation)/i.test(errStr) ? "warning" : "danger"),
    },
  );
}

export function makeConfigSaveCtx(scopeKey: string, locale: SupportedLocale): ConfigSaveContext {
  return {
    scopeKey, locale,
    readCurHost: curHost, readCurScopeRaw: curScopeRaw, isSettingsTabActive,
    readDisplayedSnapshot, isHostSnap,
    readDraft: () => read(draftAtom), setDraft: (next) => set(draftAtom, next), syncDraftFromPolicy,
    setScopedPolicy: (entry) => set(scopedPolicyAtom, entry),
    setSettingsScope: (sc) => set(settingsScopeAtom, sc),
    setPendingScope: (sc) => set(pendingScopeAtom, sc),
    setConflictRetry: (val) => set(conflictRetryAtom, val),
    setPendingAction: (k) => set(pendingActionAtom, k),
    readPendingAction: () => read(pendingActionAtom),
    adjustSaveInFlight: (d) => set(configSaveInFlightAtom, Math.max(0, read(configSaveInFlightAtom) + d)),
    closePickerOpen: () => set(pickerAtom, { ...read(pickerAtom), open: null }),
    setNotice: (n) => set(noticeAtom, n),
    setStaleError: (hostError) => { set(staleSnapshotAtom, true); set(liveSnapshotAtom, false); if (hostError) set(lastFetchErrorAtom, hostError); },
    setDisplayOverlay: (s) => set(displayOverlaySnapshotAtom, s),
    setRawSnapshotAndCache: (h, s) => {
      const prevCache = hostCache.get(h);
      if (prevCache) hostCache.set(h, { ...prevCache, snapshot: s });
      set(displayOverlaySnapshotAtom, null); writeSnapshotAtoms(s);
    },
    applySnapshot: (s, fromPush) => applySnapshot(s, fromPush),
    patchHostSnapshotsInPlace,
    rememberScopedPolicy: (h, sc, pol) => rememberScopedPolicy(h, sc, pol),
    invalidateHostRepoScopedCache,
    clearGlobalScopedCache: (h) => deleteRecordKey(scopedPolicyCacheAtom, scopedCacheKey(h, GLOBAL_SCOPE)),
    loadScopedPolicy: (sc, o) => { void loadScopedPolicy(sc, o); },
    clearScriptTest: () => set(scriptTestStateAtom, IDLE_SCRIPT_TEST),
  };
}
