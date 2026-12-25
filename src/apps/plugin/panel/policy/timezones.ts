import { isValidIanaTimezone } from "../../../../kernel/delegation.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";

export const CUSTOM_TIMEZONE_OPTION = "__custom__";
/** Zone, Chinese name, English name. */
const PRESETS = [
  ["Asia/Shanghai", "上海 / 北京", "Shanghai / Beijing"], ["Asia/Hong_Kong", "香港", "Hong Kong"], ["Asia/Taipei", "台北", "Taipei"], ["Asia/Singapore", "新加坡", "Singapore"],
  ["Asia/Tokyo", "东京", "Tokyo"], ["Asia/Seoul", "首尔", "Seoul"], ["Australia/Sydney", "悉尼", "Sydney"], ["Pacific/Auckland", "奥克兰", "Auckland"],
  ["Asia/Kolkata", "印度", "India"], ["Asia/Dubai", "迪拜", "Dubai"], ["Europe/London", "伦敦", "London"], ["Europe/Berlin", "柏林", "Berlin"], ["Europe/Paris", "巴黎", "Paris"],
  ["America/New_York", "纽约", "New York"], ["America/Chicago", "芝加哥", "Chicago"], ["America/Denver", "丹佛", "Denver"], ["America/Los_Angeles", "洛杉矶", "Los Angeles"],
  ["America/Vancouver", "温哥华", "Vancouver"], ["America/Toronto", "多伦多", "Toronto"], ["UTC", "UTC", "UTC"],
] as const;

function offsetLabel(zone: string, now: Date): string | null {
  try {
    const offset = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(now).find(({ type }) => type === "timeZoneName")?.value.trim();
    return !offset ? null : offset === "GMT" || offset === "UTC" ? "UTC+0" : offset.replace(/^GMT/, "UTC");
  } catch { return null; }
}
export function detectSystemTimezone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim();
    return zone && isValidIanaTimezone(zone) ? zone : null;
  } catch { return null; }
}

interface ZoneChoice { readonly currentTz?: string; readonly systemTz?: string | null; readonly includeCurrent?: boolean; readonly now?: Date; readonly locale?: SupportedLocale }
/** The zone in use and the zone of the system come first, if the list does not have them. */
export function buildDelegationTimezoneOptions({ currentTz = "", systemTz, includeCurrent = true, now = new Date(), locale = DEFAULT_LOCALE }: ZoneChoice = {}): readonly { readonly value: string; readonly label: string }[] {
  const o = { locale }, current = includeCurrent ? currentTz.trim() : "", system = systemTz?.trim() ?? "", isExtra = (zone: string) => zone !== "" && zone !== CUSTOM_TIMEZONE_OPTION && !PRESETS.some(([preset]) => preset === zone);
  const nameOf = (zone: string) => { const offset = offsetLabel(zone, now); return { label: offset ? `${offset} · ${zone}` : zone }; };
  return [
    ...(isExtra(current) ? [{ value: current, label: m.delegation_tz_current(nameOf(current), o) }] : []),
    ...(isExtra(system) && system !== current && isValidIanaTimezone(system) ? [{ value: system, label: m.delegation_tz_local(nameOf(system), o) }] : []),
    ...PRESETS.map(([value, chinese, english]) => {
      const offset = offsetLabel(value, now), city = locale === "zh-CN" ? chinese : english;
      return { value, label: offset ? `${offset} · ${city}` : `${city} (${value})` };
    }),
    { value: CUSTOM_TIMEZONE_OPTION, label: m.delegation_custom_tz_option({}, o) },
  ];
}
