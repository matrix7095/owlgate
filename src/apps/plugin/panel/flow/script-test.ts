import { files, plugin, read, set } from "orca";
import { DEFAULT_DELEGATION_TIMEZONE, isValidIanaTimezone } from "../../../../kernel/delegation.js";
import { m } from "../../i18n/index.js";
import type { V1DelegationTestScriptResponse } from "../../views/replies.js";
import type { DelegationScriptDemo } from "../delegation-demos.js";
import { type DelegationDraftState, parseQuietWindowText } from "../policy/delegation-draft.js";
import { draftAtom, IDLE_SCRIPT_TEST, noticeAtom, scriptTestAtom } from "../state/atoms.js";
import { curHost, curLocale, messageOf } from "../state/reads.js";
import { patchDraft } from "./draft.js";
import { copyText } from "./navigation.js";

/** The script of the owner that says if the owner is there. */

/** A result is about the script, the window and the time zone that were tested, so a change of one of them drops it. */
export function patchDelegation(patch: Partial<DelegationDraftState>): void {
  const { delegation } = read(draftAtom), isSameScript = patch.script !== undefined && read(scriptTestAtom).script === patch.script.trim();
  patchDraft({ delegation: { ...delegation, ...patch } });
  if (patch.enabled === undefined && !isSameScript) set(scriptTestAtom, IDLE_SCRIPT_TEST);
}
export async function testScript(): Promise<void> {
  const locale = curLocale(), hostId = curHost(), started = read(draftAtom).delegation, script = started.script.trim(), window = parseQuietWindowText(started.quietWindowText, started.timezone, locale), failed = m.delegation_script_test_failed({}, { locale });
  const timezone = started.timezone.trim() || DEFAULT_DELEGATION_TIMEZONE;
  if (!script || !window.ok || !isValidIanaTimezone(timezone)) return;
  const pending = { testing: true, script, ok: null };
  set(scriptTestAtom, pending);
  const request = { hostId, script, timezone, quietWindow: window.value, locale };
  const reply = await plugin.request<V1DelegationTestScriptResponse | null>("v1.delegation.testScript", request, { timeoutMs: 10_000 }).catch((err: unknown): V1DelegationTestScriptResponse => ({ ok: false, error: messageOf(err, failed) }));
  const now = read(draftAtom).delegation;
  if (read(scriptTestAtom) !== pending || curHost() !== hostId || now.script.trim() !== script || now.quietWindowText !== started.quietWindowText || now.timezone !== started.timezone) return;
  const { ok, state, reason, error } = reply ?? { ok: false };
  set(scriptTestAtom, ok ? { testing: false, script, ok: true, ...(state ? { state } : {}), ...(reason !== undefined ? { reason } : {}) } : { testing: false, script, ok: false, error: error ?? failed });
}

export const canSaveFiles = (): boolean => Boolean(files && typeof files.saveAs === "function");
export async function saveDemo({ fileName, code }: DelegationScriptDemo): Promise<void> {
  const lo = { locale: curLocale() };
  if (!canSaveFiles()) {
    void copyText(code, m.delegation_copied_demo({ fileName }, lo), lo.locale);
    return;
  }
  try {
    const result = await files.saveAs({ suggestedName: fileName, mimeType: "text/javascript", data: code });
    if (result?.status === "saved") set(noticeAtom, { tone: "success", text: m.delegation_demo_saved({ fileName }, lo) });
  } catch {
    void copyText(code, m.delegation_demo_save_failed_copied({ fileName }, lo), lo.locale);
  }
}
