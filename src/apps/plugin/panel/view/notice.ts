import type { IconName } from "orca";
import { m } from "../../i18n/index.js";
import { copyNewReport } from "../flow/diagnostics.js";
import { installCli } from "../flow/host-actions.js";
import { refreshSnapshot } from "../flow/refresh.js";
import type { Tone } from "../format/status.js";
import { formatSyncTime } from "../format/values.js";
import type { HostView } from "./host-view.js";
import { lastSyncClock } from "./timeline-props.js";

/** The one problem of the host that the owner must know. It stays until it is solved. */
export interface NoticeAction { readonly label: string; readonly icon?: IconName; readonly variant: "solid" | "outline"; readonly tone?: Tone; readonly tip?: string; readonly disabled?: boolean; readonly onPress: () => void }
export interface HostNotice { readonly tone: Tone; readonly title: string; readonly text: string; readonly actions: readonly NoticeAction[]; /** One of the actions has the accent color. */ readonly hasAccent: boolean; readonly isStaleData?: boolean }

const staleReason = ({ snap, fetchError }: HostView): string | null | undefined => fetchError ?? snap?.hostError ?? snap?.hosts.find(({ hostId }) => hostId === snap.hostId)?.errorMessage;
function staleTitle({ snap, locale }: HostView): string {
  const at = snap?.timelineSyncedAt ?? snap?.lastSuccessAt;
  return at && Number.isFinite(Date.parse(at)) ? m.notice_stale_title_prior({ clock: formatSyncTime(at, locale) }, { locale }) : m.notice_stale_title_never({}, { locale });
}
export function findHostNotice(view: HostView, /** Something else on the panel has the accent color. */ isAccentTaken: boolean): HostNotice | null {
  const { snap, label: host, locale, cli, fetchError, isLoading, isRefreshing, isStale, pending } = view, lo = { locale }, version = cli.wanted ?? "", isInstalling = pending === "install-cli";
  const primary = (action: Omit<NoticeAction, "variant" | "tone">): NoticeAction => ({ ...action, ...(isAccentTaken ? { variant: "outline" } : { variant: "solid", tone: "accent" }) });
  const retry = (disabled = isRefreshing) => primary({ label: m.common_retry({}, lo), icon: "refresh", disabled, onPress: () => void refreshSnapshot(undefined, { isForced: true }) });
  const copy: NoticeAction = { label: m.system_diag_copy({}, lo), icon: "copy", variant: "outline", onPress: () => void copyNewReport() };
  const notice = (tone: Tone, title: string, text: string, actions: readonly NoticeAction[]): HostNotice => ({ tone, title, text, actions, hasAccent: actions.some((action) => action.tone === "accent") });

  if (!snap) return isLoading || isRefreshing || !fetchError ? null : notice("danger", m.notice_load_error_title({}, lo), fetchError, [retry(), copy]);
  if (snap.cliMissing) {
    const install = primary({ label: isInstalling ? m.common_installing({}, lo) : m.notice_cli_install_btn({}, lo), icon: "download", tip: m.system_footer_install_tip({ version }, lo), disabled: cli.isLocked, onPress: () => void installCli() });
    return notice("warning", m.notice_cli_missing_title({ host }, lo), m.notice_cli_missing_text({}, lo), [install]);
  }
  const needsOrcaCli = snap.hostDiscoveryIssue === "orca_cli_missing", setup = m.notice_orca_cli_setup({}, lo), withSetup = (text: string) => (needsOrcaCli ? `${text} ${setup}` : text);
  if (isStale) {
    const reason = staleReason(view);
    return reason ? { ...notice("warning", staleTitle(view), withSetup(reason), isRefreshing ? [copy] : [retry(), copy]), isStaleData: true } : null;
  }
  if (snap.hostError && cli.isOld) {
    const upgrade = primary({ label: isInstalling ? m.common_upgrading({}, lo) : m.system_upgrade_to({ version }, lo), icon: "upload", disabled: cli.isLocked, onPress: () => void installCli() });
    return notice("warning", m.notice_cli_outdated_title({ host }, lo), snap.hostError, [upgrade]);
  }
  if (snap.hostError) return notice("warning", m.notice_host_conn_error_title({ host }, lo), withSetup(snap.hostError), [retry()]);
  if (snap.policy?.error) return notice("danger", m.notice_policy_error_title({}, lo), snap.policy.error, [retry()]);
  if (!snap.hostDiscoveryIssue) return null;
  return notice("warning", needsOrcaCli ? m.notice_orca_cli_missing({}, lo) : m.notice_host_list_failed({}, lo), needsOrcaCli ? setup : m.notice_host_list_retry({}, lo), [retry()]);
}

/** Why the settings cannot be changed now. Null when they can, or when the notice already names the install that is missing. */
export function whyReadOnly(view: HostView, problem: HostNotice | null): string | null {
  const { snap, cli, locale, isReady, isRefreshing } = view, lo = { locale };
  if (!snap || isReady || snap.cliMissing) return null;
  // The title of the notice has the time already.
  const clock = problem?.isStaleData ? null : lastSyncClock(view);
  if (isRefreshing) return clock ? m.settings_readonly_syncing_from({ clock }, lo) : m.settings_readonly_syncing({}, lo);
  if (problem) return cli.isOld ? null : m.settings_readonly_failed({}, lo);
  return clock ? m.timeline_stale_prior({ clock }, lo) : null;
}
