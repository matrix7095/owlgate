import { isWithinQuietWindow } from "../../../kernel/delegation.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import type {
  DelegationSnapshotView,
  PolicyDelegationQuietWindowView,
  PolicySavePatch,
} from "../v1-panel-service.js";
import { parseQuietWindowText, type DelegationDraftState } from "./delegation.js";

export interface QuietWindowOverrideHint {
  readonly tone: "warning" | "neutral";
  readonly text: string;
}

export function resolveQuietWindowOverrideHint(input: {
  readonly draft: DelegationDraftState;
  readonly snapDelegation: DelegationSnapshotView | null | undefined;
  readonly savedScript?: string | null;
  readonly scriptTest?: {
    readonly script: string;
    readonly ok: boolean | null;
    readonly state?: "online" | "resting" | "default";
  } | null;
  readonly paused?: boolean;
  readonly nowMs?: number;
  readonly locale?: SupportedLocale;
}): QuietWindowOverrideHint | null {
  const { draft, snapDelegation, savedScript, scriptTest, paused, locale = DEFAULT_LOCALE } = input;
  const lo = { locale };
  if (!draft.quietWindowText.trim()) return null;

  const parsedDraftQw = parseQuietWindowText(draft.quietWindowText, draft.timezone, locale);
  const effectiveQw = parsedDraftQw.ok ? parsedDraftQw.value : (snapDelegation?.quietWindow ?? null);
  const nowMs = input.nowMs ?? Date.now();
  const inQuietNow = Boolean(effectiveQw && isWithinQuietWindow(nowMs, effectiveQw));

  const curScript = draft.script.trim();
  const savedScriptRaw = savedScript !== undefined ? savedScript : snapDelegation?.script;
  const scriptMatchesSaved = curScript.length > 0 && (savedScriptRaw === undefined || curScript === (savedScriptRaw ?? "").trim());
  const testMatches = Boolean(curScript.length > 0 && scriptTest && scriptTest.script === curScript && scriptTest.ok === true);

  const route = paused ? "paused" : snapDelegation?.route;
  const reasonCode = snapDelegation?.reasonCode;

  if (route === "paused") {
    return { tone: inQuietNow ? "warning" : "neutral", text: m.delegation_qw_hint_paused({}, lo) };
  }
  if (route === "pep_blocked" && reasonCode === "disabled_in_repo") {
    return { tone: inQuietNow ? "warning" : "neutral", text: m.delegation_qw_hint_disabled_in_repo({}, lo) };
  }
  if (route === "lease") {
    return { tone: "neutral", text: m.delegation_qw_hint_lease({}, lo) };
  }
  if (reasonCode === "online_override") {
    return {
      tone: inQuietNow ? "warning" : "neutral",
      text: inQuietNow ? m.delegation_qw_hint_online_override_active({}, lo) : m.delegation_qw_hint_online_override({}, lo),
    };
  }

  let effectiveScriptState: "online" | "resting" | "default" | undefined;
  if (curScript.length === 0) {
    effectiveScriptState = undefined;
  } else if (testMatches) {
    effectiveScriptState = scriptTest!.state;
  } else if (scriptMatchesSaved) {
    if (route === "script_online") effectiveScriptState = "online";
    else if (route === "script_resting") effectiveScriptState = "resting";
    else if (snapDelegation?.scriptProbe?.ok) effectiveScriptState = snapDelegation.scriptProbe.state;
  }

  if (effectiveScriptState === "online") {
    return {
      tone: inQuietNow ? "warning" : "neutral",
      text: inQuietNow ? m.delegation_qw_hint_script_online_conflict({}, lo) : m.delegation_qw_hint_script_online({}, lo),
    };
  }
  if (effectiveScriptState === "resting") {
    return { tone: "neutral", text: m.delegation_qw_hint_script_resting({}, lo) };
  }
  return null;
}

export function resolveDelegationSaveNotice(input: {
  readonly confirmedPatches: readonly PolicySavePatch[];
  readonly snapshot: {
    readonly paused?: boolean;
    readonly dataStale?: boolean;
    readonly cliMissing?: boolean;
    readonly refreshedAt?: string;
    readonly delegation?: DelegationSnapshotView | null;
  } | null | undefined;
  readonly fallbackMessage: string;
  readonly nowMs?: number;
  readonly locale?: SupportedLocale;
}): { readonly tone: "success" | "warning"; readonly text: string } {
  const { confirmedPatches, snapshot, fallbackMessage, locale = DEFAULT_LOCALE } = input;
  const lo = { locale };
  let lastPatchedQw: PolicyDelegationQuietWindowView | null | undefined;
  for (const patch of confirmedPatches) {
    if (patch.delegation && "quiet_window" in patch.delegation) {
      lastPatchedQw = patch.delegation.quiet_window;
    }
  }
  if (!lastPatchedQw) return { tone: "success", text: fallbackMessage };
  if (!snapshot || snapshot.dataStale || snapshot.cliMissing || !snapshot.delegation) {
    return { tone: "success", text: fallbackMessage };
  }
  const del = snapshot.delegation;
  const effectiveQw = del.quietWindow ?? lastPatchedQw;
  const refMs = typeof snapshot.refreshedAt === "string" ? Date.parse(snapshot.refreshedAt) : Number.NaN;
  const evalNowMs = input.nowMs ?? (Number.isFinite(refMs) ? refMs : Date.now());
  if (!isWithinQuietWindow(evalNowMs, effectiveQw) || del.presence === "resting") {
    return { tone: "success", text: fallbackMessage };
  }
  if (snapshot.paused || del.route === "paused") {
    return { tone: "warning", text: m.notice_saved_quiet_window_paused({}, lo) };
  }
  if (del.route === "script_online") {
    return { tone: "warning", text: m.notice_saved_quiet_window_overridden_script({}, lo) };
  }
  if (del.reasonCode === "online_override") {
    return { tone: "warning", text: m.notice_saved_quiet_window_overridden_online({}, lo) };
  }
  if (del.route === "pep_blocked" && del.reasonCode === "disabled_in_repo") {
    return { tone: "warning", text: m.notice_saved_quiet_window_repo_disabled({}, lo) };
  }
  return { tone: "success", text: fallbackMessage };
}
