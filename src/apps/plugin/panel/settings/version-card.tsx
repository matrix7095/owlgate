import { Collapsible, read, Row, set, Spinner, Stack, Text } from "orca";
import { m } from "../../i18n/index.js";
import type { PluginUpdateView } from "../../views/snapshot.js";
import { checkUpdate, installCli, updatePlugin } from "../flow/host-actions.js";
import { copyText } from "../flow/navigation.js";
import { setAutoUpdate } from "../flow/switches.js";
import { checkingUpdateAtom, checkSeedAtom, openTipAtom } from "../state/atoms.js";
import { SectionCard, SwitchRow } from "../ui/cards.js";
import { Btn, GhostIcon, Grow, HRow, Muted, SplitRow } from "../ui/layout.js";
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
function AutoUpdateState({ auto, view: { locale, cli, pending } }: { readonly auto: VersionView["auto"]; readonly view: HostView }) {
  const lo = { locale }, syncing = m.system_cli_auto_update_syncing({}, lo);
  if (auto?.envDisabled) return <Muted>{m.system_cli_auto_update_env_disabled({}, lo)}</Muted>;
  if (auto?.status === "syncing") return <HRow><Spinner label={syncing} labelHidden /><Muted>{syncing}</Muted></HRow>;
  if (auto?.status === "deferred_busy") return <Muted>{m.system_cli_auto_update_deferred({}, lo)}</Muted>;
  if (auto?.status === "skipped_unmanaged") return <Text size="xs" tone="warning">{m.system_cli_auto_update_unmanaged({}, lo)}</Text>;
  if (auto?.status === "tripped") return <Text size="xs" tone="warning">{m.system_cli_auto_update_tripped({ detail: auto.detail ?? "error" }, lo)}</Text>;
  // On, with an old CLI and nothing going on: without a word the switch and the version would contradict each other.
  return (auto?.enabled ?? true) && cli.isOld && cli.wanted !== null && pending !== "install-cli" ? <Muted>{m.system_cli_auto_update_waiting({ version: cli.wanted }, lo)}</Muted> : null;
}
function AutoUpdate({ versions: { auto, update }, view }: { readonly versions: VersionView; readonly view: HostView }) {
  const lo = { locale: view.locale }, isOn = auto?.enabled ?? true, tip = read(openTipAtom), about = update ? m.system_cli_auto_update_hint_plugin({ version: update.latestVersion }, lo) : m.system_cli_auto_update_hint({}, lo);
  return (
    <>
      <SwitchRow label={m.system_cli_auto_update_label({}, lo)} checked={isOn} disabled={view.isLocked || Boolean(auto?.envDisabled)} onChange={setAutoUpdate} info={{ label: m.system_cli_auto_update_info_label({}, lo), about, isOpen: Boolean(tip.autoUpdate), onToggle: () => set(openTipAtom, { ...tip, autoUpdate: !tip.autoUpdate }) }} />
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
    <SectionCard fold>
    {/* The key opens the card again when a problem comes up. The line under the title stays when it is open, so the body does not say the versions again. */}
    <Collapsible key={`version:${view.hostId}:${needsAttention ? "attn" : "ok"}`} title={m.system_version_title({}, lo)} description={badge ? `${text} · ${badge.label}` : text} defaultOpen={needsAttention || Boolean(read(checkSeedAtom)?.versionOpen)}>
      <Stack gap="xs">
        {update ? <PluginCommand update={update} view={view} /> : null}
        {command ? <Command command={command} label={m.system_upgrade_cmd_copy_aria({}, lo)} copied={m.system_upgrade_cmd_copied({}, lo)} /> : null}
        <AutoUpdate versions={versions} view={view} />
        <Buttons versions={versions} view={view} canAccent={canAccent} />
      </Stack>
    </Collapsible>
    </SectionCard>
  );
}
