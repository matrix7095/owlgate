import type { CliOutput } from "../../../contracts/index.js";
import type { OrcaAgentQuotaSnapshot } from "../../../ports/orca.js";
import { resolveOrcaPort } from "../../../usecases/runtime.js";
import { okOutput } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { formatQuotaWindows } from "../text-format.js";

function describeQuota({ agent, status, pools, ...windows }: OrcaAgentQuotaSnapshot): string {
  if (status !== "ok") return `  - ${agent}: ${status}`;
  if (agent !== "antigravity" || !pools?.length) return `  - ${agent}: ${formatQuotaWindows(windows, { fallback: "ok (no window data)" })}`;
  return `  - ${agent}: ${pools.map((p) => `${p.label ?? p.poolId} (${formatQuotaWindows(p, { fallback: "none" })})`).join(", ")}`;
}

/** `owlgate quotas`. A fake Orca without one of the two calls gets the real one, as every command does. */
export async function handleQuotas(ctx: CliRuntimeContext): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const real = resolveOrcaPort({}, ctx.cwd).orca, orca = ctx.orca;
  const [agents, installed] = await Promise.all([
    (orca?.listRateLimits ? orca.listRateLimits() : real.listRateLimits!()).catch(() => []), (orca?.listInstalledAgents ? orca.listInstalledAgents() : real.listInstalledAgents()).catch(() => []),
  ]);
  const installedAgents = [...new Set(installed.map((a) => a.id.trim().toLowerCase()).filter(Boolean))], fetchedAt = new Date().toISOString();
  const lines = [`OwlGate quotas (${agents.length} agent(s), ${fetchedAt}):`, ...(agents.length > 0 ? agents.map(describeQuota) : ["  (unavailable)"])];
  return { ...okOutput("quotas", { agents, installedAgents, fetchedAt }), plainText: `${lines.join("\n")}\n` };
}
