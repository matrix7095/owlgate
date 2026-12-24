type OptionalKeys<T> = { [K in keyof T]-?: undefined extends T[K] ? K : never }[keyof T];
export type Compact<T> = Omit<T, OptionalKeys<T>> & { [K in OptionalKeys<T>]?: Exclude<T[K], undefined> };

/** The object without its undefined values, so that an optional key is either absent or has a value. */
export const compact = <const T extends object>(value: T): Compact<T> => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Compact<T>;

/** The trimmed text, or undefined for anything else and for blank text. */
export const textOf = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
export const stringOf = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
export const booleanOf = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
export const finiteOf = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
