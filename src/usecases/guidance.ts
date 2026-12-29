import { inspectAgentSkill, installAgentSkill, uninstallAgentSkill } from "../adapters/fs/agent-skill.js";
import {
  discoverAntigravityHookPaths, discoverClaudeSettingsPaths, discoverCodexHookLocations, discoverOpenCodePluginPaths, discoverPiExtensionPaths,
  inspectClientGuidanceHooks, installClientGuidanceHooks, trustInstalledCodexHooks, uninstallClientGuidanceHooks, type ClientHooksOptions,
} from "../adapters/fs/client-hooks.js";
import { listInstalledOrcaAgents } from "../adapters/orca-cli/index.js";
import { readRemindDbState } from "../adapters/sqlite/readonly.js";
import { defaultV1DbPath, SqliteV1Store } from "../adapters/sqlite/store.js";
import { isSupportedGuidanceAgent, normalizeGuidanceAgentId, SUPPORTED_GUIDANCE_AGENTS, type CodexTrustReceipt, type GuidanceAgentId, type GuidanceStatusPayload } from "../kernel/guidance-types.js";
import { summarizeAgentGuidanceStatus } from "../kernel/guidance-status.js";

/** The skill and the reminders that OwlGate installs for each agent. */
interface InstalledAgent { readonly id: string; readonly name: string }
export interface GuidanceRuntimeOptions extends ClientHooksOptions { readonly v1DbPath?: string; readonly cliVersion?: string; readonly installedAgents?: readonly InstalledAgent[] }

const NAMES: Readonly<Record<GuidanceAgentId, string>> = { claude: "Claude", antigravity: "Antigravity", codex: "Codex", opencode: "OpenCode", pi: "Pi" };
const HAS_CONFIG: Readonly<Record<GuidanceAgentId, (opts?: ClientHooksOptions) => boolean>> = {
  claude: (o) => discoverClaudeSettingsPaths(o).length > 0, antigravity: (o) => discoverAntigravityHookPaths(o).length > 0, codex: (o) => discoverCodexHookLocations(o).present,
  opencode: (o) => discoverOpenCodePluginPaths(o).length > 0, pi: (o) => discoverPiExtensionPaths(o).length > 0,
};

/** The agents that Orca knows, or else those whose configuration is on this machine. */
function findInstalledAgents(opts: GuidanceRuntimeOptions = {}): readonly InstalledAgent[] {
  const byId = new Map<string, InstalledAgent>();
  for (const { id: raw, name } of opts.installedAgents ?? listInstalledOrcaAgents()) {
    const id = normalizeGuidanceAgentId(raw);
    if (!byId.has(id)) byId.set(id, { id, name: name || id });
  }
  return byId.size > 0 ? [...byId.values()] : (Object.keys(NAMES) as GuidanceAgentId[]).filter((id) => HAS_CONFIG[id](opts)).map((id) => ({ id, name: NAMES[id] }));
}

export function buildGuidanceStatus(opts: GuidanceRuntimeOptions = {}): GuidanceStatusPayload {
  const enabled = readRemindDbState(opts.v1DbPath ?? defaultV1DbPath(), {})?.guidanceSetting !== "0";
  const agents = findInstalledAgents(opts).map(({ id, name }) => {
    if (!isSupportedGuidanceAgent(id)) return summarizeAgentGuidanceStatus({ id, name, guidanceEnabled: enabled, configPaths: [] });
    return { ...summarizeAgentGuidanceStatus({ id, name, guidanceEnabled: enabled, configPaths: inspectClientGuidanceHooks(id, { ...opts, agentInstalled: true }) }), skill: inspectAgentSkill(id, opts) };
  });
  return { enabled, agents };
}

export function switchGuidance(opts: GuidanceRuntimeOptions, isOn: boolean): void {
  const store = new SqliteV1Store(opts.v1DbPath ?? defaultV1DbPath());
  try { store.setSetting("guidance", isOn ? "1" : "0"); } finally { store.close(); }
}

export interface GuidanceChange {
  readonly targets: readonly GuidanceAgentId[]; readonly updatedPaths: readonly string[]; readonly preservedInertSlots: number;
  readonly warnings: readonly string[]; readonly codexTrust?: CodexTrustReceipt; readonly status: GuidanceStatusPayload;
}

/** Installing hooks for a new agent also switches reminders on. */
export async function changeGuidance(action: "install" | "uninstall", agent: string | undefined, given: GuidanceRuntimeOptions): Promise<GuidanceChange | { readonly unsupported: string }> {
  const named = agent === undefined ? null : normalizeGuidanceAgentId(agent);
  if (named !== null && !isSupportedGuidanceAgent(named)) return { unsupported: `Unsupported agent "${agent}". Supported: ${SUPPORTED_GUIDANCE_AGENTS.join(", ")} (alias: agy).` };
  const agents = named === null ? findInstalledAgents(given) : null, isInstall = action === "install", targets = agents ? agents.map((a) => a.id).filter(isSupportedGuidanceAgent) : [named!];
  const isHooked = (id: GuidanceAgentId) => inspectClientGuidanceHooks(id, given).some((p) => p.installed);
  const updatedPaths: string[] = [], warnings: string[] = [];
  let addedHooks = false;
  let preservedInertSlots = 0, codexTrust: CodexTrustReceipt | undefined;
  for (const id of targets) {
    const isNew = isInstall && !isHooked(id);
    const hooks = isInstall ? installClientGuidanceHooks(id, given) : uninstallClientGuidanceHooks(id, given);
    if (isNew && hooks.updatedPaths.length > 0) addedHooks = true;
    if (hooks.codexPending) codexTrust = await trustInstalledCodexHooks(hooks.codexPending, given);
    // Two agents can share one copy of the skill, so it stays while another one still uses it.
    const skill = isInstall ? installAgentSkill(id, given) : uninstallAgentSkill(id, SUPPORTED_GUIDANCE_AGENTS.filter((other) => other !== id && isHooked(other)), given);
    updatedPaths.push(...hooks.updatedPaths, ...skill.updatedPaths);
    warnings.push(...hooks.warnings, ...skill.warnings);
    preservedInertSlots += hooks.preservedInertSlots;
  }
  if (targets.length === 0) warnings.push(`No installed agents supporting auto-guidance detected on this host; no client config ${isInstall ? "written" : "modified"}.`);
  if (addedHooks) switchGuidance(given, true);
  return { targets, updatedPaths, preservedInertSlots, warnings, ...(codexTrust ? { codexTrust } : {}), status: buildGuidanceStatus(agents ? { ...given, installedAgents: agents } : given) };
}
