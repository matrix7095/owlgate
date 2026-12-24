/** Text for a terminal. */

/** The old path of these two. It goes away with its last importer in the tests. */
export { isPlainObject as isPlainRecord } from "../../kernel/utils.js";
export { ORCA_TERMINAL_REQUIRED_MSG } from "../../usecases/desk.js";

const CONTROL_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** Stored text can hold escape codes, which must not reach the terminal of the owner. */
export const sanitizeTerminalLine = (line: string): string => line.replace(CONTROL_CHARS, " ");

export type IntFlagResult = { readonly ok: true; readonly value: number | undefined } | { readonly ok: false; readonly raw: string; readonly message: string };

export function intFlag(flags: ReadonlyMap<string, string | boolean>, name: string, { min, max }: { readonly min?: number; readonly max?: number } = {}): IntFlagResult {
  const given = flags.get(name), raw = typeof given === "string" ? given.trim() : "", number = Number(raw);
  if (given === undefined) return { ok: true, value: undefined };
  const expected = min !== undefined && max !== undefined ? `integer between ${min} and ${max}` : min !== undefined ? `integer >= ${min}` : max !== undefined ? `integer <= ${max}` : "integer";
  if (!raw) return { ok: false, raw: typeof given === "string" ? given : "", message: `Flag --${name} requires an ${expected}.` };
  const isValid = /^-?\d+$/.test(raw) && Number.isSafeInteger(number) && number >= (min ?? -Infinity) && number <= (max ?? Infinity);
  return isValid ? { ok: true, value: number } : { ok: false, raw, message: `Invalid --${name} "${raw}" (expected ${expected}).` };
}

type Window = number | { readonly remainingPct: number } | null | undefined;
const WINDOWS = ["session", "weekly", "monthly"] as const;
/** Orca reports a window as an object. The record of a model choice stores only its percentage. */
export type QuotaWindowInput = { readonly [K in (typeof WINDOWS)[number] | `${(typeof WINDOWS)[number]}RemainingPct`]?: Window };

export function formatQuotaWindows(info: QuotaWindowInput | null | undefined, { fallback = "unknown" }: { readonly fallback?: string } = {}): string {
  const read = (w: Window) => (typeof w === "object" ? w?.remainingPct : w), shown = WINDOWS.flatMap((name) => {
    const left = [info?.[`${name}RemainingPct`], info?.[name]].map(read).find((n) => Number.isFinite(n));
    return left === undefined ? [] : [`${name} ${left}% remaining`];
  });
  return shown.join(", ") || fallback;
}
