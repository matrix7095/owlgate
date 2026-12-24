import { isPlainObject } from "../../../../kernel/utils.js";

/** Readers for the data of another host. It can run any version of the CLI, so no field is trusted. */
export type Data = Readonly<Record<string, unknown>>;

/** The text as it is, or null for anything else and for blank text. */
export const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
export const numberOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const countOf = (v: unknown): number => Math.max(0, Math.round(numberOf(v) ?? 0));
export const oneOf = <const T extends string>(v: unknown, allowed: readonly T[]): T | undefined => allowed.find((item) => item === v);
export const objectOf = (v: unknown): Data => (isPlainObject(v) ? v : {});
export const textsOf = (v: unknown): readonly string[] => (Array.isArray(v) ? v.filter((item): item is string => typeof item === "string" && item !== "") : []);
/** The entries that `read` understands. */
export const listOf = <T>(v: unknown, read: (row: Data) => T | null): T[] => (Array.isArray(v) ? v : []).filter(isPlainObject).map(read).filter((item): item is T => item !== null);
/** The values that a translated message can hold. Undefined when there are none. */
export function paramsOf(v: unknown): Record<string, string | number> | undefined {
  const entries = Object.entries(objectOf(v)).filter((entry): entry is [string, string | number] => typeof entry[1] === "string" || typeof entry[1] === "number");
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}
