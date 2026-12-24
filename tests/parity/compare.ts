export const RANDOM_ID = /\b(?:(?:rev|plan|arb|dec|lease)-[0-9a-f]{8}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/g;
const INSTANT = /\b20\d\d-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z?|\b1[789]\d{11}\b/g;
const TIME_TOLERANCE_MS = 30_000, DURATION_TOLERANCE_MS = 15_000;
const DURATION_KEY = /(ms|seconds|elapsed|duration)(\.\w+)?$/i;

export interface Span { readonly startedAt: number; readonly endedAt: number }
export interface Difference { readonly path: string; readonly old: unknown; readonly new: unknown }

/** File names with a time, how long something took and how often it was polled depend on the run, not on OwlGate. */
const RUN_DEPENDENT = [/(\b20\d\d-\d\d-\d\dT)\d\d-\d\d-\d\d/g, /(\b\w*Ms\\?["']?[=:]\s?)[\d.]+/g, /(\b(?:readPolls|spawns|seq)=)\d+/g, /(?<![\w.])()\d+(?:\.\d+)?(?=\s?m?s\b)/g];

/**
 * Gives random IDs numbers in the order they appear, so equal behaviour gives equal data. Pass the parts in the order they happened.
 * `hashes` cover text with a random ID, such as a commit message. They get a number and keep their length, so a shortened one is still a difference.
 */
export function canonicalizer(hashes: readonly string[] = []): (value: unknown) => unknown {
  const ids = new Map<string, string>();
  const random = [...new Set(hashes)];
  const nameHash = (text: string) => { const i = random.findIndex((hash) => hash.startsWith(text)); return i < 0 ? text : `<hash${i + 1}:${text.length}>`; };
  const rename = (text: string) => {
    const known = (random.length ? text.replace(/\b[0-9a-f]{7,64}\b/g, nameHash) : text).replace(RANDOM_ID, (id) => { if (!ids.has(id)) ids.set(id, `<id${ids.size + 1}>`); return ids.get(id)!; });
    return RUN_DEPENDENT.reduce((t, re) => t.replace(re, "$1<n>"), known);
  };
  return function walk(v: unknown): unknown {
    if (typeof v === "string") return rename(v);
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object") return v;
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [rename(k), k === "spawnsPerCall" ? "<n>" : walk(x)]));
  };
}

const at = (text: string) => (/^\d+$/.test(text) ? Number(text) : Date.parse(/Z$/.test(text) ? text : `${text.replace(" ", "T")}Z`));
/** Compares times from the start of each run. A busy machine makes one run longer, so that is allowed for. */
const sameInstant = (a: number, b: number, runA: Span, runB: Span) =>
  Math.abs((a - runA.startedAt) - (b - runB.startedAt)) <= TIME_TOLERANCE_MS + Math.abs((runA.endedAt - runA.startedAt) - (runB.endedAt - runB.startedAt));
function sameText(a: string, b: string, runA: Span, runB: Span): boolean {
  if (a === b) return true;
  const ta = a.match(INSTANT) ?? [], tb = b.match(INSTANT) ?? [];
  return ta.length === tb.length && a.replace(INSTANT, "<t>") === b.replace(INSTANT, "<t>") && ta.every((t, i) => t === tb[i] || sameInstant(at(t), at(tb[i]!), runA, runB));
}
const isInstant = (n: number) => n > 1.7e12 && n < 2e12;

/** Lists where two observations differ. */
export function differences(a: unknown, b: unknown, runA: Span, runB: Span, path = ""): Difference[] {
  if (a === b) return [];
  if (typeof a === "string" && typeof b === "string" && sameText(a, b, runA, runB)) return [];
  if (typeof a === "number" && typeof b === "number") {
    if (isInstant(a) && isInstant(b) && sameInstant(a, b, runA, runB)) return [];
    if (DURATION_KEY.test(path) && Math.abs(a - b) <= DURATION_TOLERANCE_MS) return [];
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => differences(a[i], b[i], runA, runB, `${path}[${i}]`)).flat();
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].flatMap((k) => differences(x[k], y[k], runA, runB, path ? `${path}.${k}` : k));
  }
  return [{ path, old: a, new: b }];
}
