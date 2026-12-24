import { CATALOG_CLI_MISSING_RE } from "../../../kernel/model-catalog.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { envNameOf, type HostKey, toHostKey } from "../host-key.js";
import type { ModelCatalog } from "../hosts/models.js";
import type { ModelOptionView } from "../hosts/types.js";
import type { V1ModelsListResponse } from "../views/replies.js";
import type { ModelCatalogSummaryView } from "../views/snapshot.js";
import type { DiagnosticsLog } from "./diagnostics-log.js";
import { answerKnown, type AnswerRequest } from "./host-answers.js";
import { HostCache } from "./host-cache.js";
import type { PersistQueue } from "./persist-queue.js";
import { MAX_PERSISTED_HOSTS, STORAGE } from "./storage-keys.js";

const TTL_MS = 600_000, WARNED_TTL_MS = 60_000, EMPTY_TTL_MS = 15_000;
const hasWarning = ({ warnings, error }: ModelCatalog): boolean => Boolean(error || warnings?.length);

/** The models of each host. Reading them takes seconds, so they are kept between runs of the plugin. */
export class ModelCatalogs {
  private readonly cache: HostCache<HostKey, ModelCatalog>;
  constructor(private readonly parts: { readonly queue: PersistQueue; readonly log: DiagnosticsLog; readonly now: () => number; readonly ask: (envName: string | null) => Promise<ModelCatalog> }) {
    this.cache = new HostCache(TTL_MS, parts.now, () => parts.queue.add(STORAGE.model, () => this.toStored()));
  }

  async list(request: AnswerRequest): Promise<V1ModelsListResponse> {
    const { hostId, force } = request, describe = (value: ModelCatalog) => ({ ok: value.models.length > 0 || !value.error, hostId, ...value });
    return answerKnown(this.cache, request, { describe, unknown: { ok: true, hostId, models: [] } }) ?? describe((await this.read(hostId, force)).value);
  }
  /** The models that a host names now. Those that are only remembered are left out, because they may not be usable. */
  async ask(hostId: HostKey): Promise<readonly ModelOptionView[]> { return (await this.read(hostId, false)).named; }
  /** Both ways to ask share this read, so that a slow one cannot replace the answer of a later, forced one. */
  private read(hostId: HostKey, force: boolean): Promise<{ readonly value: ModelCatalog; readonly named: readonly ModelOptionView[] }> {
    const { ask, log, now } = this.parts;
    return this.cache.read(hostId, force, async () => {
      const startedAt = now(), answer = await ask(envNameOf(hostId)), { warnings, error, models } = mergeModelCatalogWithCache(this.cache.peek(hostId)?.value.models ?? [], answer);
      const value = { models, ...(warnings?.length ? { warnings } : {}), ...(error ? { error } : {}) }, isWarned = hasWarning(value);
      log.add({ level: warnings?.length ? "warn" : "info", event: "v1.models.list", hostId, durationMs: now() - startedAt, detail: `models=${models.length}${error ? ` warnings=${error}` : ""}` });
      return { reply: { value, named: answer.models }, store: { value, ttlMs: models.length === 0 ? (isWarned ? 0 : EMPTY_TTL_MS) : isWarned ? WARNED_TTL_MS : TTL_MS } };
    });
  }

  /** Undefined unless every agent has told its models, not long ago. */
  complete(hostId: HostKey): readonly ModelOptionView[] | undefined {
    const value = this.cache.fresh(hostId)?.value;
    return value && !hasWarning(value) ? value.models : undefined;
  }
  summary(hostId: HostKey): ModelCatalogSummaryView {
    const { value, atMs } = this.cache.peek(hostId) ?? {};
    return { count: value?.models.length ?? 0, fetchedAt: atMs ?? null, warningCount: value?.warnings?.length ?? (value?.error ? 1 : 0) };
  }

  private toStored(): Record<string, unknown> {
    const worth = [...this.cache.all()].filter(([, { value }]) => value.models.length > 0 || !hasWarning(value)).slice(0, MAX_PERSISTED_HOSTS);
    return Object.fromEntries(worth.map(([hostId, { value, atMs, ttlMs }]) => [hostId, { atMs, ttlMs, ...value }]));
  }
  readStored(stored: unknown): void {
    for (const [id, raw] of Object.entries(isPlainObject(stored) ? stored : {})) {
      const hostId = toHostKey(id);
      if (hostId !== id || !isPlainObject(raw)) continue;
      const { atMs, ttlMs, models, error } = raw, warnings = Array.isArray(raw["warnings"]) ? raw["warnings"].filter((warning) => typeof warning === "string") : [];
      if (typeof atMs !== "number" || !Array.isArray(models)) continue;
      this.cache.seed(hostId, { atMs, ttlMs: typeof ttlMs === "number" ? ttlMs : TTL_MS, value: { models, ...(warnings.length > 0 ? { warnings } : {}), ...(typeof error === "string" ? { error } : {}) } });
    }
  }
}

/** Keeps the known models of an agent that could not be read this time. An agent that is not installed any more loses them. */
export function mergeModelCatalogWithCache(known: readonly ModelOptionView[], next: ModelCatalog): ModelCatalog {
  const warnings = next.warnings?.length ? next.warnings : next.error?.split(";") ?? [], idOf = (agent: string) => agent.trim().toLowerCase();
  const warned = warnings.flatMap((text) => {
    const [, agent, detail] = /^([a-z0-9_-]+)\s*[:：]\s*(.+)$/i.exec(text.trim()) ?? [];
    return agent && detail ? [{ agent: agent.toLowerCase(), isGone: agent.toLowerCase() !== "orca" && CATALOG_CLI_MISSING_RE.test(detail.trim()) }] : [];
  });
  const gone = new Set(warned.filter(({ isGone }) => isGone).map(({ agent }) => agent)), failed = new Set(warned.filter(({ isGone }) => !isGone).map(({ agent }) => agent)), listed = new Set(next.models.map(({ agent }) => idOf(agent)));
  // A warning of Orca itself says nothing about a single agent, so all of them can be missing.
  const carried = known.filter(({ agent }) => idOf(agent) && !listed.has(idOf(agent)) && !gone.has(idOf(agent)) && (failed.has("orca") || failed.has(idOf(agent))));
  return carried.length > 0 ? { ...next, models: [...next.models, ...carried] } : next;
}
