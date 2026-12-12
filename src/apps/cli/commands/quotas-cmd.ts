import type { CliOutput } from "../../../contracts/index.js";
import { OrcaCliPort } from "../../../adapters/orca-cli/index.js";
import type { OrcaAgentQuotaSnapshot } from "../../../ports/orca.js";
import { okOutput } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { formatQuotaWindows } from "../text-format.js";

function formatQuotaLine(q: OrcaAgentQuotaSnapshot): string {
  if (q.status !== "ok") return `  - ${q.agent}: ${q.status}`;
  if (q.pools && q.pools.length > 0 && q.agent === "antigravity") {
    const parts = q.pools.map((p) => `${p.label ?? p.poolId} (${formatQuotaWindows(p, { fallback: "none" })})`);
    return `  - ${q.agent}: ${parts.join(", ")}`;
  }
  return `  - ${q.agent}: ${formatQuotaWindows(q, { fallback: "ok (no window data)" })}`;
}

export async function handleQuotas(ctx: CliRuntimeContext): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const port = new OrcaCliPort({ defaultCwd: ctx.cwd });
  const emptyQuotas = (): readonly OrcaAgentQuotaSnapshot[] => [];
  const emptyInstalled = (): readonly { readonly id: string }[] => [];
  const [agents, installedRaw] = await Promise.all([
    (ctx.orca?.listRateLimits ? ctx.orca.listRateLimits() : port.listRateLimits()).catch(emptyQuotas),
    (ctx.orca?.listInstalledAgents ? ctx.orca.listInstalledAgents() : port.listInstalledAgents()).catch(emptyInstalled),
  ]);
  const installedAgents = Array.from(new Set(installedRaw.map((a) => a.id.trim().toLowerCase()).filter(Boolean)));
  const fetchedAt = new Date().toISOString();
  const lines = [
    `OwlGate quotas (${agents.length} agent(s), ${fetchedAt}):`,
    ...(agents.length > 0 ? agents.map(formatQuotaLine) : ["  (unavailable)"]),
  ];
  return {
    ...okOutput("quotas", { agents, installedAgents, fetchedAt }),
    plainText: `${lines.join("\n")}\n`,
  };
}
