import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import type {
  DelegationSnapshotView,
  PolicyDelegationQuietWindowView,
  PolicyDelegationView,
  PolicySavePatch,
} from "../v1-panel-service.js";

export interface DelegationDraftState {
  readonly enabled: boolean;
  readonly quietWindowText: string;
  readonly timezone: string;
  readonly script: string;
}

export type LeaseTtlPresetId = "2h" | "4h" | "8h" | "until_0900";

export interface LeaseTtlPreset {
  readonly id: LeaseTtlPresetId;
  readonly label: string;
  readonly forDuration: string | null;
  readonly untilClock: string | null;
}

export function getLeaseTtlPresets(locale: SupportedLocale = DEFAULT_LOCALE): readonly LeaseTtlPreset[] {
  const o = { locale };
  return [
    { id: "2h", label: m.delegation_ttl_2h({}, o), forDuration: "2h", untilClock: null },
    { id: "4h", label: m.delegation_ttl_4h({}, o), forDuration: "4h", untilClock: null },
    { id: "8h", label: m.delegation_ttl_8h({}, o), forDuration: "8h", untilClock: null },
    { id: "until_0900", label: m.delegation_ttl_until_0900({}, o), forDuration: null, untilClock: "09:00" },
  ];
}

export const LEASE_TTL_PRESETS: readonly LeaseTtlPreset[] = getLeaseTtlPresets("en");

export const DEFAULT_DELEGATION_TIMEZONE = "Asia/Shanghai";

export const CUSTOM_TIMEZONE_OPTION = "__custom__";

export interface DelegationTimezonePreset {
  readonly value: string;
  readonly city: string;
  readonly cityEn: string;
}

export interface DelegationTimezoneOption {
  readonly value: string;
  readonly label: string;
}

export const DELEGATION_TIMEZONE_PRESETS: readonly DelegationTimezonePreset[] = [
  { value: "Asia/Shanghai", city: "上海 / 北京", cityEn: "Shanghai / Beijing" },
  { value: "Asia/Hong_Kong", city: "香港", cityEn: "Hong Kong" },
  { value: "Asia/Taipei", city: "台北", cityEn: "Taipei" },
  { value: "Asia/Singapore", city: "新加坡", cityEn: "Singapore" },
  { value: "Asia/Tokyo", city: "东京", cityEn: "Tokyo" },
  { value: "Asia/Seoul", city: "首尔", cityEn: "Seoul" },
  { value: "Australia/Sydney", city: "悉尼", cityEn: "Sydney" },
  { value: "Pacific/Auckland", city: "奥克兰", cityEn: "Auckland" },
  { value: "Asia/Kolkata", city: "印度", cityEn: "India" },
  { value: "Asia/Dubai", city: "迪拜", cityEn: "Dubai" },
  { value: "Europe/London", city: "伦敦", cityEn: "London" },
  { value: "Europe/Berlin", city: "柏林", cityEn: "Berlin" },
  { value: "Europe/Paris", city: "巴黎", cityEn: "Paris" },
  { value: "America/New_York", city: "纽约", cityEn: "New York" },
  { value: "America/Chicago", city: "芝加哥", cityEn: "Chicago" },
  { value: "America/Denver", city: "丹佛", cityEn: "Denver" },
  { value: "America/Los_Angeles", city: "洛杉矶", cityEn: "Los Angeles" },
  { value: "America/Vancouver", city: "温哥华", cityEn: "Vancouver" },
  { value: "America/Toronto", city: "多伦多", cityEn: "Toronto" },
  { value: "UTC", city: "UTC", cityEn: "UTC" },
];

export function formatTimezoneOffsetLabel(tz: string, now: Date = new Date()): string | null {
  const trimmed = tz.trim();
  if (!trimmed) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: trimmed,
      timeZoneName: "shortOffset",
    }).formatToParts(now);
    const raw = parts.find((p) => p.type === "timeZoneName")?.value?.trim();
    if (!raw) return null;
    if (raw === "GMT" || raw === "UTC") return "UTC+0";
    if (raw.startsWith("GMT")) return `UTC${raw.slice(3)}`;
    return raw;
  } catch {
    return null;
  }
}

export function detectSystemTimezone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim();
    return tz && isValidTimezoneClient(tz) ? tz : null;
  } catch {
    return null;
  }
}

