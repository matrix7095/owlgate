export const ORCA_TERMINAL_REQUIRED_MSG =
  "Must run inside an Orca terminal or chat session (ORCA_TERMINAL_HANDLE or ORCA_AGENT_SESSION_ID) or pass `--from <handle>`.";

const TERMINAL_CONTROL_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

export function sanitizeTerminalLine(line: string): string {
  return line.replace(TERMINAL_CONTROL_RE, " ");
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export type IntFlagResult =
  | { readonly ok: true; readonly value: number | undefined }
  | { readonly ok: false; readonly raw: string; readonly message: string };

export function intFlag(
  flags: ReadonlyMap<string, string | boolean>,
  name: string,
  opts?: { readonly min?: number; readonly max?: number },
): IntFlagResult {
  if (!flags.has(name)) return { ok: true, value: undefined };
  const rawVal = flags.get(name);
  const min = opts?.min;
  const max = opts?.max;
  const boundsDesc =
    min !== undefined && max !== undefined
      ? `integer between ${min} and ${max}`
      : min !== undefined
        ? `integer >= ${min}`
        : max !== undefined
          ? `integer <= ${max}`
          : "integer";
  if (typeof rawVal !== "string" || !rawVal.trim()) {
    return {
      ok: false,
      raw: typeof rawVal === "string" ? rawVal : "",
      message: `Flag --${name} requires an ${boundsDesc}.`,
    };
  }
  const trimmed = rawVal.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return {
      ok: false,
      raw: trimmed,
      message: `Invalid --${name} "${trimmed}" (expected ${boundsDesc}).`,
    };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || (min !== undefined && parsed < min) || (max !== undefined && parsed > max)) {
    return {
      ok: false,
      raw: trimmed,
      message: `Invalid --${name} "${trimmed}" (expected ${boundsDesc}).`,
    };
  }
  return { ok: true, value: parsed };
}

export interface QuotaWindowInput {
  readonly session?: number | { readonly remainingPct: number } | null | undefined;
  readonly weekly?: number | { readonly remainingPct: number } | null | undefined;
  readonly monthly?: number | { readonly remainingPct: number } | null | undefined;
  readonly sessionRemainingPct?: number | null | undefined;
  readonly weeklyRemainingPct?: number | null | undefined;
  readonly monthlyRemainingPct?: number | null | undefined;
}

function readWindowPct(
  direct: number | null | undefined,
  nested: number | { readonly remainingPct: number } | null | undefined,
): number | undefined {
  if (typeof direct === "number" && Number.isFinite(direct)) return direct;
  if (typeof nested === "number" && Number.isFinite(nested)) return nested;
  if (nested && typeof nested === "object" && typeof nested.remainingPct === "number" && Number.isFinite(nested.remainingPct)) {
    return nested.remainingPct;
  }
  return undefined;
}

export function formatQuotaWindows(
  info: QuotaWindowInput | null | undefined,
  opts?: { readonly fallback?: string },
): string {
  const fallback = opts?.fallback ?? "unknown";
  if (!info) return fallback;
  const entries: readonly [string, number | undefined][] = [
    ["session", readWindowPct(info.sessionRemainingPct, info.session)],
    ["weekly", readWindowPct(info.weeklyRemainingPct, info.weekly)],
    ["monthly", readWindowPct(info.monthlyRemainingPct, info.monthly)],
  ];
  const parts: string[] = [];
  for (const [label, pct] of entries) {
    if (pct !== undefined) parts.push(`${label} ${pct}% remaining`);
  }
  return parts.length > 0 ? parts.join(", ") : fallback;
}
