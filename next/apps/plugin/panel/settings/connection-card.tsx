import { Button, read, Select, Separator, Skeleton, Stack, Text } from "orca";
import { m } from "../../i18n/index.js";
import { syncBadge } from "../../sync-state.js";
import { changeLocale, ping } from "../flow/host-actions.js";
import type { Tone } from "../format/status.js";
import { formatClockTime, formatLatencySec } from "../format/values.js";
import { pingingAtom } from "../state/atoms.js";
import { SysCard, SysRow } from "../ui/cards.js";
import { HRow, Muted, StatusPill } from "../ui/layout.js";
import { ago } from "../ui/time.js";
import { type HostView, platformOf } from "../view/host-view.js";

/** How the panel reaches the host, and when it last did. */
function connectionBadge({ snap, host, fetchError, isRefreshing, isStale, locale }: HostView, error: string | null, hasFailed: boolean): { readonly tone: Tone; readonly label: string } {
  const lo = { locale }, { tone, text } = syncBadge(locale, host, error ?? fetchError, isRefreshing);
  if (!snap) return { tone: "neutral", label: m.header_status_connecting({}, lo) };
  if (snap.cliMissing) return { tone: "warning", label: m.header_status_disconnected({}, lo) };
  return hasFailed || isStale ? { tone, label: text } : { tone: "success", label: m.system_conn_ok({}, lo) };
}
function channelName({ hostId, snap, locale }: HostView): string {
  const lo = { locale }, { transport, spawnsPerCall } = snap?.connectionStats ?? {};
  if (hostId === "local") return m.common_local_cli({}, lo);
  const kind = transport === "forward" ? m.system_channel_forward({}, lo) : transport === "host_api" || transport === "in_process" ? m.system_channel_in_process({}, lo) : m.system_channel_orca_sub({}, lo);
  return spawnsPerCall != null ? m.system_channel_spawns({ kind, spawns: String(spawnsPerCall) }, lo) : kind;
}
function Latency({ view: { hostId, snap, locale, isLoading, isRefreshing, isBusy } }: { readonly view: HostView }) {
  const lo = { locale }, { lastRoundTripMs: last, medianRoundTripMs: median } = snap?.connectionStats ?? {}, isKnown = last != null || median != null, isPinging = read(pingingAtom);
  if (hostId === "local") return <Text size="xs">{m.system_conn_latency_local({}, lo)}</Text>;
  if (isLoading || (isRefreshing && !isKnown)) return <Skeleton shape="text" lines={1} label={m.system_conn_latency_reading({}, lo)} />;
  const text = median != null ? m.system_conn_latency_stats({ last: formatLatencySec(last), med: formatLatencySec(median) }, lo) : isKnown ? formatLatencySec(last) : "—";
  return (
    <HRow>
      <Text size="xs">{text}</Text>
      <Button variant="ghost" tone="accent" size="xs" disabled={isBusy || isRefreshing || isPinging} onPress={() => void ping()}>{isPinging ? m.system_conn_pinging({}, lo) : m.system_conn_ping({}, lo)}</Button>
    </HRow>
  );
}
function LastContact({ view, atMs }: { readonly view: HostView; readonly atMs: number | null }) {
  if (view.isLoading) return <Skeleton shape="text" lines={1} label={m.system_conn_last_contact_skeleton({}, { locale: view.locale })} />;
  return atMs === null ? <Muted>—</Muted> : <Text size="xs">{ago(atMs, view)}</Text>;
}

export function ConnectionCard({ view }: { readonly view: HostView }) {
  const { snap, hostId, label, locale, localePref, fetchError, isStale } = view, lo = { locale }, stats = snap?.connectionStats, platform = platformOf(view), readAt = Date.parse(snap?.lastSuccessAt ?? ""), syncedAt = Number.isFinite(readAt) ? readAt : null;
  const contactAt = stats?.lastOkAt ?? syncedAt, shownAt = syncedAt ?? contactAt, error = fetchError ?? snap?.hostError ?? stats?.lastError ?? null, hasFailed = hostId !== "local" && Boolean((isStale || stats?.lastError) && error), language = m.lang_label({}, lo);
  const languages = [{ value: "auto", label: m.lang_auto({}, lo) }, { value: "en", label: m.lang_en({}, lo) }, { value: "zh-CN", label: m.lang_zh_cn({}, lo) }];
  return (
    <SysCard title={m.system_conn_title({}, lo)} right={<StatusPill {...connectionBadge(view, error, hasFailed)} />}>
      {hasFailed ? (
        <Stack gap="none">
          <Text size="xs" tone="warning">{shownAt === null ? m.system_conn_stale_never({}, lo) : m.system_conn_stale_last({ clock: formatClockTime(new Date(shownAt).toISOString(), locale) }, lo)}</Text>
          <Text size="xs" tone="warning" truncate>{error}</Text>
        </Stack>
      ) : null}
      <SysRow label={m.system_conn_host({}, lo)} right={platform ? `${label} (${platform})` : label} />
      <SysRow label={m.system_conn_latency({}, lo)} right={<Latency view={view} />} />
      <SysRow label={m.system_conn_last_contact({}, lo)} right={<LastContact view={view} atMs={contactAt} />} />
      <SysRow label={m.system_conn_channel({}, lo)} right={channelName(view)} />
      <Separator />
      <SysRow label={language} right={<Select label={language} labelHidden value={localePref} options={languages} onChange={(raw: string) => void changeLocale(raw)} />} />
    </SysCard>
  );
}
