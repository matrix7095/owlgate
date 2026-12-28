import type { CodexTrustReceipt, GuidanceAgentStatus, GuidanceStatusPayload } from "../../../kernel/guidance-types.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";

/** The agents that OwlGate can remind, and what the panel shows about them. */
export const AGENT_LABELS: Readonly<Record<string, string>> = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode", pi: "Pi" };
export const KNOWN_AGENTS = ["claude", "codex", "antigravity", "opencode", "pi"] as const;

/** What the panel says after the reminders of an agent changed. Codex has to trust a hook first, so its receipt says more than a warning. */
export function describeGuidanceChange(label: string, receipt: CodexTrustReceipt | undefined, [warning = ""]: readonly string[], locale: SupportedLocale): string {
  const isChinese = locale === "zh-CN", detail = receipt ? describeTrust(receipt, locale).join(isChinese ? "；" : "; ") : warning;
  if (!detail) return label;
  return isChinese ? `${label}（${detail}）` : `${label} (${detail})`;
}
function describeTrust({ state, reason, configPath, confirmed, unresolved, persistedOnly, disabled }: CodexTrustReceipt, locale: SupportedLocale): string[] {
  const o = { locale }, areAllDisabled = disabled.length > 0 && [confirmed, unresolved, persistedOnly].every(({ length }) => length === 0);
  const lines: Partial<Record<CodexTrustReceipt["state"], () => string[]>> = {
    granted: () => [m.worker_codex_trust_granted({ path: configPath ? `${locale === "zh-CN" ? "：" : ": "}${configPath}` : "" }, o)],
    unchanged: () => (areAllDisabled ? [] : [m.worker_codex_trust_unchanged({}, o)]),
    skipped: () => [m.worker_codex_trust_skipped({ reason: reason ?? m.worker_codex_trust_unknown_reason({}, o) }, o)],
    unconfirmed: () => [
      m.worker_codex_trust_unconfirmed({ reason: reason ?? m.worker_codex_trust_recheck_failed({}, o) }, o),
      ...persistedOnly.map((key) => m.worker_codex_trust_persisted_only({ key }, o)), ...unresolved.map((key) => m.worker_codex_trust_unresolved({ key }, o)),
    ],
  };
  return [...(lines[state]?.() ?? []), ...disabled.map((key) => m.worker_codex_trust_disabled({ key }, o))];
}

export const needsGuidanceAttention = ({ supported, state, skill }: GuidanceAgentStatus): boolean =>
  supported && (state === "not_installed" || state === "partial" || state === "needs_trust" || state === "disabled_by_user" || skill?.state === "missing" || skill?.state === "outdated");

/** CLIs before 4.10 report no skill state and install only the reminder hooks. */
export const isHooksOnlyCli = (status: GuidanceStatusPayload | undefined): boolean => Boolean(status?.agents.some(({ supported }) => supported)) && !status?.agents.some(({ skill }) => skill);

/** The status after the switch for all agents was turned, without asking the host again. */
export function flipGuidanceStatusEnabled({ agents }: GuidanceStatusPayload, enabled: boolean, locale: SupportedLocale = DEFAULT_LOCALE): GuidanceStatusPayload {
  const o = { locale }, from = enabled ? "paused_by_switch" : "active";
  const now: Partial<GuidanceAgentStatus> = enabled
    ? { state: "active", reason: m.guidance_reason_active({}, o), reasonCode: "active", actionHint: null, actionHintCode: null }
    : { state: "paused_by_switch", reason: m.guidance_reason_paused({}, o), reasonCode: "paused_by_switch", actionHint: m.guidance_action_hint_paused({}, o), actionHintCode: "paused_by_switch" };
  return { enabled, agents: agents.map((agent) => (agent.state === from ? { ...agent, ...now } : agent)) };
}
