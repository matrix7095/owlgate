import { isSupportedGuidanceAgent, normalizeGuidanceAgentId } from "./guidance-types.js";
import type { GuidanceActionHintCode, GuidanceAgentState, GuidanceAgentStatus, GuidanceConfigPathStatus } from "./guidance-types.js";

export function summarizeAgentGuidanceStatus(input: { readonly id: string; readonly name: string; readonly guidanceEnabled: boolean; readonly configPaths: readonly GuidanceConfigPathStatus[] }): GuidanceAgentStatus {
  const id = normalizeGuidanceAgentId(input.id), paths = input.configPaths;
  const mk = (
    state: GuidanceAgentState,
    reason: string,
    actionHint: string | null,
    opts: {
      readonly supported?: boolean;
      readonly reasonParams?: Readonly<Record<string, string | number>>;
      readonly actionHintCode?: GuidanceActionHintCode | null;
      readonly actionHintParams?: Readonly<Record<string, string | number>>;
    } = {},
  ): GuidanceAgentStatus => {
    const supported = opts.supported ?? true;
    return {
      id,
      name: input.name,
      supported,
      state,
      reason,
      reasonCode: state,
      ...(opts.reasonParams ? { reasonParams: opts.reasonParams } : {}),
      actionHint,
      actionHintCode: opts.actionHintCode ?? null,
      ...(opts.actionHintParams ? { actionHintParams: opts.actionHintParams } : {}),
      configPaths: supported ? paths : [],
    };
  };
  if (!isSupportedGuidanceAgent(id)) return mk("unsupported", "Auto-guidance is not supported for this agent yet (use the global owlgate skill and push guard)", null, { supported: false, actionHintCode: null });
  const installed = paths.filter((p) => p.installed).length;
  if (paths.length === 0 || installed === 0) return mk("not_installed", "OwlGate guidance hook is not installed", `Run owlgate guidance install --agent ${id}`, { actionHintCode: "install", actionHintParams: { id } });
  if (installed < paths.length) return mk("partial", `Hook installed in ${installed}/${paths.length} config files; some copies are missing`, `Run owlgate guidance install --agent ${id}`, { reasonParams: { installed, total: paths.length }, actionHintCode: "partial", actionHintParams: { id } });
  if (id === "codex" && paths.some((p) => p.disabled === true)) return mk("disabled_by_user", "OwlGate hook is explicitly disabled in Codex (enabled = false)", "Run /hooks in Codex to enable the OwlGate hook", { actionHintCode: "disabled_by_user" });
  if (id === "codex" && paths.some((p) => p.trusted === false)) return mk("needs_trust", "Codex hook written; awaiting first-time trust confirmation", "Run /hooks in Codex to trust the OwlGate hook", { actionHintCode: "needs_trust" });
  if (!input.guidanceEnabled) return mk("paused_by_switch", "Hook installed, but global guidance switch is off", "Run owlgate guidance on", { actionHintCode: "paused_by_switch" });
  return mk("active", "Active (reminds on session start, after compaction, and on turn start as needed)", null, { actionHintCode: null });
}
