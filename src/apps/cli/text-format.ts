/** Text for a terminal. */

const CONTROL_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** Stored text can hold escape codes, which must not reach the terminal of the owner. */
export const sanitizeTerminalLine = (line: string): string => line.replace(CONTROL_CHARS, " ");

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
