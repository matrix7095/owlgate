import { Box, Button, Heading, IconButton, read, Select, set, Text } from "orca";
import { formatLocalHostLabel, m, type SupportedLocale } from "../i18n/index.js";
import { syncBadge } from "../sync-state.js";
import type { HostOptionView } from "../views/snapshot.js";
import { refreshSnapshot } from "./flow/refresh.js";
import { chooseHost, followWorkspace, openTab, pinHost } from "./flow/tabs.js";
import { draftAtom, followWorkspaceAtom, pendingHostAtom } from "./state/atoms.js";
import { snapshotCache } from "./state/caches.js";
import { isGlobalSaving, isSaving } from "./state/pending-writes.js";
import { curHost, isInSettings } from "./state/reads.js";
import { Chip, GhostIcon, Grow, HRow, NoShrink, SplitRow } from "./ui/layout.js";
import { type HostView, readHeaderStatus } from "./view/host-view.js";

/** Never a host id: those are `local` or `env:<name>`. */
const FOLLOW = "@follow", FOLLOW_TITLE = "@hdr-follow", PINNED_TITLE = "@hdr-pin";

/** The name of this computer without the word "local" around it. */
function nameOf({ hostId, label }: HostOptionView, locale: SupportedLocale): string {
  const full = formatLocalHostLabel(hostId, label, locale);
  return (hostId === "local" && /^.+?\s*[（(](.+)[）)]$/.exec(full)?.[1]) || full;
}
function optionOf(host: HostOptionView, { hostId, locale }: HostView, isFollowing: boolean) {
  const lo = { locale }, isCurrent = host.hostId === hostId, name = nameOf(host, locale), status = isCurrent ? null : syncBadge(locale, host, snapshotCache.get(host.hostId)?.snapshot.hostError, false);
  if (isCurrent && !isFollowing) return { value: hostId, label: name };
  const notes = [host.hostId === "local" && name !== m.common_local({}, lo) ? m.header_host_this_device({}, lo) : "", isCurrent ? m.common_current({}, lo) : "", status?.tone === "warning" ? status.text : ""];
  return { value: host.hostId, label: [name, ...notes.filter(Boolean)].join(" · ") };
}
/** Orca plugins have no popover, so the host picker is the native `Select`: its list floats over the panel, but options are text only. */
function HostSelect({ view }: { readonly view: HostView }) {
  const { hosts, hostId, locale } = view, lo = { locale }, isFollowing = read(followWorkspaceAtom), current = hosts.find((host) => host.hostId === hostId);
  const options = [
    { value: FOLLOW_TITLE, label: m.header_host_group_follow({}, lo), disabled: true }, { value: FOLLOW, label: isFollowing && current ? nameOf(current, locale) : m.header_host_follow({}, lo) },
    { value: PINNED_TITLE, label: m.header_host_group_pinned({}, lo), disabled: true }, ...hosts.map((host) => optionOf(host, view, isFollowing)),
  ];
  const choose = (value: string) => {
    if (value === FOLLOW) followWorkspace();
    else if (value !== FOLLOW_TITLE && value !== PINNED_TITLE) chooseHost(value);
  };
  return <Box maxWidth={140} shrink={false}><Select label={m.header_host_select_label({}, lo)} labelHidden value={isFollowing ? FOLLOW : hostId} options={options} onChange={choose} /></Box>;
}

export function PanelHeader({ view }: { readonly view: HostView }) {
  const { locale, snap, isRefreshing } = view, lo = { locale }, { tone, text, hasClock = false } = readHeaderStatus(view), isLong = hasClock || text.length > 8, inSettings = isInSettings(), refreshTip = m.header_refresh_tip({}, lo);
  return (
    <SplitRow>
      <Grow>
        <HRow wrap={isLong}>
          <NoShrink><Heading level={2}>OwlGate</Heading></NoShrink>
          <Chip tone={tone} label={text} pill fit={isLong} />
        </HRow>
      </Grow>
      <NoShrink>
        <HRow>
          <HostSelect view={view} />
          <GhostIcon icon="refresh" label={m.common_refresh({}, lo)} tooltip={snap?.cliMissing ? `${refreshTip} (${m.system_footer_cli_missing({}, lo)})` : refreshTip} size="sm" disabled={isRefreshing} onPress={() => void refreshSnapshot(undefined, { isForced: true })} />
          <IconButton
            icon="settings" label={m.common_settings({}, lo)} tooltip={inSettings ? m.header_settings_back_tip({}, lo) : m.header_settings_open_tip({}, lo)} size="sm" variant={inSettings ? "solid" : "ghost"} tone={inSettings ? "accent" : "neutral"}
            onPress={() => openTab(inSettings ? "timeline" : "settings")}
          />
        </HRow>
      </NoShrink>
    </SplitRow>
  );
}

/** Asks before a change of the host drops what the owner typed. */
export function HostQuestion({ view: { hosts, hostId, locale, isBusy }, scopeKey }: { readonly view: HostView; readonly scopeKey: string }) {
  const lo = { locale }, wanted = read(pendingHostAtom), target = read(draftAtom).dirty && wanted && wanted !== hostId ? hosts.find((host) => host.hostId === wanted) : undefined;
  if (!target) return null;
  const confirm = () => { if (read(pendingHostAtom) === wanted && curHost() === hostId) pinHost(target.hostId); };
  return (
    <Box background="muted" radius="sm" padding="sm" gap="xs" direction="column">
      <Text size="xs">{m.settings_host_discard({ host: formatLocalHostLabel(target.hostId, target.label, locale, true) }, lo)}</Text>
      <HRow wrap>
        <Button size="xs" variant="outline" onPress={() => set(pendingHostAtom, null)}>{m.common_cancel({}, lo)}</Button>
        <Button size="xs" variant="outline" tone="warning" disabled={isBusy || isSaving(hostId, scopeKey) || isGlobalSaving(hostId)} onPress={confirm}>{m.settings_host_confirm({}, lo)}</Button>
      </HRow>
    </Box>
  );
}
