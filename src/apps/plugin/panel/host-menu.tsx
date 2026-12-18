import { Box, Select } from "orca";
import { formatLocalHostLabel, m, type SupportedLocale } from "../i18n/index.js";
import { syncBadge } from "../sync-state.js";
import type { HostOptionView } from "../v1-panel-service.js";
import { hostCache } from "./panel-store.js";
import type { Tone } from "./primitives.js";

/** Never a host id: those are `local` or `env:<name>`. */
export const FOLLOW_VALUE = "@follow";

function otherHostStatus(host: HostOptionView, locale: SupportedLocale): { readonly tone: Tone; readonly text: string } {
  const cached = hostCache.get(host.hostId)?.snapshot;
  return syncBadge(locale, host, cached?.hostError, false);
}

/** Orca plugins have no popover, so the host picker is the native `Select`: its list floats over the panel, but options are text only. */
export function HostSelect({ hosts, hostId, follow, locale, onFollow, onPin }: {
  readonly hosts: readonly HostOptionView[]; readonly hostId: string; readonly follow: boolean;
  readonly locale: SupportedLocale; readonly onFollow: () => void; readonly onPin: (hostId: string) => void;
}) {
  const lo = { locale };
  const followText = m.header_host_follow({}, lo);
  const current = hosts.find((h) => h.hostId === hostId);
  const options = [
    { value: FOLLOW_VALUE, label: follow ? `${formatLocalHostLabel(hostId, current?.label, locale, true)} · ${followText}` : followText },
    ...hosts.map((host) => {
      const isCurrent = host.hostId === hostId, isLocal = host.hostId === "local";
      const full = formatLocalHostLabel(host.hostId, host.label, locale);
      const name = (isLocal && /^.+?\s*[（(](.+)[）)]$/.exec(full)?.[1]) || full;
      const status = isCurrent ? null : otherHostStatus(host, locale);
      const parts = [
        name,
        ...(isLocal && name !== m.common_local({}, lo) ? [m.header_host_this_device({}, lo)] : []),
        ...(isCurrent ? [m.common_current({}, lo)] : []),
        ...(status?.tone === "warning" ? [status.text] : []),
      ];
      return { value: host.hostId, label: parts.join(" · ") };
    }),
  ];
  return (
    <Box maxWidth={140} shrink={false}>
      <Select
        label={m.header_host_select_label({}, lo)} labelHidden value={follow ? FOLLOW_VALUE : hostId} options={options}
        onChange={(value) => (value === FOLLOW_VALUE ? onFollow() : onPin(value))}
      />
    </Box>
  );
}
