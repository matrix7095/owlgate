import { DEFAULT_DELEGATION_TIMEZONE, isValidIanaTimezone } from "../../../../kernel/delegation.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";
import type { PolicyDelegationQuietWindowView, PolicyDelegationView, PolicySavePatch } from "../../views/policy.js";
import type { DelegationSnapshotView } from "../../views/snapshot.js";

/** What the owner types about delegation. The window stays text until it is saved. */
export interface DelegationDraftState { readonly enabled: boolean; readonly quietWindowText: string; readonly timezone: string; readonly script: string }
export type PolicyLayer = "global" | "repo";
export const DEFAULT_DELEGATION_DRAFT: DelegationDraftState = { enabled: true, quietWindowText: "", timezone: DEFAULT_DELEGATION_TIMEZONE, script: "" };
const WINDOW = /^(\d{1,2}):(\d{2})\s*[-–—~]\s*(\d{1,2}):(\d{2})$/;

/** The policy comes from a file that people edit, so its values are checked here. */
export function normalizeDelegationDraft(raw: PolicyDelegationView | undefined): DelegationDraftState {
  if (!raw || typeof raw !== "object") return DEFAULT_DELEGATION_DRAFT;
  const { quiet_window: quiet, script, enabled } = raw, textOf = (value: unknown) => (typeof value === "string" ? value.trim() : ""), start = textOf(quiet?.start), end = textOf(quiet?.end);
  return { enabled: enabled !== false, quietWindowText: start && end ? `${start}-${end}` : "", timezone: textOf(quiet?.timezone) || DEFAULT_DELEGATION_TIMEZONE, script: textOf(script) };
}

type WindowField = "quiet_window" | "timezone";
export type QuietWindowResult = { readonly ok: true; readonly value: PolicyDelegationQuietWindowView | null } | { readonly ok: false; readonly reason: string; readonly field: WindowField };
export function parseQuietWindowText(rawText: string, rawTimezone: string, locale: SupportedLocale = DEFAULT_LOCALE): QuietWindowResult {
  const o = { locale }, text = rawText.trim(), fail = (reason: string, field: WindowField = "quiet_window") => ({ ok: false, reason, field }) as const;
  if (!text) return { ok: true, value: null };
  const [, startHour = "", startMinute = "", endHour = "", endMinute = ""] = WINDOW.exec(text) ?? [];
  if (!startHour) return fail(m.delegation_err_window_format({}, o));
  if (Number(startHour) > 23 || Number(endHour) > 23 || Number(startMinute) > 59 || Number(endMinute) > 59) return fail(m.delegation_err_window_range({}, o));
  const start = `${startHour.padStart(2, "0")}:${startMinute}`, end = `${endHour.padStart(2, "0")}:${endMinute}`, timezone = rawTimezone.trim() || DEFAULT_DELEGATION_TIMEZONE;
  if (start === end) return fail(m.delegation_err_window_same({}, o));
  return isValidIanaTimezone(timezone) ? { ok: true, value: { start, end, timezone } } : fail(m.delegation_err_invalid_tz({ tz: timezone }, o), "timezone");
}
/** A project can only switch delegation on or off, so its window is not checked. */
export const validateDelegationDraft = ({ quietWindowText, timezone }: DelegationDraftState, layer: PolicyLayer, locale?: SupportedLocale): QuietWindowResult =>
  layer === "repo" ? { ok: true, value: null } : parseQuietWindowText(quietWindowText, timezone, locale);

const sameWindow = (a: PolicyDelegationQuietWindowView | null, b: PolicyDelegationQuietWindowView | null) => a === b || (a !== null && b !== null && a.start === b.start && a.end === b.end && a.timezone === b.timezone);
/** What to save. Without a baseline nothing is known about the file, so every value goes out. */
export function diffDelegationPatch(draft: DelegationDraftState, baseline: DelegationDraftState | null, layer: PolicyLayer): PolicySavePatch["delegation"] | undefined {
  if (layer === "repo") return baseline?.enabled === draft.enabled ? undefined : { enabled: draft.enabled };
  const window = parseQuietWindowText(draft.quietWindowText, draft.timezone), before = baseline && parseQuietWindowText(baseline.quietWindowText, baseline.timezone), script = draft.script.trim() || null;
  const isWindowNew = window.ok && !(before?.ok && sameWindow(window.value, before.value)), isScriptNew = !baseline || script !== (baseline.script.trim() || null);
  return isWindowNew || isScriptNew ? { ...(isWindowNew ? { quiet_window: window.value } : {}), ...(isScriptNew ? { script } : {}) } : undefined;
}
/** Keeps what the owner changed, and takes the rest from the policy that is saved now. */
export function rebaseDelegationDraft(draft: DelegationDraftState, before: DelegationDraftState | null, now: DelegationDraftState): DelegationDraftState {
  if (!before) return draft;
  const pick = <K extends keyof DelegationDraftState>(key: K) => (draft[key] === before[key] ? now[key] : draft[key]);
  return { enabled: pick("enabled"), quietWindowText: pick("quietWindowText"), timezone: pick("timezone"), script: pick("script") };
}

export function formatDelegationSectionSummary({ enabled, quietWindowText, script }: DelegationDraftState, layer: PolicyLayer, snap?: DelegationSnapshotView | null, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const o = { locale }, window = quietWindowText.trim(), hasScript = script.trim() !== "";
  if (layer === "repo") {
    if (!enabled) return m.delegation_summary_repo_disabled({}, o);
    return window ? m.delegation_summary_repo_allowed_window({ window }, o) : m.delegation_summary_repo_allowed_inherit({}, o);
  }
  if (window || hasScript) return [window, hasScript ? m.delegation_summary_custom_script({}, o) : ""].filter(Boolean).join(" · ");
  if (snap?.activeLease?.requiresRenewal) return m.delegation_reason_lease_requires_renewal({}, o);
  return snap?.activeLease ? m.delegation_summary_temp_lease({}, o) : m.delegation_summary_no_window({}, o);
}

export type LeaseTtlPresetId = "2h" | "4h" | "8h" | "until_0900";
export interface LeaseTtlPreset { readonly id: LeaseTtlPresetId; readonly label: string; readonly forDuration: string | null; readonly untilClock: string | null }
export function getLeaseTtlPresets(locale: SupportedLocale = DEFAULT_LOCALE): readonly LeaseTtlPreset[] {
  const o = { locale }, lasting = (id: "2h" | "4h" | "8h", label: string) => ({ id, label, forDuration: id, untilClock: null });
  return [lasting("2h", m.delegation_ttl_2h({}, o)), lasting("4h", m.delegation_ttl_4h({}, o)), lasting("8h", m.delegation_ttl_8h({}, o)), { id: "until_0900", label: m.delegation_ttl_until_0900({}, o), forDuration: null, untilClock: "09:00" }];
}
