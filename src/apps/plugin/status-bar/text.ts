import type { OrcaStatusBarUpdateParams } from "orca/worker";
import { formatCompactRemainingMs } from "../../../kernel/delegation.js";
import { classifyPipelineAttention } from "../../../kernel/pipeline/attention.js";
import { DEFAULT_LOCALE, formatLocalHostLabel, m, type SupportedLocale } from "../i18n/index.js";
import { isDisconnected, syncBadge } from "../sync-state.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import { readDelegation, type StatusBarDelegation } from "./delegation.js";

/** The entry of OwlGate in Orca's status bar. */
type Tone = NonNullable<OrcaStatusBarUpdateParams["tone"]>;
type Locale = { readonly locale: SupportedLocale };
interface Entry { readonly text: string; readonly tone: Tone; readonly tip: string }

const show = ({ text, tone, tip }: Entry): OrcaStatusBarUpdateParams => ({ id: "owlgate", icon: "gauge", text, tone, tooltip: tip });

/** `nowMs` counts the time that has passed since the snapshot. While the panel syncs, old data says so in both places. */
export function describeStatusBar(snap: V1PanelSnapshot | null, locale: SupportedLocale = DEFAULT_LOCALE, nowMs?: number, isSyncing = false): OrcaStatusBarUpdateParams {
  const o = { locale };
  if (!snap && isSyncing) return show({ text: `OwlGate · ${m.header_status_syncing({}, o)}`, tone: "neutral", tip: m.statusbar_tip_default({}, o) });
  if (!snap) return show({ text: "OwlGate", tone: "neutral", tip: m.statusbar_tip_default({}, o) });
  const current = snap.hosts.find(({ hostId }) => hostId === snap.hostId), host = formatLocalHostLabel(snap.hostId, current?.label, locale);
  if (snap.cliMissing) return show({ text: m.statusbar_disconnected({}, o), tone: "danger", tip: m.statusbar_tip_cli_missing({ host }, o) });
  if (snap.dataStale || current?.stale || snap.persistPruned) {
    if (!isSyncing && isDisconnected(current, snap.hostError)) return show({ text: m.statusbar_offline({}, o), tone: "warning", tip: m.statusbar_tip_offline({ host }, o) });
    const badge = syncBadge(locale, current, snap.hostError, isSyncing);
    return show({ text: `OwlGate · ${badge.text}`, tone: badge.tone, tip: `${host} · ${badge.text}` });
  }
  const gates = countGates(snap), entry = snap.paused ? { text: m.statusbar_paused({}, o), tone: "warning", tip: m.statusbar_tip_paused({ host }, o) } as const : describeOpen(readDelegation(snap, nowMs), host, gates.human, o), summary = summarizeGates(gates, o);
  return show({ ...entry, tip: summary ? [entry.tip, summary, m.statusbar_tip_click_footer({}, o)].join("\n") : m.statusbar_tip_inline_toggle({ head: entry.tip }, o) });
}
/** "Online" would sound as if nothing had to be done. The time that is left of a delegation stays, and so does the calm color. */
function describeOpen(state: StatusBarDelegation, host: string, waiting: number, o: Locale): Entry {
  const entry = describeDelegation(state, host, o), count = m.statusbar_waiting({ count: waiting }, o);
  return waiting === 0 ? entry : { ...entry, text: `${state.kind.startsWith("delegated") ? entry.text : "OwlGate"} · ${count}` };
}

type GateCounts = Readonly<Record<"running" | "human" | "error", number>>;
function countGates({ pipelines }: V1PanelSnapshot): GateCounts {
  const states = (pipelines ?? []).map((pipeline) => classifyPipelineAttention(pipeline) ?? pipeline.state), countOf = (state: keyof GateCounts) => states.filter((other) => other === state).length;
  return { running: countOf("running"), human: countOf("human"), error: countOf("error") };
}
function summarizeGates({ running, human, error }: GateCounts, o: Locale): string | null {
  const parts = [...(running ? [m.statusbar_tip_gates_running({ count: running }, o)] : []), ...(human ? [m.statusbar_tip_gates_human({ count: human }, o)] : []), ...(error ? [m.statusbar_tip_gates_error({ count: error }, o)] : [])];
  return parts.length > 0 ? m.statusbar_tip_gates_summary({ parts: parts.join(" · ") }, o) : null;
}

function describeDelegation(state: StatusBarDelegation, host: string, o: Locale): Entry {
  const online = (tip: string, text = m.statusbar_online({}, o)): Entry => ({ text, tone: "neutral", tip }), left = "remainingMs" in state ? formatCompactRemainingMs(state.remainingMs) : "";
  const delegated = (detail: string): Entry => ({ text: left ? m.statusbar_delegated_rem({ rem: left }, o) : m.statusbar_delegated({}, o), tone: "success", tip: m.statusbar_tip_delegated({ host, detail }, o) });
  switch (state.kind) {
    case "delegated_lease": return delegated(left ? describeLease(state, left, o) : "");
    case "delegated_quiet_window": return delegated(left ? m.statusbar_tip_delegated_window({ rem: left, start: state.quietWindow.start, end: state.quietWindow.end }, o) : "");
    case "delegated_script": return delegated(m.statusbar_tip_delegated_script({}, o));
    case "delegated_other": return delegated("");
    case "disabled_in_repo": return online(m.statusbar_tip_delegation_off({ host }, o), m.statusbar_delegation_off({}, o));
    case "online_override": return online(left ? m.statusbar_tip_online_override({ host, rem: left }, o) : m.statusbar_tip_online({ host }, o));
    case "online_scheduled": return online(m.statusbar_tip_online_window({ host, start: state.quietWindow.start, end: state.quietWindow.end }, o), m.statusbar_online_next({ start: state.quietWindow.start }, o));
    case "online_script": return online(m.statusbar_tip_online_script({ host }, o));
    case "online": return online(m.statusbar_tip_online({ host }, o));
  }
}
function describeLease({ activeLease, remainingBudget }: Extract<StatusBarDelegation, { kind: "delegated_lease" }>, rem: string, o: Locale): string {
  if (!activeLease) return m.statusbar_tip_delegated_rem({ rem }, o);
  return remainingBudget === 0 ? m.statusbar_tip_delegated_lease_exhausted({ rem }, o) : m.statusbar_tip_delegated_lease({ rem, remaining: remainingBudget ?? 0, max: activeLease.maxDecisions }, o);
}
