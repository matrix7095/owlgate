import { m, type SupportedLocale } from "./i18n/index.js";
import type { HostOptionView } from "./v1-panel-service.js";

// An unsuccessful status read can mark a reachable host stale. Only a
// transport disconnect is evidence that the host is actually offline.
export function isDisconnected(host?: HostOptionView, error?: string | null): boolean {
  const reason = error ?? host?.errorMessage ?? "";
  return Boolean(host?.reachable === false && host.stale && /\b(?:offline|relay_disconnected|disconnected|ENETUNREACH|EHOSTUNREACH)\b|已离线|已断开/i.test(reason));
}

export function syncBadge(locale: SupportedLocale, host: HostOptionView | undefined, error: string | null | undefined, refreshing: boolean) {
  const lo = { locale };
  if (refreshing) return { tone: "neutral", text: m.header_status_syncing({}, lo) } as const;
  if (isDisconnected(host, error)) return { tone: "warning", text: m.header_status_offline({}, lo) } as const;
  if (error || host?.errorMessage) return { tone: "warning", text: m.header_status_sync_failed({}, lo) } as const;
  return { tone: "neutral", text: m.header_status_cached({}, lo) } as const;
}
