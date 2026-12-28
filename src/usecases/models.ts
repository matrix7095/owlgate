import { MODEL_CATALOG_FALLBACK_MAX_AGE_MS, readModelCatalogCache, writeModelCatalogCache, type CachedAgentCatalog } from "../adapters/fs/model-catalog-cache.js";
import { OrcaCliPort } from "../adapters/orca-cli/index.js";
import { resolveV1StateDir } from "../adapters/sqlite/paths.js";
import type { OwlGatePolicy } from "../contracts/index.js";
import { canFallbackToCachedCatalog, classifyCatalogProbeError, formatCatalogFailureShort } from "../kernel/model-catalog.js";
import { isSupportedGateAgent } from "../kernel/model-family.js";
import type { AvailableModel } from "../kernel/policy.js";
import { resolveModelQuotaFromSnapshots } from "../kernel/quota.js";
import type { OrcaModelInfo, OrcaModelListOutcome, OrcaPort } from "../ports/orca.js";
import type { Desk } from "./desk.js";
import type { RuntimeContext } from "./runtime.js";

/** Which models can review now. A catalog that worked lately stands in for one that fails for a passing reason. */

export interface ModelDiscoveryResult {
  readonly available: readonly AvailableModel[];
  readonly unavailableAgents: Readonly<Record<string, string>>;
  readonly cachedFallbackAgents: Readonly<Record<string, string>>;
}
type CatalogSource = Pick<OrcaPort, "listInstalledAgents" | "listModels" | "listModelsDetailed" | "listRateLimits">;
interface DiscoveryOptions {
  readonly stateDir?: string | undefined; readonly nowMs?: number; readonly supportedOnly?: boolean;
  readonly probeAgents?: ReadonlySet<string>;
}

const idOf = (agent: string): string => agent.trim().toLowerCase();

