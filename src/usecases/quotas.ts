import type { OrcaAgentInfo, OrcaAgentQuotaSnapshot } from "../ports/orca.js";

/** Installed agents are useful even when Orca cannot report their quotas. */
export async function loadQuotas(listRateLimits: () => Promise<readonly OrcaAgentQuotaSnapshot[]>, listInstalledAgents: () => Promise<readonly OrcaAgentInfo[]>) {
  const [agents, installed] = await Promise.allSettled([listRateLimits(), listInstalledAgents()]);
  const ids = installed.status === "fulfilled" ? installed.value.map(({ id }) => id.trim().toLowerCase()).filter(Boolean) : [];
  return { agents: agents.status === "fulfilled" ? agents.value : null, installedAgents: [...new Set(ids)] };
}