export function buildDelegationTimezoneOptions(opts?: {
  readonly currentTz?: string;
  readonly systemTz?: string | null;
  readonly includeCurrent?: boolean;
  readonly now?: Date;
  readonly locale?: SupportedLocale;
}): readonly DelegationTimezoneOption[] {
  const locale = opts?.locale ?? DEFAULT_LOCALE;
  const o = { locale };
  const now = opts?.now ?? new Date();
  const seen = new Set<string>();
  const out: DelegationTimezoneOption[] = [];

  const cur = opts?.includeCurrent === false ? "" : (opts?.currentTz?.trim() ?? "");
  const sys = opts?.systemTz?.trim() ?? "";

  const presetValues = new Set(DELEGATION_TIMEZONE_PRESETS.map((p) => p.value));

  if (cur && cur !== CUSTOM_TIMEZONE_OPTION && !presetValues.has(cur)) {
    const off = formatTimezoneOffsetLabel(cur, now);
    out.push({ value: cur, label: m.delegation_tz_current({ label: off ? `${off} · ${cur}` : cur }, o) });
    seen.add(cur);
  }

  if (sys && sys !== CUSTOM_TIMEZONE_OPTION && !presetValues.has(sys) && !seen.has(sys) && isValidTimezoneClient(sys)) {
    const off = formatTimezoneOffsetLabel(sys, now);
    out.push({ value: sys, label: m.delegation_tz_local({ label: off ? `${off} · ${sys}` : sys }, o) });
    seen.add(sys);
  }

  for (const preset of DELEGATION_TIMEZONE_PRESETS) {
    if (seen.has(preset.value)) continue;
    const off = formatTimezoneOffsetLabel(preset.value, now);
    const city = locale === "zh-CN" ? preset.city : preset.cityEn;
    out.push({
      value: preset.value,
      label: off ? `${off} · ${city}` : `${city} (${preset.value})`,
    });
    seen.add(preset.value);
  }

  out.push({ value: CUSTOM_TIMEZONE_OPTION, label: m.delegation_custom_tz_option({}, o) });
  return out;
}

export {
  DELEGATION_SCRIPT_DEMOS,
  getDelegationScriptDemos,
  type DelegationScriptDemo,
  type DelegationScriptDemoId,
} from "./delegation-demos.js";

export const DEFAULT_DELEGATION_DRAFT: DelegationDraftState = {
  enabled: true,
  quietWindowText: "",
  timezone: DEFAULT_DELEGATION_TIMEZONE,
  script: "",
};

const QUIET_WINDOW_RE = /^(\d{1,2}):(\d{2})\s*[-–—~]\s*(\d{1,2}):(\d{2})$/;

