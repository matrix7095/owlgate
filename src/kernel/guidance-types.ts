export type GuidanceAgentId = "claude" | "antigravity" | "codex" | "opencode" | "pi";
export type GuidanceClient = "claude" | "codex" | "agy" | "opencode" | "pi";
export type GuidanceEvent = "session_start" | "turn_start";
export type GuidanceAgentState = "active" | "paused_by_switch" | "not_installed" | "partial" | "needs_trust" | "disabled_by_user" | "unsupported";
export type GuidanceReasonCode = GuidanceAgentState;
export type GuidanceActionHintCode = "install" | "partial" | "disabled_by_user" | "needs_trust" | "paused_by_switch";
export type CodexSlotsTrust = "trusted" | "untrusted" | "disabled";
export interface GuidanceConfigPathStatus { readonly path: string; readonly installed: boolean; readonly trusted?: boolean; readonly disabled?: boolean; }
export type AgentSkillState = "ready" | "external" | "outdated" | "missing";
export interface AgentSkillStatus { readonly state: AgentSkillState; readonly path: string; }
export interface GuidanceAgentStatus {
  readonly id: string; readonly name: string; readonly supported: boolean; readonly state: GuidanceAgentState;
  readonly reason: string; readonly actionHint: string | null;
  readonly reasonCode?: GuidanceReasonCode;
  readonly reasonParams?: Readonly<Record<string, string | number>>;
  readonly actionHintCode?: GuidanceActionHintCode | null;
  readonly actionHintParams?: Readonly<Record<string, string | number>>;
  readonly configPaths: readonly GuidanceConfigPathStatus[];
  readonly skill?: AgentSkillStatus;
}
export interface GuidanceStatusPayload { readonly enabled: boolean; readonly agents: readonly GuidanceAgentStatus[]; }
export interface GuidanceHookLauncher { readonly interp: string; readonly entry: string; readonly electron: boolean; readonly path: string; }
export interface CodexHookSlot {
  readonly eventKey: "SessionStart" | "UserPromptSubmit"; readonly trustEvent: "session_start" | "user_prompt_submit";
  readonly groupIdx: number; readonly hookIdx: number; readonly identity: string;
}
export interface CodexHookTrustEntry { readonly enabled?: boolean; readonly trustedHash?: string; }
export interface CodexTrustReceipt {
  readonly state: "skipped" | "unchanged" | "granted" | "unconfirmed"; readonly reason?: string; readonly configPath?: string;
  readonly confirmed: readonly string[]; readonly disabled: readonly string[]; readonly unresolved: readonly string[]; readonly persistedOnly: readonly string[];
}

export const SUPPORTED_GUIDANCE_AGENTS: readonly GuidanceAgentId[] = ["claude", "antigravity", "codex", "opencode", "pi"];
export const isSupportedGuidanceAgent = (id: string): id is GuidanceAgentId => id === "claude" || id === "antigravity" || id === "codex" || id === "opencode" || id === "pi";
export const normalizeGuidanceAgentId = (raw: string): string => { const l = raw.trim().toLowerCase(); return l === "agy" || l === "antigravity" ? "antigravity" : l; };
