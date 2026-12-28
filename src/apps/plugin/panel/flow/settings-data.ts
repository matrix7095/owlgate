import { plugin, read, set } from "orca";
import { needsGuidanceAttention } from "../../views/guidance.js";
import { m } from "../../i18n/index.js";
import type { V1DiagnosticsListResponse, V1GuidanceStatusResponse, V1ModelsListResponse, V1QuotasListResponse } from "../../views/replies.js";
import { type DiagnosticsState, type GuidanceState, diagnosticsAtom, guidanceAtom, modelsAtom, NO_DIAGNOSTICS, NO_GUIDANCE, NO_MODELS, NO_QUOTAS, quotasAtom } from "../state/atoms.js";
import { guidanceCache, modelsCache, quotasCache } from "../state/caches.js";
import { curHost, curLocale, curSettingsTab, isFresh, messageOf } from "../state/reads.js";
import { sequences } from "../state/sequences.js";

/** What the settings show about a host, besides its policy. Each list keeps the old values until the new ones arrive. */
const MODELS_TTL_MS = 600_000, GUIDANCE_TTL_MS = 600_000, QUOTAS_TTL_MS = 120_000, TIMEOUT_MS = 60_000;
/** Reports can be long, so they are not stored. */
const diagnosticsCache = new Map<string, Pick<DiagnosticsState, "count" | "warnCount" | "reportText">>();

/** Many warnings name the agent twice. */
function cleanWarning(raw: string): string {
  const line = raw.trim(), [, agent, text] = /^([a-z0-9_-]+)\s*[:：]\s*(.+)$/i.exec(line) ?? [];
  if (!agent || !text) return line;
  const again = new RegExp(`^(?:${agent}\\s*[:：]\\s*)+`, "i");
  return `${agent}: ${text.trim().replace(again, "").trim()}`;
}
export function catalogWarnings(reply: V1ModelsListResponse | null | undefined): { readonly warnings: readonly string[]; readonly error: string | null } {
  const { warnings: listed, error } = reply ?? {}, warnings = (Array.isArray(listed) && listed.length > 0 ? listed : typeof error === "string" ? error.split(";") : []).map(cleanWarning).filter(Boolean);
  return { warnings, error: warnings.length > 0 ? warnings.join("; ") : null };
}

/** Shows what is known of a host at once. */
export function showKnownData(hostId: string, isNewHost: boolean): { readonly hasModels: boolean; readonly hasDiagnostics: boolean } {
  const models = modelsCache.get(hostId), guidance = guidanceCache.get(hostId), quotas = quotasCache.get(hostId), diagnostics = diagnosticsCache.get(hostId), known = { hostId, loading: false };
  const isMissing = (shown: { readonly hostId: string | null }) => isNewHost || shown.hostId !== hostId;
  if (models && isMissing(read(modelsAtom))) set(modelsAtom, { ...models, ...known });
  if (guidance && isMissing(read(guidanceAtom))) showGuidance({ ...known, status: guidance.status, error: null });
  if (quotas && isMissing(read(quotasAtom))) set(quotasAtom, { ...quotas, installedAgents: quotas.installedAgents ?? [], ...known, error: null });
  if (isNewHost) {
    set(diagnosticsAtom, { ...NO_DIAGNOSTICS, ...diagnostics, hostId });
    if (!models) set(modelsAtom, NO_MODELS);
    if (!guidance) set(guidanceAtom, NO_GUIDANCE);
    if (!quotas) set(quotasAtom, NO_QUOTAS);
  }
  return { hasModels: Boolean(models), hasDiagnostics: Boolean(diagnostics) };
}

export async function loadDiagnostics(): Promise<void> {
  const hostId = curHost(), id = sequences.diagnostics.next(), shown = read(diagnosticsAtom), isWanted = () => sequences.diagnostics.isNewest(id) && curHost() === hostId;
  set(diagnosticsAtom, { ...(shown.hostId === hostId ? shown : NO_DIAGNOSTICS), hostId, loading: true });
  const reply = await plugin.request<V1DiagnosticsListResponse>("diagnostics.list", { hostId }, { timeoutMs: 10_000 }).catch(() => null);
  if (!isWanted()) return;
  if (typeof reply?.reportText !== "string") {
    set(diagnosticsAtom, { ...read(diagnosticsAtom), hostId, loading: false });
    return;
  }
  const entries = Array.isArray(reply.entries) ? reply.entries : [], report = { count: entries.length, warnCount: entries.filter(({ level }) => level === "warn" || level === "error").length, reportText: reply.reportText };
  diagnosticsCache.set(hostId, report);
  set(diagnosticsAtom, { hostId, loading: false, ...report });
}

/** A manual choice lasts until the host or the problems change. */
export function showGuidance(next: GuidanceState): void {
  const previous = read(guidanceAtom), sameHost = previous.hostId === next.hostId;
  const issueKey = next.status ? next.status.agents.filter(needsGuidanceAttention)
    .map(({ id, state, skill }) => JSON.stringify([id, state === "paused_by_switch" ? "active" : state, skill?.state]))
    .sort().join() : sameHost ? previous.issueKey : undefined;
  const keep = sameHost && previous.expanded !== undefined && previous.issueKey === issueKey;
  set(guidanceAtom, { ...next, ...(issueKey !== undefined ? { issueKey } : {}), ...(keep ? { expanded: previous.expanded } : {}) });
}

