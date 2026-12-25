import { Collapsible, read, Row, set, Spinner, Stack, Switch, Text } from "orca";
import { m } from "../../i18n/index.js";
import type { PluginUpdateView } from "../../views/snapshot.js";
import { checkUpdate, installCli, updatePlugin } from "../flow/host-actions.js";
import { copyText } from "../flow/navigation.js";
import { setAutoUpdate } from "../flow/switches.js";
import { checkingUpdateAtom, openTipAtom } from "../state/atoms.js";
import { Btn, GhostIcon, Grow, HRow, Muted, NoShrink, SplitRow, StatusPill } from "../ui/layout.js";
import type { HostView } from "../view/host-view.js";
import { readVersionView, type VersionView } from "../view/version-view.js";

const Command = ({ command, label, copied }: { readonly command: string; readonly label: string; readonly copied: string }) => (
  <SplitRow><Grow><Muted truncate>{command}</Muted></Grow><GhostIcon icon="copy" label={label} onPress={() => void copyText(command, copied)} /></SplitRow>
);
function PluginCommand({ update: { approvalCommand, command, isDevInstall }, view: { locale } }: { readonly update: PluginUpdateView; readonly view: HostView }) {
  const lo = { locale };
  if (approvalCommand) return <Stack gap="none"><Text size="xs" tone="warning">{m.system_plugin_approval_hint({}, lo)}</Text><Muted>{approvalCommand}</Muted></Stack>;
  return isDevInstall ? <Muted>{m.system_plugin_dev_hint({}, lo)}</Muted> : <Command command={command} label={m.system_plugin_cmd_copy_aria({}, lo)} copied={m.system_plugin_cmd_copied({}, lo)} />;
}
function AutoUpdateState({ auto, view: { locale } }: { readonly auto: VersionView["auto"]; readonly view: HostView }) {
  const lo = { locale }, syncing = m.system_cli_auto_update_syncing({}, lo);
  if (auto?.envDisabled) return <Muted>{m.system_cli_auto_update_env_disabled({}, lo)}</Muted>;
  if (auto?.status === "syncing") return <HRow><Spinner label={syncing} labelHidden /><Muted>{syncing}</Muted></HRow>;
  if (auto?.status === "deferred_busy") return <Muted>{m.system_cli_auto_update_deferred({}, lo)}</Muted>;
  if (auto?.status === "skipped_unmanaged") return <Text size="xs" tone="warning">{m.system_cli_auto_update_unmanaged({}, lo)}</Text>;
  return auto?.status === "tripped" ? <Text size="xs" tone="warning">{m.system_cli_auto_update_tripped({ detail: auto.detail ?? "error" }, lo)}</Text> : null;
}
function AutoUpdate({ versions: { auto, update }, view }: { readonly versions: VersionView; readonly view: HostView }) {
  const lo = { locale: view.locale }, isOn = auto?.enabled ?? true, tip = read(openTipAtom), about = update ? m.system_cli_auto_update_hint_plugin({ version: update.latestVersion }, lo) : m.system_cli_auto_update_hint({}, lo);
  return (
    <>
      <SplitRow>
        <Grow>
          <HRow>
            <Text size="sm" weight="medium" truncate>{m.system_cli_auto_update_label({}, lo)}</Text>
            <GhostIcon icon="info" label={m.system_cli_auto_update_info_label({}, lo)} tooltip={about} onPress={() => set(openTipAtom, { ...tip, autoUpdate: !tip.autoUpdate })} />
          </HRow>
        </Grow>
        <NoShrink><Switch label={isOn ? m.common_on({}, lo) : m.common_off({}, lo)} checked={isOn} disabled={Boolean(auto?.envDisabled)} onChange={setAutoUpdate} /></NoShrink>
      </SplitRow>
      {tip.autoUpdate ? <Muted>{about}</Muted> : null}
      <AutoUpdateState auto={auto} view={view} />
    </>
  );
}
/** Only one of the buttons can have the accent color, and the plugin comes first. */
function Buttons({ versions: { update, auto }, view: { snap, cli, locale, isBusy, pending }, canAccent }: { readonly versions: VersionView; readonly view: HostView; readonly canAccent: boolean }) {
  const lo = { locale }, isChecking = read(checkingUpdateAtom), canUpdatePlugin = update !== null && !update.isDevInstall, accent = (isFree: boolean) => (isFree ? ({ v: "solid", tone: "accent" } as const) : ({ v: "outline" } as const)), cliAccent = accent(canAccent && !canUpdatePlugin);
  const approval = canUpdatePlugin ? update.approvalCommand : undefined, isMissing = Boolean(snap?.cliMissing), isInstalling = pending === "install-cli", canUpgrade = cli.isOld && cli.wanted !== null && auto?.status !== "syncing";
  return (
    <Row gap="xs" wrap>
      {/* Without the approval, pressing "update" again would only fail again. */}
      {approval ? <Btn {...accent(canAccent)} icon="copy" onPress={() => void copyText(approval, m.system_plugin_approval_copied({}, lo))}>{m.system_plugin_approval_copy_btn({}, lo)}</Btn> : null}
      {canUpdatePlugin && !approval ? <Btn {...accent(canAccent)} icon="upload" disabled={isBusy} onPress={() => void updatePlugin()}>{pending === "update-plugin" ? m.system_plugin_updating({}, lo) : m.system_plugin_update_btn({ version: update.latestVersion }, lo)}</Btn> : null}
      {isMissing ? <Btn {...cliAccent} icon="download" disabled={cli.isLocked} onPress={() => void installCli()}>{isInstalling ? m.common_installing({}, lo) : m.system_install_cli({}, lo)}</Btn> : null}
      {!isMissing && canUpgrade ? <Btn {...cliAccent} icon="upload" disabled={cli.isLocked} onPress={() => void installCli()}>{isInstalling ? m.common_upgrading({}, lo) : m.system_upgrade_to({ version: cli.wanted ?? "" }, lo)}</Btn> : null}
      <Btn v="outline" disabled={isBusy || isChecking} onPress={() => void checkUpdate()}>{isChecking ? m.system_checking_update({}, lo) : m.system_check_update({}, lo)}</Btn>
      {snap && !isMissing ? <Btn icon="download" disabled={cli.isLocked} onPress={() => void installCli(true)}>{pending === "reinstall-cli" ? m.system_reinstalling({}, lo) : m.system_reinstall_cli({}, lo)}</Btn> : null}
    </Row>
  );
}

export function VersionCard({ view, canAccent }: { readonly view: HostView; readonly canAccent: boolean }) {
  const versions = readVersionView(view), { text, badge, update, command, needsAttention } = versions, lo = { locale: view.locale };
  return (
    // The key opens the card again when a problem comes up.
    <Collapsible key={`version:${view.hostId}:${needsAttention ? "attn" : "ok"}`} title={m.system_version_title({}, lo)} description={badge ? `${text} · ${badge.label}` : text} defaultOpen={needsAttention}>
      <Stack gap="xs">
        <SplitRow><Grow><Text size="xs" truncate>{text}</Text></Grow>{badge ? <NoShrink><StatusPill {...badge} /></NoShrink> : null}</SplitRow>
        {update ? <PluginCommand update={update} view={view} /> : null}
        {command ? <Command command={command} label={m.system_upgrade_cmd_copy_aria({}, lo)} copied={m.system_upgrade_cmd_copied({}, lo)} /> : null}
        <AutoUpdate versions={versions} view={view} />
        <Buttons versions={versions} view={view} canAccent={canAccent} />
      </Stack>
    </Collapsible>
  );
}
