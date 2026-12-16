import { Button, CodeView, Collapsible, env, files, plugin, RelativeTime, Row, Select, Separator, Skeleton, Spinner, Stack, Switch, Text, type OrcaNode } from "orca";
import {
  formatRelativeTimeCompact, m, shouldUseNativeRelativeTime, type LocalePreference, type SupportedLocale,
} from "../i18n/index.js";
import type { HostOptionView, ModelOptionView, V1DiagnosticsExportResponse, V1PanelSnapshot } from "../v1-panel-service.js";
import { clearSwitches, copyDiagnostics, withSwitches } from "./sync-trace.js";
import { syncBadge } from "../sync-state.js";
import { formatClockTime, formatLatencySec } from "./format.js";
import {
  Btn, buildManualUpgradeCmd, CopyPathRow, GhostIcon, Grow, HRow, Muted,
  NoShrink, SplitRow, StatusPill, SysCard, SysRow, type NoticeView, type Tone,
} from "./primitives.js";

export interface DiagHostState {
  readonly hostId: string | null;
  readonly loading: boolean;
  readonly count: number;
  readonly warnCount: number;
  readonly reportText: string;
}

export function buildFallbackDiagText(hostId: string, snap: V1PanelSnapshot | null, warnings: readonly string[]): string {
  return [
    "=== OwlGate Diagnostics ===", `Generated: ${new Date().toISOString()}`, `Active Host: ${/^[\w.:-]{1,80}$/.test(hostId) ? hostId : "[host]"} (CLI=${snap?.cliVersion ?? "unknown"})`,
    `Last successful sync: ${snap?.lastSuccessAt ?? "unknown"}`,
    `modelWarnings=${warnings.length} hostError=${Boolean(snap?.hostError)} policyError=${Boolean(snap?.policy?.error)}`, "",
  ].join("\n");
}

