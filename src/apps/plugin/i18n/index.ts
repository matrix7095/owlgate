import { m } from "./generated/messages.js";

export type SupportedLocale = "en" | "zh-CN";
export type LocalePreference = "auto" | SupportedLocale;

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = ["en", "zh-CN"];
export const DEFAULT_LOCALE: SupportedLocale = "en";

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return value === "en" || value === "zh-CN";
}

export function isLocalePreference(value: unknown): value is LocalePreference {
  return value === "auto" || isSupportedLocale(value);
}

export function normalizeLocale(raw: string | null | undefined): SupportedLocale {
  const trimmed = typeof raw === "string" ? raw.trim().toLowerCase().replace(/_/g, "-") : "";
  if (!trimmed) return DEFAULT_LOCALE;
  if (trimmed === "zh" || trimmed.startsWith("zh-")) return "zh-CN";
  return "en";
}

export function resolveLocale(
  preference: LocalePreference | string | null | undefined,
  hostLocale?: string | null,
): SupportedLocale {
  if (isSupportedLocale(preference)) return preference;
  return normalizeLocale(hostLocale);
}

export function detectRuntimeLocale(): SupportedLocale {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const envLocale = proc?.env?.["LC_ALL"] ?? proc?.env?.["LC_MESSAGES"] ?? proc?.env?.["LANG"];
  if (envLocale && envLocale.trim() && envLocale.trim().toUpperCase() !== "C" && envLocale.trim().toUpperCase() !== "POSIX") {
    return normalizeLocale(envLocale);
  }
  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (intlLocale) return normalizeLocale(intlLocale);
  } catch {
    // ignore Intl fallback failure
  }
  return DEFAULT_LOCALE;
}

export function formatLocalHostLabel(
  hostId: string,
  label: string | null | undefined,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const localWord = m.common_local({}, { locale });
  if (hostId !== "local") return (label ?? hostId.replace(/^env:/, "")).trim() || hostId;
  const raw = (label ?? "").trim();
  if (!raw || raw === "本地" || raw === "Local") return localWord;
  const match = /^(?:本地|Local)\s*[（(](.+)[）)]$/.exec(raw);
  return match?.[1] ? `${localWord} (${match[1].trim()})` : raw;
}

export function shouldUseNativeRelativeTime(
  locale: SupportedLocale,
  hostLocale: string | null | undefined,
  preference: LocalePreference = "auto",
): boolean {
  if (preference !== "auto") return false;
  return Boolean(hostLocale && hostLocale.trim()) && normalizeLocale(hostLocale) === locale;
}

export function formatRelativeTimeCompact(
  atMs: number,
  locale: SupportedLocale = DEFAULT_LOCALE,
  nowMs = Date.now(),
): string {
  if (!Number.isFinite(atMs)) return "—";
  const diffSec = Math.max(0, Math.floor((nowMs - atMs) / 1000));
  if (diffSec < 60) return locale === "zh-CN" ? "刚刚" : "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return locale === "zh-CN" ? `${diffMin}分钟前` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return locale === "zh-CN" ? `${diffHr}小时前` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return locale === "zh-CN" ? `${diffDay}天前` : `${diffDay}d ago`;
}

export { m };
