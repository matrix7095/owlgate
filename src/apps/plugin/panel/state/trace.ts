/** What the panel did when the host changed. It goes into the report that the owner can copy, so paths are not in it. */
const MAX = 96;
const names = new Map<string, number>();
let lastName = 0;
let events: readonly { readonly host: string; readonly line: string }[] = [];

/** A short name for a path. */
export function alias(host: string, path?: string | null): string {
  const key = `${host}\0${path}`;
  if (!path) return "-";
  if (!names.has(key)) {
    const [oldest] = names.keys();
    if (names.size >= MAX && oldest !== undefined) names.delete(oldest);
    names.set(key, ++lastName);
  }
  return `w${names.get(key)}`;
}
export const traceSwitch = (host: string, detail: string): void => { events = [...events, { host, line: `${new Date().toISOString()} ${detail}` }].slice(-MAX); };
export function clearTrace(host: string): void {
  events = events.filter((event) => event.host !== host);
  for (const key of names.keys()) if (key.startsWith(`${host}\0`)) names.delete(key);
}
export function withTrace(host: string, report: string): string {
  const lines = events.filter((event) => event.host === host).map(({ line }) => line).reverse();
  return lines.length > 0 ? [report, "--- Panel switches (newest first) ---", ...lines].join("\n") : report;
}
