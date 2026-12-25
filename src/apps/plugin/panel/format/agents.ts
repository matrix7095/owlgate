import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";
import { AGENT_LABELS } from "../../views/guidance.js";
import type { GuidanceAgentStatus } from "../../../../kernel/guidance-types.js";
import type { ModelOptionView } from "../../hosts/types.js";
import type { PipelineStepView } from "../../../../kernel/pipeline/types.js";

const DISPLAY_NAMES = new Map([["opencode", "OpenCode"]]);
const nonEmpty = (parts: readonly string[]): string => parts.filter(Boolean).join(" · ");

export const agentLabel = (agent: string): string => (Object.hasOwn(AGENT_LABELS, agent) ? AGENT_LABELS[agent]! : agent);
function formatAgentName(agent: string | null | undefined): string {
  const key = (agent ?? "").trim().toLowerCase();
  return DISPLAY_NAMES.get(key) ?? key.slice(0, 1).toUpperCase() + key.slice(1);
}
/** The name in the catalog without the brand, which the agent beside it already tells. */
function shortModelName(agent: string | null | undefined, model: string | null | undefined, catalog: readonly ModelOptionView[]): string {
  const id = (model ?? "").trim(), known = id ? catalog.find((entry) => (!agent || entry.agent.toLowerCase() === agent.toLowerCase()) && entry.model === id) : undefined;
  return known?.label ? known.label.replace(/^Claude\s+/i, "").trim() : id.replace(/^claude-/i, "").trim();
}
export const formatStepAgentModel = ({ agent, model }: Pick<PipelineStepView, "agent" | "model">, catalog: readonly ModelOptionView[]): string => nonEmpty([formatAgentName(agent), shortModelName(agent, model, catalog)]);

type Message = (params: Record<string, never>, options: { readonly locale: SupportedLocale }) => string;
const GUIDANCE_REASONS = new Map<string, Message>([
  ["unsupported", m.guidance_reason_unsupported], ["not_installed", m.guidance_reason_not_installed], ["disabled_by_user", m.guidance_reason_disabled],
  ["needs_trust", m.guidance_reason_needs_trust], ["paused_by_switch", m.guidance_reason_paused], ["active", m.guidance_reason_active],
]);
const GUIDANCE_HINTS = new Map<string, Message>([["disabled_by_user", m.guidance_action_hint_disabled], ["needs_trust", m.guidance_action_hint_needs_trust], ["paused_by_switch", m.guidance_action_hint_paused]]);

/** The host sends a code and its own words. A code that this plugin does not know shows the words. */
export function formatGuidanceAgentReason({ reason, reasonCode, reasonParams, configPaths }: Pick<GuidanceAgentStatus, "state" | "configPaths" | "reason" | "reasonCode" | "reasonParams">, locale: SupportedLocale = DEFAULT_LOCALE): string {
  if (reasonCode !== "partial") return (reasonCode && GUIDANCE_REASONS.get(reasonCode)?.({}, { locale })) || reason;
  const { total: givenTotal, installed: givenInstalled } = (reasonParams ?? {}) as { readonly total?: unknown; readonly installed?: unknown };
  const total = typeof givenTotal === "number" ? givenTotal : configPaths.length, installed = typeof givenInstalled === "number" ? givenInstalled : configPaths.filter((path) => path.installed).length;
  return total > 0 ? m.guidance_reason_partial({ installed, total }, { locale }) : reason;
}
export function formatGuidanceAgentActionHint({ id, actionHint, actionHintCode, actionHintParams }: Pick<GuidanceAgentStatus, "state" | "id" | "actionHint" | "actionHintCode" | "actionHintParams">, locale: SupportedLocale = DEFAULT_LOCALE): string | null {
  if (!actionHint) return null;
  const { id: given } = (actionHintParams ?? {}) as { readonly id?: unknown }, target = { id: typeof given === "string" && given ? given : id };
  if (actionHintCode === "install") return m.guidance_action_hint_install(target, { locale });
  if (actionHintCode === "partial") return m.guidance_action_hint_partial(target, { locale });
  return (actionHintCode && GUIDANCE_HINTS.get(actionHintCode)?.({}, { locale })) || actionHint;
}

type Params = Readonly<Record<string, string | number>>;
type Reason = (params: Params, options: { readonly locale: SupportedLocale }) => string | null;
/** A sentence with gaps. Without a value for each gap there is no sentence. */
const filled = <K extends string>(names: readonly K[], message: (params: { readonly [name in K]: string }, options: { readonly locale: SupportedLocale }) => string): Reason => (params, options) => {
  const values = names.map((name) => [name, String(params[name] ?? "")] as const);
  return values.every(([, value]) => value) ? message(Object.fromEntries(values) as Record<K, string>, options) : null;
};
const always = (message: Message): Reason => (_params, options) => message({}, options);
const DELEGATION_REASONS = new Map<string, readonly Reason[]>([
  ["paused", [always(m.delegation_reason_paused)]],
  ["disabled_in_repo", [always(m.delegation_reason_disabled_in_repo)]],
  ["online_default", [always(m.delegation_reason_online_default)]],
  ["pep_blocked", [always(m.delegation_reason_pep_blocked)]],
  ["lease_active", [filled(["leaseId", "remaining", "max"], m.delegation_reason_lease_active)]],
  ["lease_budget_exhausted", [filled(["leaseId", "used", "max"], m.delegation_reason_lease_budget_exhausted)]],
  ["script_resting", [filled(["detail"], m.delegation_reason_script_resting_detail), always(m.delegation_reason_script_resting)]],
  ["script_online", [filled(["detail"], m.delegation_reason_script_online_detail), always(m.delegation_reason_script_online)]],
  ["quiet_window", [filled(["start", "end", "timezone"], m.delegation_reason_quiet_window)]],
  ["online_override", [filled(["expiresAt"], m.delegation_reason_online_override)]],
  ["pep_invalid_path", [filled(["detail"], m.delegation_reason_pep_invalid_path)]],
  ["pep_l2_risk", [filled(["rules"], m.delegation_reason_pep_l2_risk)]],
  ["pep_outside_allowed_paths", [filled(["paths"], m.delegation_reason_pep_outside_allowed_paths)]],
]);
export function formatDelegationReason({ reason, reasonCode, reasonParams }: { readonly reason?: string | null; readonly reasonCode?: string | null; readonly reasonParams?: Params | null }, locale: SupportedLocale = DEFAULT_LOCALE): string {
  for (const sentence of DELEGATION_REASONS.get(reasonCode ?? "") ?? []) {
    const text = sentence(reasonParams ?? {}, { locale });
    if (text) return text;
  }
  return reason ?? "";
}
