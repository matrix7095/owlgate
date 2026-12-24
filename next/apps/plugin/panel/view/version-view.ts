import { m } from "../../i18n/index.js";
import type { CliAutoUpdateView, PluginUpdateView } from "../../views/snapshot.js";
import type { Tone } from "../format/status.js";
import { buildManualUpgradeCmd } from "../upgrade-command.js";
import { type HostView, platformOf } from "./host-view.js";

/** The versions on the host, and what the owner has to do about them. */
export interface VersionView {
  /** A newer plugin, or null. */ readonly update: PluginUpdateView | null; readonly auto: CliAutoUpdateView | null;
  readonly text: string; readonly badge: { readonly tone: Tone; readonly label: string } | null; readonly needsAttention: boolean;
  /** What to paste when nothing else brings the new CLI. */ readonly command: string | null;
}

function cliText({ snap, cli: { isOld, isNewer, wanted }, locale }: HostView): string {
  const lo = { locale }, cli = snap?.cliVersion;
  if (snap?.cliMissing) return m.system_cli_not_installed({}, lo);
  if (!cli) return "—";
  if (isOld && wanted) return `v${cli} → v${wanted}`;
  return isNewer && wanted ? m.system_cli_newer_text({ cli, plugin: wanted }, lo) : `v${cli}`;
}
function versionBadge({ snap, cli: { isOld, isNewer }, locale }: HostView, hasUpdate: boolean, isUpdating: boolean): VersionView["badge"] {
  const lo = { locale };
  if (hasUpdate) return { tone: "warning", label: m.system_plugin_outdated_badge({}, lo) };
  if (isUpdating) return { tone: "neutral", label: m.system_cli_updating_badge({}, lo) };
  if (isOld) return { tone: "warning", label: m.system_cli_outdated_badge({}, lo) };
  if (isNewer) return { tone: "neutral", label: m.system_cli_newer_badge({}, lo) };
  if (snap?.cliMissing) return { tone: "warning", label: m.system_cli_not_installed({}, lo) };
  return snap ? { tone: "success", label: m.system_cli_up_to_date_badge({}, lo) } : null;
}
/** True when the plugin brings the new CLI to the host, now or later. */
const updatesItself = (auto: CliAutoUpdateView | null): boolean => auto !== null && (auto.status === "deferred_busy" || (auto.enabled && !auto.envDisabled && auto.status !== "tripped" && auto.status !== "skipped_unmanaged"));
export function readVersionView(view: HostView): VersionView {
  const { snap, cli: { isOld, wanted }, hostId, locale, pending } = view, update = snap?.pluginUpdate?.updateAvailable ? snap.pluginUpdate : null, auto = snap?.cliAutoUpdate ?? null, plugin = snap?.pluginVersion;
  const isUpdating = auto?.status === "syncing" || (isOld && pending === "install-cli"), isStopped = auto?.status === "tripped" || auto?.status === "skipped_unmanaged";
  const pluginText = plugin ? (update ? `v${plugin} → v${update.latestVersion}` : `v${plugin}`) : "—";
  return {
    update, auto, text: `${m.system_plugin_label({}, { locale })} ${pluginText} · CLI ${cliText(view)}`, badge: versionBadge(view, update !== null, isUpdating),
    needsAttention: Boolean(snap?.cliMissing || isStopped || update?.approvalCommand), command: isOld && !isUpdating && !updatesItself(auto) ? buildManualUpgradeCmd(hostId === "local", platformOf(view), wanted ?? "latest") : null,
  };
}
