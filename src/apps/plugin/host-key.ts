import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";

export const PAIRED_ENV_PREFIX = "env:";

export type ParsedHostKey =
  | { readonly kind: "local"; readonly raw: "local" }
  | { readonly kind: "paired"; readonly raw: string; readonly envName: string };

export function toHostKey(raw: string | null | undefined): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed || trimmed === "local") return "local";
  if (trimmed.startsWith(PAIRED_ENV_PREFIX)) {
    const envName = trimmed.slice(PAIRED_ENV_PREFIX.length).trim();
    return envName ? `${PAIRED_ENV_PREFIX}${envName}` : "local";
  }
  return "local";
}

export function parseHostKey(raw: string | null | undefined): ParsedHostKey {
  const key = toHostKey(raw);
  if (key.startsWith(PAIRED_ENV_PREFIX)) {
    return { kind: "paired", raw: key, envName: key.slice(PAIRED_ENV_PREFIX.length) };
  }
  return { kind: "local", raw: "local" };
}

export function hostKeyLabel(raw: string | null | undefined, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const parsed = parseHostKey(raw);
  return parsed.kind === "local" ? m.common_local({}, { locale }) : parsed.envName;
}
