import { AGENT_LABELS } from "../views/guidance.js";
import { LOCAL_HOST } from "../host-key.js";
import type { AgentQuestion, LocalAgent } from "../hosts/local/client.js";
import type { ModelCatalogs } from "./model-catalogs.js";

const TTL_MS = 600_000;

/** The agents that are installed on this machine. Asking Orca starts a process, so the list of models serves too when it is complete. */
export class LocalAgents {
  private known: { readonly atMs: number; readonly agents: readonly LocalAgent[]; readonly isExact: boolean } | null = null;
  constructor(private readonly models: ModelCatalogs, private readonly now: () => number, private readonly ask: () => Promise<readonly LocalAgent[]>) {}

  async list({ isExact = false, force = false }: AgentQuestion = {}): Promise<readonly LocalAgent[]> {
    const { known } = this, ageMs = known ? this.now() - known.atMs : -1;
    if (!force && known && ageMs >= 0 && ageMs < TTL_MS && (known.isExact || !isExact)) return known.agents;
    const derived = force || isExact ? [] : this.fromModels();
    if (derived.length > 0) return this.keep(derived, false);
    return this.keep(await this.ask().catch(() => []), true);
  }
  private keep(agents: readonly LocalAgent[], isExact: boolean): readonly LocalAgent[] {
    this.known = { atMs: this.now(), agents, isExact };
    return agents;
  }
  private fromModels(): readonly LocalAgent[] {
    const names = new Map<string, string>();
    for (const { agent } of this.models.complete(LOCAL_HOST) ?? []) {
      const id = agent.trim().toLowerCase();
      if (id && !names.has(id)) names.set(id, AGENT_LABELS[id] ?? agent);
    }
    return [...names].map(([id, name]) => ({ id, name }));
  }
}
