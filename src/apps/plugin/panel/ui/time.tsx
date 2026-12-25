import { env, type OrcaElement, RelativeTime } from "orca";
import { formatRelativeTimeCompact, type LocalePreference, shouldUseNativeRelativeTime, type SupportedLocale } from "../../i18n/index.js";

/** How long ago something was. Orca can say it only in its own language. */
export const ago = (atMs: number, { locale, localePref }: { readonly locale: SupportedLocale; readonly localePref: LocalePreference }): string | OrcaElement =>
  shouldUseNativeRelativeTime(locale, env?.locale, localePref) ? <RelativeTime at={atMs} format="short" /> : formatRelativeTimeCompact(atMs, locale);
