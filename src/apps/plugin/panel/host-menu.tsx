import { Box, Button, List, ListItem, read, Separator, set, Text } from "orca";
import { formatLocalHostLabel, m, type SupportedLocale } from "../i18n/index.js";
import { syncBadge } from "../sync-state.js";
import type { HostOptionView } from "../v1-panel-service.js";
import { hostCache, hostMenuOpenAtom, leaseDrawerOpenAtom } from "./panel-store.js";
import { Grow, HRow, NoShrink, type Tone } from "./primitives.js";
import { closeReviewDrawer } from "./review-drawer.js";
import { Chip } from "./timeline.js";

const TRIGGER_MAX_CHARS = 9;

function toggleHostMenu(): void {
  const next = !read(hostMenuOpenAtom);
  if (next) { closeReviewDrawer(); set(leaseDrawerOpenAtom, false); }
  set(hostMenuOpenAtom, next);
}

export function HostMenuTrigger({ label, follow, locale }: { readonly label: string; readonly follow: boolean; readonly locale: SupportedLocale }) {
  const lo = { locale };
  const chars = [...label];
  const short = chars.length > TRIGGER_MAX_CHARS ? `${chars.slice(0, TRIGGER_MAX_CHARS - 1).join("")}…` : label;
  const tip = [m.header_host_select_label({}, lo), label, ...(follow ? [m.header_host_follow({}, lo)] : [])].join(" · ");
  return (
    <Button variant="outline" size="sm" tooltip={tip} onPress={toggleHostMenu}>
      {`${short} ${read(hostMenuOpenAtom) ? "▴" : "▾"}`}
    </Button>
  );
}

// Orca lists hosts without a live status, so green means OwlGate itself last synced that host successfully.
function hostStatus(host: HostOptionView, ready: boolean, locale: SupportedLocale): { readonly tone: Tone; readonly note: string | null } {
  const badge = syncBadge(locale, host, null, false);
  if (badge.tone === "warning") return { tone: "warning", note: badge.text };
  return { tone: ready ? "success" : "neutral", note: null };
}

function MenuRow(p: {
  readonly key?: string; readonly mark: string; readonly tone: Tone; readonly name: string; readonly note?: string | null;
  readonly tags?: readonly string[]; readonly checked: boolean; readonly onPress: () => void;
}) {
  return (
    <ListItem current={p.checked} onPress={p.onPress}>
      <HRow>
        <Box width={14} shrink={false}><Text size="xs" tone={p.tone} muted={p.tone === "neutral"}>{p.mark}</Text></Box>
        <Grow><Text size="sm" truncate>{p.name}</Text></Grow>
        {p.note ? <NoShrink><Text size="xs" tone={p.tone}>{p.note}</Text></NoShrink> : null}
        {p.tags?.map((tag) => <Chip key={tag} label={tag} background="card" />)}
        <Box width={14} shrink={false}>{p.checked ? <Text size="xs">✓</Text> : null}</Box>
      </HRow>
    </ListItem>
  );
}

export function HostMenu({ hosts, hostId, hostReady, follow, locale, onFollow, onPin }: {
  readonly hosts: readonly HostOptionView[]; readonly hostId: string; readonly hostReady: boolean; readonly follow: boolean;
  readonly locale: SupportedLocale; readonly onFollow: () => void; readonly onPin: (hostId: string) => void;
}) {
  if (!read(hostMenuOpenAtom)) return null;
  const lo = { locale };
  const pick = (run: () => void) => () => { set(hostMenuOpenAtom, false); run(); };
  return (
    <Box direction="column" gap="xs" padding="xs" radius="md" background="card" border>
      <List label={m.header_host_follow({}, lo)}>
        <MenuRow mark="○" tone="neutral" name={m.header_host_follow({}, lo)} checked={follow} onPress={pick(onFollow)} />
      </List>
      <Separator />
      <Box direction="column" maxHeight={220} scroll="y">
        <List label={m.header_host_select_label({}, lo)}>
          {hosts.map((host) => {
            const isCurrent = host.hostId === hostId, isLocal = host.hostId === "local";
            const cached = isCurrent ? null : hostCache.get(host.hostId)?.snapshot;
            const ready = isCurrent ? hostReady : Boolean(cached && !cached.cliMissing && !cached.dataStale && !cached.hostError);
            const status = hostStatus(host, ready, locale);
            const full = formatLocalHostLabel(host.hostId, host.label, locale);
            const name = (isLocal && /^.+?\s*[（(](.+)[）)]$/.exec(full)?.[1]) || full;
            return (
              <MenuRow
                key={host.hostId} mark="●" tone={status.tone} note={status.note} name={name}
                tags={[...(isLocal && name !== m.common_local({}, lo) ? [m.header_host_this_device({}, lo)] : []), ...(isCurrent ? [m.common_current({}, lo)] : [])]}
                checked={!follow && isCurrent} onPress={pick(() => onPin(host.hostId))}
              />
            );
          })}
        </List>
      </Box>
    </Box>
  );
}