export function isValidTimezoneClient(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function normalizeDelegationDraft(raw: PolicyDelegationView | undefined): DelegationDraftState {
  if (!raw || typeof raw !== "object") return DEFAULT_DELEGATION_DRAFT;
  const qw = raw.quiet_window;
  const quietWindowText = qw && typeof qw.start === "string" && typeof qw.end === "string" && qw.start.trim() && qw.end.trim()
    ? `${qw.start.trim()}-${qw.end.trim()}`
    : "";
  const timezone = qw && typeof qw.timezone === "string" && qw.timezone.trim()
    ? qw.timezone.trim()
    : DEFAULT_DELEGATION_TIMEZONE;
  const script = typeof raw.script === "string" ? raw.script.trim() : "";
  return {
    enabled: raw.enabled !== false,
    quietWindowText,
    timezone,
    script,
  };
}

export function parseQuietWindowText(
  rawText: string,
  rawTimezone: string,
  locale: SupportedLocale = DEFAULT_LOCALE,
): { readonly ok: true; readonly value: PolicyDelegationQuietWindowView | null } | { readonly ok: false; readonly reason: string } {
  const o = { locale };
  const text = rawText.trim();
  if (!text) return { ok: true, value: null };
  const match = QUIET_WINDOW_RE.exec(text);
  if (!match) return { ok: false, reason: m.delegation_err_window_format({}, o) };
  const sh = Number.parseInt(match[1]!, 10);
  const sm = Number.parseInt(match[2]!, 10);
  const eh = Number.parseInt(match[3]!, 10);
  const em = Number.parseInt(match[4]!, 10);
  if (sh < 0 || sh > 23 || eh < 0 || eh > 23 || sm < 0 || sm > 59 || em < 0 || em > 59) {
    return { ok: false, reason: m.delegation_err_window_range({}, o) };
  }
  const start = `${String(sh).padStart(2, "0")}:${String(sm).padStart(2, "0")}`;
  const end = `${String(eh).padStart(2, "0")}:${String(em).padStart(2, "0")}`;
  if (start === end) return { ok: false, reason: m.delegation_err_window_same({}, o) };
  const tz = rawTimezone.trim() || DEFAULT_DELEGATION_TIMEZONE;
  if (!isValidTimezoneClient(tz)) return { ok: false, reason: m.delegation_err_invalid_tz({ tz }, o) };
  return { ok: true, value: { start, end, timezone: tz } };
}

export function validateDelegationDraft(
  draft: DelegationDraftState,
  scope: "global" | "repo",
  locale: SupportedLocale = DEFAULT_LOCALE,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (scope === "repo") return { ok: true };
  const parsed = parseQuietWindowText(draft.quietWindowText, draft.timezone, locale);
  return parsed.ok ? { ok: true } : { ok: false, reason: parsed.reason };
}

function sameQuietWindow(
  a: PolicyDelegationQuietWindowView | null,
  b: PolicyDelegationQuietWindowView | null,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.start === b.start && a.end === b.end && a.timezone === b.timezone;
}

export function diffDelegationPatch(
  draft: DelegationDraftState,
  baseline: DelegationDraftState | null,
  scope: "global" | "repo",
): PolicySavePatch["delegation"] | undefined {
  if (scope === "repo") {
    if (!baseline || draft.enabled !== baseline.enabled) {
      return { enabled: draft.enabled };
    }
    return undefined;
  }
  const nextQw = parseQuietWindowText(draft.quietWindowText, draft.timezone);
  const prevQw = baseline ? parseQuietWindowText(baseline.quietWindowText, baseline.timezone) : { ok: true as const, value: null };
  const nextScript = draft.script.trim() || null;
  const prevScript = baseline ? (baseline.script.trim() || null) : null;
  const out: {
    quiet_window?: PolicyDelegationQuietWindowView | null;
    script?: string | null;
  } = {};
  if (nextQw.ok && (!baseline || !prevQw.ok || !sameQuietWindow(nextQw.value, prevQw.value))) {
    out.quiet_window = nextQw.value;
  }
  if (!baseline || nextScript !== prevScript) {
    out.script = nextScript;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function rebaseDelegationDraft(
  cur: DelegationDraftState,
  oldBase: DelegationDraftState | null,
  nextBase: DelegationDraftState,
): DelegationDraftState {
  if (!oldBase) return cur;
  return {
    enabled: cur.enabled === oldBase.enabled ? nextBase.enabled : cur.enabled,
    quietWindowText: cur.quietWindowText === oldBase.quietWindowText ? nextBase.quietWindowText : cur.quietWindowText,
    timezone: cur.timezone === oldBase.timezone ? nextBase.timezone : cur.timezone,
    script: cur.script === oldBase.script ? nextBase.script : cur.script,
  };
}

export function formatDelegationSectionSummary(
  draft: DelegationDraftState,
  scope: "global" | "repo",
  snap?: DelegationSnapshotView | null,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const o = { locale };
  if (scope === "repo") {
    if (!draft.enabled) return m.delegation_summary_repo_disabled({}, o);
    return draft.quietWindowText.trim()
      ? m.delegation_summary_repo_allowed_window({ window: draft.quietWindowText.trim() }, o)
      : m.delegation_summary_repo_allowed_inherit({}, o);
  }
  const parts: string[] = [];
  if (draft.quietWindowText.trim()) parts.push(draft.quietWindowText.trim());
  if (draft.script.trim()) parts.push(m.delegation_summary_custom_script({}, o));
  if (parts.length === 0) return snap?.activeLease ? m.delegation_summary_temp_lease({}, o) : m.delegation_summary_no_window({}, o);
  return parts.join(" · ");
}

export function formatRemainingLeaseMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return "";
  const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h${String(mins).padStart(2, "0")}m`;
}

export interface CompensationSummaryView {
  readonly kind: string;
  readonly label: string;
  readonly detail: string;
}

export function parseCompensationSummary(
  compensationJson: string | null | undefined,
  locale: SupportedLocale = DEFAULT_LOCALE,
): CompensationSummaryView | null {
  if (!compensationJson || !compensationJson.trim()) return null;
  const o = { locale };
  try {
    const parsed = JSON.parse(compensationJson) as {
      readonly kind?: unknown;
      readonly base_sha?: unknown;
      readonly baseSha?: unknown;
      readonly command?: unknown;
      readonly summary?: unknown;
      readonly manualNote?: unknown;
    };
    if (!parsed || typeof parsed !== "object") return null;
    const kind = typeof parsed.kind === "string" ? parsed.kind : "manual_steps";
    if (kind === "git_revert") {
      const rawSha = typeof parsed.base_sha === "string" ? parsed.base_sha : typeof parsed.baseSha === "string" ? parsed.baseSha : "";
      const sha = rawSha.trim() ? rawSha.trim().slice(0, 7) : null;
      return {
        kind,
        label: m.delegation_comp_git_revert_label({}, o),
        detail: sha ? m.delegation_comp_git_revert_detail({ sha }, o) : m.delegation_comp_git_revert_label({}, o),
      };
    }
    if (kind === "command") {
      const cmd = typeof parsed.command === "string" && parsed.command.trim() ? parsed.command.trim() : m.delegation_comp_command_fallback({}, o);
      return { kind, label: m.delegation_comp_command_label({}, o), detail: cmd };
    }
    const rawNote = typeof parsed.summary === "string" ? parsed.summary : typeof parsed.manualNote === "string" ? parsed.manualNote : "";
    const note = rawNote.trim() || m.delegation_comp_manual_fallback({}, o);
    return { kind: "manual_steps", label: m.delegation_comp_manual_label({}, o), detail: note };
  } catch {
    return { kind: "manual_steps", label: m.delegation_comp_manual_label({}, o), detail: compensationJson.trim() };
  }
}
