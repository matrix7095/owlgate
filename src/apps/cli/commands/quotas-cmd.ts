import type { OrcaAgentQuotaSnapshot } from "../../../ports/orca.js";
import { loadQuotas } from "../../../usecases/quotas.js";
import { resolveOrcaPort } from "../../../usecases/runtime.js";
import type { CliRuntimeContext } from "../context.js";
import { errorOutput, okOutput, type CommandResult } from "../output.js";
import { formatQuotaWindows } from "../text-format.js";

function describeQuota({ agent, status, pools, ...windows }: OrcaAgentQuotaSnapshot): string {
  if (status !== "ok") return `  - ${agent}: ${status}`;
  if (agent !== "antigravity" || !pools?.length) return `  - ${agent}: ${formatQuotaWindows(windows, { fallback: "ok (no window data)" })}`;
  return `  - ${agent}: ${pools.map((p) => `${p.label ?? p.poolId} (${formatQuotaWindows(p, { fallback: "none" })})`).join(", ")}`;
}

/** `owlgate quotas`. A fake Orca without one of the two calls gets the real one, as every command does. */
export async function handleQuotas(ctx: CliRuntimeContext): Promise<CommandResult> {
  const real = resolveOrcaPort({}, ctx.cwd).orca, orca = ctx.orca;
  const { agents, installedAgents } = await loadQuotas(
    async () => orca?.listRateLimits ? orca.listRateLimits() : real.listRateLimits!(),
    async () => orca?.listInstalledAgents ? orca.listInstalledAgents() : real.listInstalledAgents(),
  );
  if (!agents) return errorOutput("quotas", "QUOTAS_UNAVAILABLE", "Failed to read quotas from Orca.", 1, "owlgate quotas", { installedAgents });
  const fetchedAt = new Date().toISOString();
  const lines = [`OwlGate quotas (${agents.length} agent(s), ${fetchedAt}):`, ...(agents.length > 0 ? agents.map(describeQuota) : ["  (unavailable)"])];
  return { ...okOutput("quotas", { agents, installedAgents, fetchedAt }), plainText: `${lines.join("\n")}\n` };
}
