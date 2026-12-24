import { isWithinQuietWindow } from "../../../../kernel/delegation.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";
import type { PolicySavePatch } from "../../views/policy.js";
import type { DelegationSnapshotView } from "../../views/snapshot.js";
import { type DelegationDraftState, parseQuietWindowText } from "./delegation-draft.js";

type ScriptState = "online" | "resting" | "default";
type Message = (params: Record<string, never>, options: { readonly locale: SupportedLocale }) => string;
export interface QuietWindowOverrideHint { readonly tone: "warning" | "neutral"; readonly text: string }
interface HintInput {
  readonly draft: DelegationDraftState; readonly snapDelegation: DelegationSnapshotView | null | undefined; readonly savedScript?: string | null;
  readonly scriptTest?: { readonly script: string; readonly ok: boolean | null; readonly state?: ScriptState } | null; readonly paused?: boolean; readonly nowMs?: number; readonly locale?: SupportedLocale;
}

/** True when the host runs the script that the owner sees. CLIs before 4.6 do not say which script they run. */
export function isScriptSaved(script: string, snap: DelegationSnapshotView | null | undefined, savedScript?: string | null): boolean {
  const saved = savedScript === undefined ? snap?.script : savedScript;
  return script !== "" && (saved === undefined || script === (saved ?? "").trim());
}
/** What the script says now: the newest test of the owner, or else what the host found. */
function scriptState({ draft, snapDelegation: snap, savedScript, scriptTest }: HintInput): ScriptState | undefined {
  const script = draft.script.trim(), { route, scriptProbe } = snap ?? {};
  if (script && scriptTest?.script === script && scriptTest.ok === true) return scriptTest.state;
  if (!isScriptSaved(script, snap, savedScript)) return undefined;
  if (route === "script_online") return "online";
  if (route === "script_resting") return "resting";
  return scriptProbe?.ok ? scriptProbe.state : undefined;
}

/** Tells the owner that something else decides, so the quiet window has no effect. */
export function resolveQuietWindowOverrideHint(input: HintInput): QuietWindowOverrideHint | null {
  const { draft: { quietWindowText, timezone }, snapDelegation: snap, paused, nowMs = Date.now(), locale = DEFAULT_LOCALE } = input;
  if (!quietWindowText.trim()) return null;
  const typed = parseQuietWindowText(quietWindowText, timezone, locale), window = typed.ok ? typed.value : snap?.quietWindow, isQuietNow = Boolean(window && isWithinQuietWindow(nowMs, window)), route = paused ? "paused" : snap?.route;
  const neutral = (message: Message): QuietWindowOverrideHint => ({ tone: "neutral", text: message({}, { locale }) });
  const wins = (message: Message, inWindow = message): QuietWindowOverrideHint => (isQuietNow ? { tone: "warning", text: inWindow({}, { locale }) } : neutral(message));
  if (route === "paused") return wins(m.delegation_qw_hint_paused);
  if (route === "pep_blocked" && snap?.reasonCode === "disabled_in_repo") return wins(m.delegation_qw_hint_disabled_in_repo);
  if (route === "lease") return neutral(m.delegation_qw_hint_lease);
  if (snap?.reasonCode === "online_override") return wins(m.delegation_qw_hint_online_override, m.delegation_qw_hint_online_override_active);
  const state = scriptState(input);
  if (state === "online") return wins(m.delegation_qw_hint_script_online, m.delegation_qw_hint_script_online_conflict);
  return state === "resting" ? neutral(m.delegation_qw_hint_script_resting) : null;
}

interface SavedInput {
  readonly confirmedPatches: readonly PolicySavePatch[]; readonly fallbackMessage: string; readonly nowMs?: number; readonly locale?: SupportedLocale;
  readonly snapshot: { readonly paused?: boolean; readonly dataStale?: boolean; readonly cliMissing?: boolean; readonly refreshedAt?: string; readonly delegation?: DelegationSnapshotView | null } | null | undefined;
}
/** Why a quiet window that was just saved has no effect now, although it is that time of the day. */
function overrideOf({ route, reasonCode }: DelegationSnapshotView, isPaused: boolean): Message | null {
  if (isPaused || route === "paused") return m.notice_saved_quiet_window_paused;
  if (route === "script_online") return m.notice_saved_quiet_window_overridden_script;
  if (reasonCode === "online_override") return m.notice_saved_quiet_window_overridden_online;
  return route === "pep_blocked" && reasonCode === "disabled_in_repo" ? m.notice_saved_quiet_window_repo_disabled : null;
}
/** The receipt of a save. */
export function resolveDelegationSaveNotice({ confirmedPatches, snapshot, fallbackMessage, nowMs, locale = DEFAULT_LOCALE }: SavedInput): { readonly tone: "success" | "warning"; readonly text: string } {
  const saved = confirmedPatches.findLast(({ delegation }) => delegation && "quiet_window" in delegation)?.delegation?.quiet_window, done = { tone: "success", text: fallbackMessage } as const, { delegation: live, refreshedAt, paused } = snapshot ?? {};
  if (!saved || !live || snapshot?.dataStale || snapshot?.cliMissing) return done;
  const readAt = typeof refreshedAt === "string" ? Date.parse(refreshedAt) : NaN, at = nowMs ?? (Number.isFinite(readAt) ? readAt : Date.now());
  if (!isWithinQuietWindow(at, live.quietWindow ?? saved) || live.presence === "resting") return done;
  const message = overrideOf(live, Boolean(paused));
  return message ? { tone: "warning", text: message({}, { locale }) } : done;
}