export function SystemTab(p: {
  readonly hostId: string;
  readonly hostLabel: string;
  readonly currentHost: HostOptionView | undefined;
  readonly snap: V1PanelSnapshot | null;
  readonly isLoading: boolean;
  readonly isRefreshing: boolean;
  readonly isStaleSnapshot: boolean;
  readonly lastFetchErr: string | null;
  readonly isBusy: boolean;
  readonly isPinging: boolean;
  readonly isCheckingUpdate: boolean;
  readonly pendingAction: string | null;
  readonly cliIsOutdated: boolean;
  readonly cliIsNewer: boolean;
  readonly cliActionLocked: boolean;
  readonly targetCliVersion: string | null;
  readonly followWorkspace: boolean;
  readonly locale: SupportedLocale;
  readonly localePref: LocalePreference;
  readonly models: readonly ModelOptionView[];
  readonly modelsHostMatches: boolean;
  readonly modelsFetchedAt: number | null;
  readonly modelsWarnings: readonly string[];
  readonly diag: DiagHostState;
  readonly diagnostics: readonly string[];
  readonly suppressAccentPrimary: boolean;
  readonly guidanceCard: OrcaNode;
  readonly worktreeBadgeCard: OrcaNode;
  readonly readCurHost: () => string;
  readonly onPing: () => void;
  readonly onToggleFollowWorkspace: (checked: boolean) => void;
  readonly onChangeLocale: (raw: string) => void;
  readonly onInstallCli: (opts?: { readonly reinstall?: boolean }) => void;
  readonly onCheckUpdate: () => void;
  readonly cliAutoUpdateTipOpen: boolean;
  readonly onToggleCliAutoUpdateTip: () => void;
  readonly onToggleCliAutoUpdate: (checked: boolean) => void;
  readonly onUpdatePlugin: () => void;
  readonly onReloadDiagnostics: () => Promise<void>;
  readonly onCopyText: (text: string, okText: string) => void;
  readonly setNotice: (notice: NoticeView) => void;
}) {
  const {
    hostId, hostLabel, currentHost, snap, isLoading, isRefreshing, isStaleSnapshot, lastFetchErr,
    isBusy, isPinging, isCheckingUpdate, pendingAction, cliIsOutdated, cliIsNewer, cliActionLocked,
    targetCliVersion, followWorkspace, locale, localePref, models, modelsHostMatches, modelsFetchedAt,
    modelsWarnings, diag, diagnostics, suppressAccentPrimary, guidanceCard, worktreeBadgeCard,
    readCurHost, onPing, onToggleFollowWorkspace, onChangeLocale, onInstallCli, onCheckUpdate,
    cliAutoUpdateTipOpen, onToggleCliAutoUpdateTip, onToggleCliAutoUpdate, onUpdatePlugin, onReloadDiagnostics, onCopyText, setNotice,
  } = p;
  const lo = { locale };
  const isLocal = hostId === "local", stats = snap?.connectionStats;
  const connPlatform = stats?.platform ?? currentHost?.platform ?? null;
  const parsedLastOk = snap?.lastSuccessAt ? Date.parse(snap.lastSuccessAt) : Number.NaN;
  const snapLastOkAtMs = Number.isFinite(parsedLastOk) ? parsedLastOk : null;
  const connLastOkAtMs = stats?.lastOkAt ?? snapLastOkAtMs;
  const syncLastOkAtMs = snapLastOkAtMs ?? connLastOkAtMs;
  const connError = lastFetchErr ?? snap?.hostError ?? stats?.lastError ?? null;
  const connFailed = Boolean(!isLocal && (isStaleSnapshot || stats?.lastError) && connError);
  const badge = syncBadge(locale, currentHost, connError, isRefreshing);
  const connBadge: { readonly tone: Tone; readonly label: string } = !snap
    ? { tone: "neutral", label: m.header_status_connecting({}, lo) }
    : snap.cliMissing ? { tone: "warning", label: m.header_status_disconnected({}, lo) }
    : connFailed || isStaleSnapshot
      ? { tone: badge.tone, label: badge.text }
      : { tone: "success", label: m.system_conn_ok({}, lo) };
  const chKind = stats?.transport === "forward" ? m.system_channel_forward({}, lo) : stats?.transport === "host_api" || stats?.transport === "in_process" ? m.system_channel_in_process({}, lo) : m.system_channel_orca_sub({}, lo);
  const connChannel = isLocal
    ? m.common_local_cli({}, lo)
    : stats?.spawnsPerCall != null ? m.system_channel_spawns({ kind: chKind, spawns: String(stats.spawnsPerCall) }, lo) : chKind;
  const hasLatency = stats?.lastRoundTripMs != null || stats?.medianRoundTripMs != null;
  const manualUpgradeCmd = buildManualUpgradeCmd(isLocal, connPlatform, targetCliVersion ?? snap?.pluginVersion ?? "latest");
  const globalPolicyPath = snap?.policy?.layers?.global ?? null;
  const repoPolicyPath = snap?.policyPlaceholder ? null : snap?.policy?.layers ? (snap.policy.layers.repo ?? null)
    : snap?.policy?.source === "repo" || snap?.policy?.source === "error" ? (snap.policy.path || null) : null;
  const useLocalModels = modelsHostMatches && modelsFetchedAt !== null;
  const catalogFetchedAt = useLocalModels ? modelsFetchedAt : (snap?.modelCatalog?.fetchedAt ?? null);
  const catalogCount = useLocalModels ? models.length : (snap?.modelCatalog?.count ?? 0);
  const catalogWarnings = useLocalModels ? modelsWarnings.length : (snap?.modelCatalog?.warningCount ?? 0);
  const cliVersionText = snap?.cliMissing ? m.system_cli_not_installed({}, lo)
    : snap?.cliVersion
      ? cliIsOutdated && targetCliVersion ? `v${snap.cliVersion} → v${targetCliVersion}`
        : cliIsNewer && targetCliVersion ? m.system_cli_newer_text({ cli: snap.cliVersion, plugin: targetCliVersion }, lo) : `v${snap.cliVersion}`
      : "—";
  const diagCount = diag.hostId === hostId ? diag.count : 0;
  const diagWarnCount = (diag.hostId === hostId ? diag.warnCount : 0) + diagnostics.length;
  const diagDesc = diagCount > 0 || diagWarnCount > 0
    ? m.system_diag_desc({ count: String(diagCount), warns: diagWarnCount > 0 ? m.system_diag_desc_warns({ count: String(diagWarnCount) }, lo) : "" }, lo)
    : m.system_diag_desc_empty({}, lo);
  const localeOptions = [
    { value: "auto", label: m.lang_auto({}, lo) },
    { value: "en", label: m.lang_en({}, lo) },
    { value: "zh-CN", label: m.lang_zh_cn({}, lo) },
  ];
  const getCurrentDiagText = () =>
    (diag.hostId === hostId && diag.reportText ? diag.reportText : "") || buildFallbackDiagText(hostId, snap, modelsWarnings);

  const handleExportDiagnostics = () => {
    const exportHost = hostId, reportData = withSwitches(hostId, getCurrentDiagText());
    const suggestedName = `owlgate-diag-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.log`;
    const exportViaWorker = () => plugin.request<V1DiagnosticsExportResponse>("diagnostics.export", { hostId: exportHost, text: reportData }, { timeoutMs: 10_000 })
      .then((r) => {
        if (readCurHost() === exportHost) {
          setNotice(r?.ok && r.path
            ? { tone: "success", text: m.system_diag_exported({ path: r.path }, lo) }
            : { tone: "danger", text: r?.error ?? m.system_diag_export_failed({}, lo) });
        }
      })
      .catch((err) => {
        if (readCurHost() === exportHost) {
          setNotice({ tone: "danger", text: m.system_diag_export_failed_detail({ detail: err instanceof Error ? err.message : String(err) }, lo) });
        }
      });
    if (files && typeof files.saveAs === "function") {
      void files.saveAs({ suggestedName, mimeType: "text/plain", data: reportData })
        .then((res) => {
          if (res?.status === "saved" && readCurHost() === exportHost) {
            setNotice({ tone: "success", text: m.system_diag_exported_name({ name: suggestedName }, lo) });
          }
        })
        .catch(() => void exportViaWorker());
      return;
    }
    void exportViaWorker();
  };

  const handleClearDiagnostics = () => {
    const targetHost = hostId;
    void plugin.request<{ readonly ok: boolean; readonly error?: string }>("diagnostics.clear", { hostId: targetHost }, { timeoutMs: 10_000 })
      .then((res) => {
        if (res?.ok) clearSwitches(targetHost);
        void onReloadDiagnostics();
        if (readCurHost() === targetHost) {
          setNotice(res?.ok !== false
            ? { tone: "success", text: m.system_diag_cleared({}, lo) }
            : { tone: "danger", text: res?.error ?? m.common_operation_failed({}, lo) });
        }
      })
      .catch((err) => {
        if (readCurHost() === targetHost) {
          setNotice({ tone: "danger", text: err instanceof Error ? err.message : m.common_operation_failed({}, lo) });
        }
      });
  };

  const pluginUpdate = snap?.pluginUpdate ?? null;
  const pluginUpdateAvailable = Boolean(pluginUpdate?.updateAvailable);
  const cliAutoUpdate = snap?.cliAutoUpdate ?? null;
  const cliAutoUpdateEnabled = cliAutoUpdate?.enabled ?? true;
  const cliAutoUpdateEnvDisabled = Boolean(cliAutoUpdate?.envDisabled);
  const pluginBtnOwnsAccent = Boolean(pluginUpdateAvailable && !pluginUpdate?.isDevInstall && !suppressAccentPrimary);
  const pluginBtnVariant = pluginBtnOwnsAccent ? "solid" : "outline";
  const pluginBtnTone = pluginBtnOwnsAccent ? ("accent" as const) : undefined;
  const installBtnVariant = suppressAccentPrimary || pluginBtnOwnsAccent ? "outline" : "solid";
  const installBtnTone = suppressAccentPrimary || pluginBtnOwnsAccent ? undefined : ("accent" as const);
  const pluginVersionText = snap?.pluginVersion
    ? (pluginUpdateAvailable && pluginUpdate ? `v${snap.pluginVersion} → v${pluginUpdate.latestVersion}` : `v${snap.pluginVersion}`)
    : "—";
  const cliAutoUpdateSyncing = cliAutoUpdate?.status === "syncing";
  const cliUpdating = cliAutoUpdateSyncing || (cliIsOutdated && pendingAction === "install-cli");
  const versionNeedsAttention = Boolean(
    snap?.cliMissing
    || cliAutoUpdate?.status === "tripped"
    || cliAutoUpdate?.status === "skipped_unmanaged"
    || (pluginUpdateAvailable && pluginUpdate?.approvalCommand),
  );
  const versionBadge: { readonly tone: Tone; readonly label: string } | null =
    pluginUpdateAvailable ? { tone: "warning", label: m.system_plugin_outdated_badge({}, lo) }
      : cliUpdating ? { tone: "neutral", label: m.system_cli_updating_badge({}, lo) }
        : cliIsOutdated ? { tone: "warning", label: m.system_cli_outdated_badge({}, lo) }
          : cliIsNewer ? { tone: "neutral", label: m.system_cli_newer_badge({}, lo) }
            : snap?.cliMissing ? { tone: "warning", label: m.system_cli_not_installed({}, lo) }
              : snap ? { tone: "success", label: m.system_cli_up_to_date_badge({}, lo) } : null;
  const versionInlineText = `${m.system_plugin_label({}, lo)} ${pluginVersionText} · CLI ${cliVersionText}`;
  const versionSummaryDesc = versionBadge ? `${versionInlineText} · ${versionBadge.label}` : versionInlineText;
  const autoUpdateHintText = pluginUpdateAvailable && pluginUpdate
    ? m.system_cli_auto_update_hint_plugin({ version: pluginUpdate.latestVersion }, lo)
    : m.system_cli_auto_update_hint({}, lo);
  const showManualCliCmd = Boolean(
    cliIsOutdated
    && !cliUpdating
    && cliAutoUpdate?.status !== "deferred_busy"
    && (
      !cliAutoUpdate
      || !cliAutoUpdate.enabled
      || cliAutoUpdate.envDisabled
      || cliAutoUpdate.status === "tripped"
      || cliAutoUpdate.status === "skipped_unmanaged"
    ),
  );

  return (
    <Stack gap="sm">
      <SysCard title={m.system_conn_title({}, lo)} right={<StatusPill tone={connBadge.tone} label={connBadge.label} />}>
        {connFailed ? (
          <Stack gap="none">
            <Text size="xs" tone="warning">{syncLastOkAtMs != null ? m.system_conn_stale_last({ clock: formatClockTime(new Date(syncLastOkAtMs).toISOString(), locale) }, lo) : m.system_conn_stale_never({}, lo)}</Text>
            <Text size="xs" tone="warning" truncate>{connError}</Text>
          </Stack>
        ) : null}
        <SysRow label={m.system_conn_host({}, lo)} right={`${hostLabel}${connPlatform ? ` (${connPlatform})` : ""}`} />
        <SysRow
          label={m.system_conn_latency({}, lo)}
          right={
            isLocal ? (
              <Text size="xs">{m.system_conn_latency_local({}, lo)}</Text>
            ) : isLoading || (isRefreshing && !hasLatency) ? (
              <Skeleton shape="text" lines={1} label={m.system_conn_latency_reading({}, lo)} />
            ) : (
              <HRow>
                <Text size="xs">
                  {hasLatency
                    ? stats?.medianRoundTripMs != null
                      ? m.system_conn_latency_stats({ last: formatLatencySec(stats?.lastRoundTripMs), med: formatLatencySec(stats.medianRoundTripMs) }, lo)
                      : `${formatLatencySec(stats?.lastRoundTripMs)}`
                    : "—"}
                </Text>
                <Button variant="ghost" tone="accent" size="xs" disabled={isBusy || isRefreshing || isPinging} onPress={onPing}>
                  {isPinging ? m.system_conn_pinging({}, lo) : m.system_conn_ping({}, lo)}
                </Button>
              </HRow>
            )
          }
        />
        <SysRow
          label={m.system_conn_last_contact({}, lo)}
          right={
            isLoading ? (
              <Skeleton shape="text" lines={1} label={m.system_conn_last_contact_skeleton({}, lo)} />
            ) : connLastOkAtMs != null ? (
              shouldUseNativeRelativeTime(locale, env?.locale, localePref)
                ? <RelativeTime at={connLastOkAtMs} format="short" />
                : <Text size="xs">{formatRelativeTimeCompact(connLastOkAtMs, locale)}</Text>
            ) : (
              <Muted>—</Muted>
            )
          }
        />
        <SysRow label={m.system_conn_channel({}, lo)} right={connChannel} />
        <Separator />
        <Switch label={m.system_follow_workspace({}, lo)} checked={followWorkspace} onChange={onToggleFollowWorkspace} />
        <SysRow label={m.lang_label({}, lo)} right={<Select label={m.lang_label({}, lo)} labelHidden value={localePref} options={localeOptions} onChange={onChangeLocale} />} />
      </SysCard>
      {guidanceCard}
      {worktreeBadgeCard}
      <Collapsible
        key={`version:${hostId}:${versionNeedsAttention ? "attn" : "ok"}`}
        title={m.system_version_title({}, lo)}
        description={versionSummaryDesc}
        defaultOpen={versionNeedsAttention}
      >
        <Stack gap="xs">
          <SplitRow>
            <Grow><Text size="xs" truncate>{versionInlineText}</Text></Grow>
            {versionBadge ? <NoShrink><StatusPill tone={versionBadge.tone} label={versionBadge.label} /></NoShrink> : null}
          </SplitRow>
          {pluginUpdateAvailable && pluginUpdate ? (
            pluginUpdate.approvalCommand ? (
              <Stack gap="none">
                <Text size="xs" tone="warning">{m.system_plugin_approval_hint({}, lo)}</Text>
                <SplitRow>
                  <Grow><Muted truncate>{pluginUpdate.approvalCommand}</Muted></Grow>
                  <GhostIcon icon="copy" label={m.system_plugin_approval_copy_aria({}, lo)} onPress={() => onCopyText(pluginUpdate.approvalCommand!, m.system_plugin_approval_copied({}, lo))} />
                </SplitRow>
              </Stack>
            ) : pluginUpdate.isDevInstall ? (
              <Muted>{m.system_plugin_dev_hint({}, lo)}</Muted>
            ) : (
              <SplitRow>
                <Grow><Muted truncate>{pluginUpdate.command}</Muted></Grow>
                <GhostIcon icon="copy" label={m.system_plugin_cmd_copy_aria({}, lo)} onPress={() => onCopyText(pluginUpdate.command, m.system_plugin_cmd_copied({}, lo))} />
              </SplitRow>
            )
          ) : null}
          {showManualCliCmd ? (
            <SplitRow>
              <Grow><Muted truncate>{manualUpgradeCmd}</Muted></Grow>
              <GhostIcon icon="copy" label={m.system_upgrade_cmd_copy_aria({}, lo)} onPress={() => onCopyText(manualUpgradeCmd, m.system_upgrade_cmd_copied({}, lo))} />
            </SplitRow>
          ) : null}
          <SplitRow>
            <Grow>
              <HRow>
                <Text size="sm" weight="medium" truncate>{m.system_cli_auto_update_label({}, lo)}</Text>
                <GhostIcon
                  icon="info"
                  label={m.system_cli_auto_update_info_label({}, lo)}
                  tooltip={autoUpdateHintText}
                  onPress={onToggleCliAutoUpdateTip}
                />
              </HRow>
            </Grow>
            <NoShrink>
              <Switch
                label={cliAutoUpdateEnabled ? m.common_on({}, lo) : m.common_off({}, lo)}
                checked={cliAutoUpdateEnabled}
                disabled={cliAutoUpdateEnvDisabled}
                onChange={onToggleCliAutoUpdate}
              />
            </NoShrink>
          </SplitRow>
          {cliAutoUpdateTipOpen ? <Muted>{autoUpdateHintText}</Muted> : null}
          {cliAutoUpdateEnvDisabled ? (
            <Muted>{m.system_cli_auto_update_env_disabled({}, lo)}</Muted>
          ) : cliAutoUpdateSyncing ? (
            <HRow>
              <Spinner label={m.system_cli_auto_update_syncing({}, lo)} labelHidden />
              <Muted>{m.system_cli_auto_update_syncing({}, lo)}</Muted>
            </HRow>
          ) : cliAutoUpdate?.status === "deferred_busy" ? (
            <Muted>{m.system_cli_auto_update_deferred({}, lo)}</Muted>
          ) : cliAutoUpdate?.status === "skipped_unmanaged" ? (
            <Text size="xs" tone="warning">{m.system_cli_auto_update_unmanaged({}, lo)}</Text>
          ) : cliAutoUpdate?.status === "tripped" ? (
            <Text size="xs" tone="warning">{m.system_cli_auto_update_tripped({ detail: cliAutoUpdate.detail ?? "error" }, lo)}</Text>
          ) : null}
          <Row gap="xs" wrap>
            {pluginUpdateAvailable && pluginUpdate && !pluginUpdate.isDevInstall ? (
              <Btn v={pluginBtnVariant} {...(pluginBtnTone ? { tone: pluginBtnTone } : {})} icon="upload" disabled={isBusy} onPress={onUpdatePlugin}>
                {pendingAction === "update-plugin" ? m.system_plugin_updating({}, lo) : m.system_plugin_update_btn({ version: pluginUpdate.latestVersion }, lo)}
              </Btn>
            ) : null}
            {snap?.cliMissing ? (
              <Btn v={installBtnVariant} {...(installBtnTone ? { tone: installBtnTone } : {})} icon="download" disabled={cliActionLocked} onPress={() => onInstallCli()}>
                {pendingAction === "install-cli" ? m.common_installing({}, lo) : m.system_install_cli({}, lo)}
              </Btn>
            ) : cliIsOutdated && targetCliVersion && !cliAutoUpdateSyncing ? (
              <Btn v={installBtnVariant} {...(installBtnTone ? { tone: installBtnTone } : {})} icon="upload" disabled={cliActionLocked} onPress={() => onInstallCli()}>
                {pendingAction === "install-cli" ? m.common_upgrading({}, lo) : m.system_upgrade_to({ version: targetCliVersion }, lo)}
              </Btn>
            ) : null}
            <Btn v="outline" disabled={isBusy || isCheckingUpdate} onPress={onCheckUpdate}>
              {isCheckingUpdate ? m.system_checking_update({}, lo) : m.system_check_update({}, lo)}
            </Btn>
            {snap && !snap.cliMissing ? (
              <Btn icon="download" disabled={cliActionLocked} onPress={() => onInstallCli({ reinstall: true })}>
                {pendingAction === "reinstall-cli" ? m.system_reinstalling({}, lo) : m.system_reinstall_cli({}, lo)}
              </Btn>
            ) : null}
          </Row>
        </Stack>
      </Collapsible>
      <Collapsible title={m.system_diag_title({}, lo)} description={diagDesc}>
        <Stack gap="xs">
          <HRow>
            <Btn v="outline" icon="download" disabled={diag.loading && diag.hostId !== hostId} onPress={handleExportDiagnostics}>{m.common_export({}, lo)}</Btn>
            <Btn v="outline" icon="copy" disabled={diag.loading && diag.hostId !== hostId} onPress={() => void copyDiagnostics(hostId, locale, readCurHost, onCopyText, getCurrentDiagText())}>{m.system_diag_copy({}, lo)}</Btn>
            <GhostIcon icon="refresh" label={m.system_diag_refresh_aria({}, lo)} disabled={diag.loading} onPress={() => void onReloadDiagnostics()} />
            <GhostIcon icon="delete" label={m.system_diag_clear_aria({}, lo)} tooltip={m.system_diag_clear_tip({}, lo)} disabled={diag.count === 0} onPress={handleClearDiagnostics} />
          </HRow>
          <CodeView code={withSwitches(hostId, getCurrentDiagText())} language="log" maxHeight="md" wrap />
        </Stack>
      </Collapsible>
      <Collapsible title={m.system_env_title({}, lo)} description={catalogFetchedAt != null ? m.system_env_desc_counts({ count: String(catalogCount) }, lo) : m.system_env_desc_default({}, lo)}>
        <Stack gap="xs">
          <CopyPathRow
            label={m.system_env_global_label({}, lo)}
            fullPath={globalPolicyPath}
            emptyText={m.system_env_global_empty({}, lo)}
            copyLabel={m.system_env_global_copy_aria({}, lo)}
            onCopy={(fp) => onCopyText(fp, m.system_env_global_copied({}, lo))}
          />
          <CopyPathRow
            label={m.system_env_repo_label({}, lo)}
            fullPath={repoPolicyPath}
            emptyText={m.system_env_repo_empty({}, lo)}
            copyLabel={m.system_env_repo_copy_aria({}, lo)}
            onCopy={(fp) => onCopyText(fp, m.system_env_repo_copied({}, lo))}
          />
          {snap?.localCliPath ? (
            <CopyPathRow
              label={m.system_path_label({}, lo)}
              fullPath={snap.localCliPath}
              emptyText="—"
              copyLabel={m.system_cli_path_copy_aria({}, lo)}
              onCopy={(fp) => onCopyText(fp, m.system_cli_path_copied({}, lo))}
            />
          ) : null}
          <Separator />
          <SysRow label={m.system_env_model_label({}, lo)} right={catalogFetchedAt != null ? m.system_env_model_count({ count: String(catalogCount) }, lo) : <Muted>—</Muted>} />
          <SysRow
            label={m.system_env_last_fetch({}, lo)}
            right={
              catalogFetchedAt != null ? (
                shouldUseNativeRelativeTime(locale, env?.locale, localePref)
                  ? <RelativeTime at={catalogFetchedAt} format="short" />
                  : <Text size="xs">{formatRelativeTimeCompact(catalogFetchedAt, locale)}</Text>
              ) : (
                <Muted>—</Muted>
              )
            }
          />
          <SysRow label={m.system_env_warnings_label({}, lo)} right={m.system_env_warnings_count({ count: String(catalogWarnings) }, lo)} />
        </Stack>
      </Collapsible>
    </Stack>
  );
}
