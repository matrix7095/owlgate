import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";

/** How the plugin names a host: `local`, or `env:` and the name of a paired host. Anything else means this machine. */
export const PAIRED_ENV_PREFIX = "env:";
export type ParsedHostKey = { readonly kind: "local"; readonly raw: "local" } | { readonly kind: "paired"; readonly raw: string; readonly envName: string };

/** The name of a paired host. Null for this machine. */
export function envNameOf(raw: string | null | undefined): string | null {
  const key = typeof raw === "string" ? raw.trim() : "";
  return key.startsWith(PAIRED_ENV_PREFIX) ? key.slice(PAIRED_ENV_PREFIX.length).trim() || null : null;
}
export function parseHostKey(raw: string | null | undefined): ParsedHostKey {
  const envName = envNameOf(raw);
  return envName === null ? { kind: "local", raw: "local" } : { kind: "paired", raw: `${PAIRED_ENV_PREFIX}${envName}`, envName };
}
export const toHostKey = (raw: string | null | undefined): string => parseHostKey(raw).raw;
export const hostKeyLabel = (raw: string | null | undefined, locale: SupportedLocale = DEFAULT_LOCALE): string => envNameOf(raw) ?? m.common_local({}, { locale });
