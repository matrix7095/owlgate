import { plugin } from "orca";
import { m, type SupportedLocale } from "../i18n/index.js";
import type { V1DiagnosticsListResponse } from "../v1-panel-service.js";

// Keep the panel trace independent of the remote request queue. Paths stay
// in this bounded lookup and never enter report text or persistent storage.
const aliases = new Map<string, number>();
let next = 0;
let events: { host: string; line: string }[] = [];

export function alias(host: string, path?: string | null): string {
  if (!path) return "-";
  const key = host + "\0" + path;
  if (!aliases.has(key)) {
    if (aliases.size >= 96) aliases.delete(aliases.keys().next().value!);
    aliases.set(key, ++next);
  }
  return "w" + aliases.get(key);
}

export function traceSwitch(host: string, detail: string): void {
  events.push({ host, line: new Date().toISOString() + " " + detail });
  if (events.length > 96) events.shift();
}

export function clearSwitches(host: string): void {
  events = events.filter((e) => e.host !== host);
  for (const key of aliases.keys()) if (key.startsWith(host + "\0")) aliases.delete(key);
}

export function withSwitches(host: string, report: string): string {
  const lines = events.filter((e) => e.host === host).reverse().map((e) => e.line);
  return lines.length ? report + "\n--- Panel switches (newest first) ---\n" + lines.join("\n") : report;
}

export async function copyDiagnostics(
  host: string, locale: SupportedLocale, current: () => string,
  copy: (text: string, ok: string) => void, fallback: string,
): Promise<void> {
  const lo = { locale };
  let report = "";
  try {
    const live = await plugin.request<V1DiagnosticsListResponse & { hostId?: string }>("diagnostics.list", { hostId: host }, { timeoutMs: 3000 });
    if (live?.reportText && (!live.hostId || live.hostId === host)) report = live.reportText;
  } catch { /* The panel trace is still available when its worker is restarting. */ }
  if (current() !== host) return;
  copy(withSwitches(host, report || m.system_diag_fallback({}, lo) + "\n" + fallback), m.system_diag_copied({}, lo));
}