/** The catalog cache as it was read, and what this run changes in it. */
class CatalogCache {
  readonly #stored: Readonly<Record<string, CachedAgentCatalog>>;
  readonly #next: Record<string, CachedAgentCatalog>;
  #isChanged = false;
  constructor(readonly stateDir: string | undefined, readonly nowMs: number) {
    this.#stored = stateDir ? readModelCatalogCache(stateDir) : {};
    this.#next = { ...this.#stored };
  }
  recent(id: string): readonly OrcaModelInfo[] | null {
    const entry = this.#stored[id];
    return entry && entry.models.length > 0 && this.nowMs - entry.atMs <= MODEL_CATALOG_FALLBACK_MAX_AGE_MS ? entry.models : null;
  }
  put(id: string, models: readonly OrcaModelInfo[]): void {
    const stored = this.#stored[id];
    if (stored && stored.atMs > this.nowMs) return;
    this.#next[id] = { atMs: this.nowMs, models };
    this.#isChanged = true;
  }
  drop(id: string): void {
    if (!(id in this.#next)) return;
    delete this.#next[id];
    this.#isChanged = true;
  }
  /** An empty list of agents is more likely a failed read than an empty machine, so it removes nothing. */
  keepOnly(installed: ReadonlySet<string>): void {
    if (installed.size > 0) for (const id of Object.keys(this.#next)) if (!installed.has(id)) this.drop(id);
  }
  save(): void {
    if (this.stateDir && this.#isChanged) writeModelCatalogCache(this.stateDir, this.#next, this.nowMs);
  }
}

/** Either role can warm the other's fallback catalog before a provider becomes unavailable. */
export function discoverPolicyModels({ ctx, orca, isFakeOrca }: Desk, roles: OwlGatePolicy["roles"]): Promise<ModelDiscoveryResult> {
  const candidates = [...roles.reviewer, ...roles.oracle];
  const probeAgents = new Set(candidates.filter((c) => c.enabled !== false).map((c) => idOf(c.agent)));
  return discoverAvailableModels(orca, { stateDir: resolveModelCatalogStateDir(ctx), supportedOnly: !isFakeOrca, probeAgents });
}

export async function discoverAvailableModels(orca: CatalogSource, opts: DiscoveryOptions = {}): Promise<ModelDiscoveryResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const [installed, quotas] = await Promise.all([orca.listInstalledAgents(), orca.listRateLimits ? orca.listRateLimits().catch(() => []) : []]);
  const agents = opts.supportedOnly ? installed.filter((a) => isSupportedGateAgent(idOf(a.id))) : installed;
  const available: AvailableModel[] = [];
  const unavailableAgents: Record<string, string> = {}, cachedFallbackAgents: Record<string, string> = {};
  const offer = (models: readonly OrcaModelInfo[], fallbackReason?: string) => {
    for (const { agent, model, family, efforts } of models) {
      const quota = resolveModelQuotaFromSnapshots(agent, model, family, quotas, nowMs);
      available.push({ agent, model, family, ...(quota ? { quota } : {}), ...(fallbackReason ? { catalogFallbackReason: fallbackReason } : efforts?.length ? { efforts } : {}) });
    }
  };
  const { probeAgents } = opts;
  const probes = probeAgents ? agents.filter(({ id }) => probeAgents.has(idOf(id))) : agents;
  const outcomes = await Promise.all(probes.map(async ({ id }) => ({ agent: id, outcome: await listAgentModels(orca, id) })));
  // Another project can refresh a skipped agent while these probes are in flight.
  const cache = new CatalogCache(opts.stateDir, nowMs);
  for (const { agent, outcome } of outcomes) {
    const id = idOf(agent);
    if (outcome.ok) {
      if (outcome.models.length > 0) cache.put(id, outcome.models); else cache.drop(id);
      offer(outcome.models);
      continue;
    }
    const error = outcome.errorMessage?.trim() || "model discovery failed", reason = formatCatalogFailureShort(error, agent);
    const recent = canFallbackToCachedCatalog(error) ? cache.recent(id) : null;
    if (recent) {
      cachedFallbackAgents[id] = reason;
      offer(recent, reason);
    } else {
      if (classifyCatalogProbeError(error) === "cli_missing") cache.drop(id);
      unavailableAgents[id] = reason;
    }
  }
  cache.keepOnly(new Set(agents.map((a) => idOf(a.id)).filter(Boolean)));
  cache.save();
  return { available, unavailableAgents, cachedFallbackAgents };
}

async function listAgentModels(orca: CatalogSource, agent: string): Promise<OrcaModelListOutcome> {
  try { return orca.listModelsDetailed ? await orca.listModelsDetailed(agent) : { ok: true, models: await orca.listModels(agent) }; }
  catch (err) { return { ok: false, models: [], errorMessage: err instanceof Error ? err.message : String(err) }; }
}

export const listAvailableModels = async (orca: CatalogSource, opts?: DiscoveryOptions): Promise<AvailableModel[]> => [...(await discoverAvailableModels(orca, opts)).available];

/** Where the catalog cache belongs. A fake Orca gets one only when the test names its own directory, so that no test writes into the user's cache. */
export function resolveModelCatalogStateDir(ctx: RuntimeContext): string | undefined {
  if (!ctx.orca || ctx.stateDir || ctx.env?.["OWLGATE_STATE_DIR"]?.trim()) return resolveV1StateDir(ctx);
  const db = ctx.v1DbPath?.trim();
  return db && db !== ":memory:" && db !== ctx.env?.["OWLGATE_V1_DB_PATH"]?.trim() ? resolveV1StateDir(ctx) : undefined;
}

export async function discoverAvailableModelsFromCtx(ctx: RuntimeContext): Promise<ModelDiscoveryResult> {
  const stateDir = resolveModelCatalogStateDir(ctx), fake = fakeCatalog(ctx.orca);
  try { return await (fake ? discoverAvailableModels(fake, { stateDir }) : discoverAvailableModels(new OrcaCliPort({ defaultCwd: ctx.cwd }), { stateDir, supportedOnly: true })); }
  catch { return { available: [], unavailableAgents: {}, cachedFallbackAgents: {} }; }
}

function fakeCatalog(orca: RuntimeContext["orca"]): CatalogSource | null {
  const detailed = orca?.listModelsDetailed?.bind(orca), quotas = orca?.listRateLimits?.bind(orca);
  const listModels = orca?.listModels?.bind(orca) ?? (detailed && (async (agent: string) => (await detailed(agent)).models));
  if (!orca?.listInstalledAgents || !listModels) return null;
  return { listInstalledAgents: orca.listInstalledAgents.bind(orca), listModels, ...(detailed ? { listModelsDetailed: detailed } : {}), ...(quotas ? { listRateLimits: quotas } : {}) };
}
