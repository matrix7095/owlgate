import type { CliOutput } from "../../../contracts/index.js";
import { OrcaCliPort } from "../../../adapters/orca-cli/index.js";
import type { OrcaAgentQuotaSnapshot } from "../../../ports/orca.js";
import { okOutput } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

function formatQuotaLine(q: OrcaAgentQuotaSnapshot): string {
  if (q.status !== "ok") return `  - ${q.agent}: ${q.status}`;
  if (q.pools && q.pools.length > 0 && q.agent === "antigravity") {
    const parts = q.pools.map((p) => {
      const ws = [
        p.session ? `5h ${p.session.remainingPct}%` : "",
        p.weekly ? `wk ${p.weekly.remainingPct}%` : "",
      ].filter(Boolean).join(" / ");
      return `${p.label ?? p.poolId}(${ws || "none"})`;
    });
    return `  - ${q.agent}: ${parts.join(", ")}`;
  }
  const parts = [
    q.session ? `5h left ${q.session.remainingPct}%` : "",
    q.weekly ? `wk left ${q.weekly.remainingPct}%` : "",
    q.monthly ? `mo left ${q.monthly.remainingPct}%` : "",
  ].filter(Boolean);
  return `  - ${q.agent}: ${parts.length ? parts.join(" · ") : "ok (no window data)"}`;
}

export async function handleQuotas(ctx: CliRuntimeContext): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const port = new OrcaCliPort({ defaultCwd: ctx.cwd });
  const [agents, installedRaw] = await Promise.all([
    (ctx.orca?.listRateLimits ? ctx.orca.listRateLimits() : port.listRateLimits()).catch(() => [] as readonly OrcaAgentQuotaSnapshot[]),
    (ctx.orca?.listInstalledAgents ? ctx.orca.listInstalledAgents() : port.listInstalledAgents()).catch(() => [] as readonly { readonly id: string }[]),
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
