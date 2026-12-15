import { Box, IconButton, Separator, Text } from "orca";
import { m, type SupportedLocale } from "../i18n/index.js";
import type { V1PanelSnapshot } from "../v1-panel-service.js";
import type { LeaseTtlPreset, LeaseTtlPresetId } from "./delegation.js";
import { Btn, GhostIcon, Grow, HRow, Muted, NoShrink, SplitRow } from "./primitives.js";
import { Segmented } from "./timeline.js";

export function PanelFooter(p: {
  readonly snap: V1PanelSnapshot | null;
  readonly hostReady: boolean;
  readonly locale: SupportedLocale;
  readonly isBusy: boolean;
  readonly pendingAction: string | null;
  readonly cliIsOutdated: boolean;
  readonly cliActionLocked: boolean;
  readonly targetCliVersion: string | null;
  readonly effectivePresence: "online" | "resting";
  readonly activeLease: NonNullable<V1PanelSnapshot["delegation"]>["activeLease"];
  readonly repoPath: string;
  readonly repoDelegationDisabled?: boolean;
  readonly globalDelegationDisabled?: boolean;
  readonly leaseDrawerOpen: boolean;
  readonly leasePreset: LeaseTtlPresetId;
  readonly leasePresets: readonly LeaseTtlPreset[];
  readonly leaseScope: "repo" | "global";
  readonly showSaveBar: boolean;
  readonly canSave: boolean;
  readonly draftOk: boolean;
  readonly draftReason: string | null;
  readonly hasTopAccentPrimary: boolean;
  readonly diagnostics: { readonly toggle: () => void; readonly tip: string; readonly open: boolean } | null;
  readonly onSaveConfig: () => void;
  readonly onDiscardConfig: () => void;
  readonly onInstallCli: () => void;
  readonly onUpdatePlugin: () => void;
  readonly onSetPaused: (paused: boolean) => void;
  readonly onToggleLeaseDrawer: () => void;
  readonly onCloseLeaseDrawer: () => void;
  readonly onSelectLeasePreset: (id: LeaseTtlPresetId) => void;
  readonly onSelectLeaseScope: (scope: "repo" | "global") => void;
  readonly onGrantLease: () => void;
  readonly onRevokeLease: () => void;
}) {
  const {
    snap, hostReady, locale, isBusy, pendingAction, cliIsOutdated, cliActionLocked, targetCliVersion,
    effectivePresence, activeLease, repoPath, repoDelegationDisabled = false, globalDelegationDisabled = false,
    leaseDrawerOpen, leasePreset, leasePresets,
    leaseScope, showSaveBar, canSave, draftOk, draftReason, hasTopAccentPrimary,
    onSaveConfig, onDiscardConfig, onInstallCli, onUpdatePlugin, onSetPaused, onToggleLeaseDrawer, onCloseLeaseDrawer,
    onSelectLeasePreset, onSelectLeaseScope, onGrantLease, onRevokeLease,
  } = p;
  const lo = { locale };
  const allDelegationDisabled = Boolean(globalDelegationDisabled && (repoDelegationDisabled || !repoPath));
  const drawerActive = hostReady && leaseDrawerOpen && !allDelegationDisabled;
  const restingOwnsAccent = hostReady && effectivePresence === "resting" && !showSaveBar && !drawerActive;
  const upgradeOwnsAccent = !showSaveBar && !drawerActive && !restingOwnsAccent && !hasTopAccentPrimary;

  const pluginLabel = snap?.pluginVersion ? `v${snap.pluginVersion}` : "—";
  const details = snap?.cliVersion && snap.cliVersion !== snap.pluginVersion
    ? m.system_footer_plugin_cli({ plugin: snap.pluginVersion, cli: snap.cliVersion }, lo) : null;
  const version = p.diagnostics && snap?.pluginVersion
    ? <Btn tip={details ? `${p.diagnostics.tip} · ${details}` : p.diagnostics.tip} tone={p.diagnostics.open ? "accent" : "neutral"} onPress={p.diagnostics.toggle}>{pluginLabel}</Btn>
    : <Muted truncate>{pluginLabel}</Muted>;

  return (
    <Box direction="column" gap="xs" shrink={false}>
      {showSaveBar ? (
        <Box direction="column" gap="xs" padding="sm" radius="md" background="card" border>
          {!draftOk && draftReason ? <Text size="xs" tone="warning">{draftReason}</Text> : null}
          <SplitRow>
            <HRow>
              <Btn v="solid" tone="accent" disabled={!canSave} onPress={onSaveConfig}>{m.common_save({}, lo)}</Btn>
              <Btn v="outline" disabled={isBusy} onPress={onDiscardConfig}>{m.common_undo({}, lo)}</Btn>
            </HRow>
            <Muted truncate>{m.common_unsaved({}, lo)}</Muted>
          </SplitRow>
        </Box>
      ) : null}
      {drawerActive ? (
        <Box direction="column" gap="xs" padding="sm" radius="md" background="card" border>
          <SplitRow>
            <Text size="xs" weight="semibold">{m.delegation_drawer_title({}, lo)}</Text>
            <GhostIcon icon="close" label={m.delegation_drawer_close({}, lo)} onPress={onCloseLeaseDrawer} />
          </SplitRow>
          <Segmented
            columns={4}
            items={leasePresets.map((pr) => ({
              id: pr.id,
              label: pr.label,
              active: leasePreset === pr.id,
              disabled: isBusy,
              onPress: () => onSelectLeasePreset(pr.id),
            }))}
          />
          <Segmented
            columns={1}
            items={[
              {
                id: "repo",
                label: m.delegation_scope_repo({}, lo),
                active: leaseScope === "repo" && Boolean(repoPath) && !repoDelegationDisabled,
                disabled: isBusy || !repoPath || repoDelegationDisabled,
                onPress: () => onSelectLeaseScope("repo"),
              },
              {
                id: "global",
                label: m.delegation_scope_global({}, lo),
                active: leaseScope === "global" || !repoPath || repoDelegationDisabled,
                disabled: isBusy || globalDelegationDisabled,
                onPress: () => onSelectLeaseScope("global"),
              },
            ]}
          />
          <Muted>{repoDelegationDisabled && !globalDelegationDisabled ? m.delegation_drawer_repo_disabled_hint({}, lo) : m.delegation_drawer_hint({}, lo)}</Muted>
          <HRow>
            <Btn
              v={showSaveBar ? "outline" : "solid"}
              {...(showSaveBar ? {} : { tone: "accent" as const })}
              disabled={isBusy || allDelegationDisabled}
              onPress={onGrantLease}
            >
              {pendingAction === "grant-lease" ? m.delegation_granting({}, lo) : m.delegation_grant_btn({}, lo)}
            </Btn>
            <Btn v="outline" disabled={isBusy} onPress={onCloseLeaseDrawer}>{m.common_cancel({}, lo)}</Btn>
          </HRow>
        </Box>
      ) : null}
      <Separator />
      <SplitRow>
        <Grow>
          <HRow>
            {snap?.cliMissing ? (
              version
            ) : cliIsOutdated ? (
              <HRow>
                {version}
                {snap?.cliVersion ? <Muted truncate>{`CLI ${snap.cliVersion}`}</Muted> : null}
                <Btn
                  v={upgradeOwnsAccent ? "solid" : "outline"}
                  {...(upgradeOwnsAccent ? { tone: "accent" as const } : {})}
                  icon="upload"
                  tip={m.system_footer_upgrade_tip({ version: targetCliVersion ?? snap?.pluginVersion ?? "" }, lo)}
                  disabled={cliActionLocked}
                  onPress={onInstallCli}
                >
                  {pendingAction === "install-cli" ? m.common_upgrading({}, lo) : m.common_upgrade({}, lo)}
                </Btn>
              </HRow>
            ) : snap?.pluginUpdate?.updateAvailable && !snap.pluginUpdate.isDevInstall ? (
              <HRow>
                {version}
                <Muted truncate>{`v${snap.pluginUpdate.latestVersion}`}</Muted>
                <Btn
                  v="outline"
                  icon="upload"
                  tip={m.system_plugin_update_tip({ version: snap.pluginUpdate.latestVersion }, lo)}
                  disabled={isBusy}
                  onPress={onUpdatePlugin}
                >
                  {pendingAction === "update-plugin" ? m.system_plugin_updating({}, lo) : m.system_plugin_update_short({}, lo)}
                </Btn>
              </HRow>
            ) : (
              details && !p.diagnostics ? <Muted truncate>{details}</Muted> : <HRow>
                {version}
                {details ? <Muted truncate>{`CLI ${snap?.cliVersion}`}</Muted> : null}
              </HRow>
            )}
          </HRow>
        </Grow>
        {hostReady ? (
          <NoShrink>
            <HRow>
              {effectivePresence === "resting" ? (
                <Btn
                  v={restingOwnsAccent ? "solid" : "outline"}
                  {...(restingOwnsAccent ? { tone: "accent" as const } : {})}
                  tip={activeLease ? m.delegation_footer_revoke_tip({}, lo) : m.delegation_footer_go_online_tip({}, lo)}
                  disabled={isBusy}
                  onPress={onRevokeLease}
                >
                  {pendingAction === "revoke-lease"
                    ? m.delegation_footer_revoking({}, lo)
                    : activeLease
                      ? m.delegation_footer_revoke({}, lo)
                      : m.delegation_footer_go_online({}, lo)}
                </Btn>
              ) : (
                <Btn
                  v={leaseDrawerOpen ? "ghost" : "outline"}
                  tone="neutral"
                  tip={allDelegationDisabled ? m.delegation_footer_disabled_tip({}, lo) : m.delegation_footer_btn_tip({}, lo)}
                  disabled={isBusy || allDelegationDisabled}
                  onPress={onToggleLeaseDrawer}
                >
                  {m.delegation_footer_btn({}, lo)}
                </Btn>
              )}
              <IconButton
                icon={snap?.paused ? "play" : "pause"}
                label={snap?.paused ? m.footer_resume_dispatch({}, lo) : m.footer_pause_dispatch({}, lo)}
                tooltip={snap?.paused ? m.footer_resume_dispatch({}, lo) : m.footer_pause_dispatch({}, lo)}
                size="xs"
                variant={snap?.paused ? "solid" : "ghost"}
                tone={snap?.paused ? "warning" : "neutral"}
                disabled={isBusy}
                onPress={() => onSetPaused(!snap?.paused)}
              />
            </HRow>
          </NoShrink>
        ) : null}
      </SplitRow>
    </Box>
  );
}
