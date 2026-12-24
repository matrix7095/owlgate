import type { GuidanceAgentStatus, GuidanceStatusPayload } from "../../../kernel/guidance.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";

/** The agents that OwlGate can remind, and what the panel shows about them. */
export const AGENT_LABELS: Readonly<Record<string, string>> = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode", pi: "Pi" };
export const KNOWN_AGENTS = ["claude", "codex", "antigravity", "opencode", "pi"] as const;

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