export async function loadGuidance(force = false): Promise<void> {
  const hostId = curHost(), cached = guidanceCache.get(hostId), shown = read(guidanceAtom);
  if (!force && cached && isFresh(cached.fetchedAtMs, GUIDANCE_TTL_MS)) {
    showGuidance({ hostId, loading: false, status: cached.status, error: null });
    return;
  }
  const id = sequences.guidance.next(), failed = () => m.guidance_load_failed({}, { locale: curLocale() });
  showGuidance({ hostId, loading: true, status: shown.hostId === hostId ? shown.status : (cached?.status ?? null), error: null });
  const reply = await plugin.request<V1GuidanceStatusResponse>("v1.guidance.status", { hostId, ...(force ? { force: true } : {}) }, { timeoutMs: TIMEOUT_MS }).catch((err: unknown) => ({ ok: false, status: undefined, error: messageOf(err, failed()) }));
  const status = reply?.ok ? reply.status : undefined;
  if (status) guidanceCache.set(hostId, { status, fetchedAtMs: Date.now() });
  if (sequences.guidance.isNewest(id) && curHost() === hostId) showGuidance({ hostId, loading: false, status: status ?? null, error: status ? null : (reply?.error ?? failed()) });
}

export async function loadModels(force = false): Promise<void> {
  const hostId = curHost(), id = sequences.models.next(), shown = read(modelsAtom), isWanted = () => sequences.models.isNewest(id) && curHost() === hostId;
  set(modelsAtom, { ...(shown.hostId === hostId ? shown : { ...NO_MODELS, models: shown.models }), hostId, loading: true, error: null });
  try {
    const reply = await plugin.request<V1ModelsListResponse>("v1.models.list", { hostId, force }, { timeoutMs: TIMEOUT_MS });
    if (!isWanted()) return;
    const catalog = { models: Array.isArray(reply?.models) ? reply.models : [], fetchedAt: Date.now(), ...catalogWarnings(reply) };
    modelsCache.set(hostId, catalog);
    set(modelsAtom, { hostId, loading: false, ...catalog });
  } catch (err) {
    const error = messageOf(err, m.notice_models_failed({}, { locale: curLocale() }));
    if (isWanted()) set(modelsAtom, { hostId, loading: false, models: read(modelsAtom).models, fetchedAt: Date.now(), warnings: [error], error });
  }
}
export function showCachedCatalog(hostId: string, reply: V1ModelsListResponse | null): void {
  if (!reply?.cached || !Array.isArray(reply.models)) return;
  const catalog = { models: reply.models, fetchedAt: null, ...catalogWarnings(reply) };
  modelsCache.set(hostId, catalog);
  set(modelsAtom, { hostId, loading: false, ...catalog });
}

export async function loadQuotas(force = false): Promise<void> {
  const hostId = curHost(), cached = quotasCache.get(hostId), shown = read(quotasAtom), known = { agents: cached?.agents ?? [], installedAgents: cached?.installedAgents ?? [], fetchedAt: cached?.fetchedAt ?? null };
  if (!force && cached && isFresh(cached.fetchedAt, QUOTAS_TTL_MS)) {
    set(quotasAtom, { hostId, loading: false, ...known, error: null });
    return;
  }
  const id = sequences.quotas.next(), isWanted = () => sequences.quotas.isNewest(id) && curHost() === hostId, failed = () => m.quota_unavailable({}, { locale: curLocale() }), before = shown.hostId === hostId ? shown : known;
  set(quotasAtom, { ...before, hostId, loading: true, error: null });
  try {
    const reply = await plugin.request<V1QuotasListResponse>("v1.quotas.list", { hostId, ...(force ? { force: true } : {}) }, { timeoutMs: TIMEOUT_MS }), fetchedAt = Date.now();
    if (!isWanted()) return;
    if (!reply?.ok) {
      set(quotasAtom, { ...before, hostId, loading: false, fetchedAt, error: reply?.error ?? failed() });
      return;
    }
    const installed: readonly unknown[] = Array.isArray(reply.installedAgents) ? reply.installedAgents : [];
    const quotas = { agents: Array.isArray(reply.agents) ? reply.agents : [], installedAgents: installed.flatMap((agent) => (typeof agent === "string" && agent.trim() ? [agent.trim().toLowerCase()] : [])), fetchedAt };
    quotasCache.set(hostId, quotas);
    set(quotasAtom, { hostId, loading: false, ...quotas, error: null });
  } catch (err) {
    if (isWanted()) set(quotasAtom, { ...read(quotasAtom), hostId, loading: false, error: messageOf(err, failed()) });
  }
}

function needsModels(hostId: string): boolean {
  const { hostId: shownHost, loading, fetchedAt } = read(modelsAtom);
  return shownHost !== hostId || (!loading && (fetchedAt === null || Date.now() - fetchedAt >= MODELS_TTL_MS));
}
/** Reads what a tab of the settings shows. */
export function loadSettingsData(tab = curSettingsTab()): void {
  if (tab === "system") {
    void loadDiagnostics();
    void loadGuidance();
    return;
  }
  if (needsModels(curHost())) void loadModels();
  void loadQuotas();
}
