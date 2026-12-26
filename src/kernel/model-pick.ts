import type { OwlGatePolicy, RoleCandidate } from "../contracts/index.js";
import type { OrcaEffort } from "../ports/orca.js";
import { assertNever } from "./assert-never.js";
import { formatCatalogFallbackNote, formatSkippedUnavailableNote, type SkippedUnavailableCandidate } from "./model-catalog.js";
import { inferModelFamily, isProvenCrossFamily } from "./model-family.js";
import { classifyModelQuota, getAgentQuotaThreshold, resolveQuotaConfig, type ModelQuotaInfo, type ResolvedQuotaConfig } from "./quota.js";

export type CrossFamilyMode = "prefer_cross" | "require_cross" | "any";
export interface AvailableModel { readonly agent: string; readonly model: string; readonly family?: string; readonly efforts?: readonly OrcaEffort[]; readonly quota?: ModelQuotaInfo; readonly catalogFallbackReason?: string; }
export interface ModelPick {
  readonly agent: string; readonly model: string; readonly effort: OrcaEffort; readonly family: string; readonly crossFamily: boolean | null;
  readonly quotaFallback?: boolean; readonly quotaNote?: string; readonly catalogNote?: string;
}
export interface OraclePickOptions { readonly authorFamily?: string | null; readonly avoidFamily?: string | null; readonly overrideEffort?: OrcaEffort; readonly unavailableAgents?: Readonly<Record<string, string>>; }

type Families = string | readonly string[] | null;
interface SkippedQuotaCandidate { readonly agent: string; readonly model: string; readonly detail: string; }
interface Skips {
  readonly quota: SkippedQuotaCandidate[];
  readonly unavailable: SkippedUnavailableCandidate[];
  readonly unsupported: string[];
}
const emptySkips = (): Skips => ({ quota: [], unavailable: [], unsupported: [] });

export interface ModelSearch {
  readonly candidates: readonly RoleCandidate[]; readonly available: readonly AvailableModel[];
  readonly defaultEffort: OrcaEffort; readonly overrideEffort?: OrcaEffort | undefined; readonly quotaConfig?: ResolvedQuotaConfig | undefined;
  /** Agent name in lower case, with the reason why its models could not be read. */
  readonly unavailableAgents?: Readonly<Record<string, string>> | undefined;
  readonly busyAgents?: ReadonlySet<string> | undefined;
  readonly checkEffort?: boolean;
  /** A live session may go on with a model below its quota threshold. */
  readonly degradedIsHealthy?: boolean;
}

export const normalizeFamily = (v: string | null | undefined): string | null => {
  const t = v?.trim().toLowerCase();
  return t && t !== "unknown" ? t : null;
};
const provenFamilies = (exclude: Families): readonly string[] =>
  (typeof exclude === "string" ? [exclude] : exclude ?? []).map(normalizeFamily).filter((f): f is string => f !== null);
const agentKey = (agent: string): string => agent.trim().toLowerCase();

const belowThreshold = (name: string, detail: string | null | undefined): Pick<ModelPick, "quotaFallback" | "quotaNote"> =>
  ({ quotaFallback: true, ...(detail ? { quotaNote: `All candidates below quota threshold; falling back to ${name} (${detail})` } : {}) });

function unsupportedEffort(search: ModelSearch, { agent, model, efforts }: AvailableModel, effort: OrcaEffort): string | undefined {
  if (!search.checkEffort || !efforts?.length || efforts.includes(effort)) return undefined;
  return `Skipped ${agent}/${model}: unsupported effort ${effort} (listed: ${efforts.join(", ")})`;
}

/** The first candidate that is allowed, listed by Orca and within its quota, and the ones passed over before it. */
function scan(search: ModelSearch, exclude: Families, pass: { readonly acceptDegraded: boolean; readonly idleOnly?: boolean }): { readonly pick: ModelPick | null; readonly skips: Skips } {
  const excluded = provenFamilies(exclude), skips = emptySkips();
  for (const c of search.candidates) {
    if (c.enabled === false) continue;
    const { agent, model } = c, found = search.available.find((a) => a.agent === agent && a.model === model);
    const family = found?.family?.trim().toLowerCase() || inferModelFamily(model);
    if (excluded.some((ex) => !isProvenCrossFamily(ex, family))) continue;
    if (!found) {
      const detail = search.unavailableAgents?.[agentKey(agent)];
      if (detail) skips.unavailable.push({ agent, model, detail });
      continue;
    }
    const effort = search.overrideEffort ?? c.effort ?? search.defaultEffort;
    const unsupported = unsupportedEffort(search, found, effort);
    if (unsupported) {
      skips.unsupported.push(unsupported);
      continue;
    }
    const { state, detail } = classifyModelQuota(found.quota, getAgentQuotaThreshold(search.quotaConfig, agent)), degraded = state === "degraded" && !search.degradedIsHealthy;
    if (state === "exhausted" || (degraded && !pass.acceptDegraded)) {
      skips.quota.push({ agent, model, detail: detail ?? (degraded ? "below quota threshold" : "quota exhausted") });
      continue;
    }
    if (pass.idleOnly && search.busyAgents?.has(agentKey(agent))) continue;
    return { skips, pick: {
      agent, model, effort, family, crossFamily: excluded.length === 0 ? null : isProvenCrossFamily(excluded[0]!, family),
      ...(degraded ? belowThreshold(`${agent}/${model}`, detail) : {}),
      ...(found.catalogFallbackReason ? { catalogNote: formatCatalogFallbackNote(agent, model, found.catalogFallbackReason) } : {}),
    } };
  }
  return { pick: null, skips };
}

/** Prefers an idle agent, and takes a busy one when no other is left. */
function scanIdleFirst(search: ModelSearch, exclude: Families, acceptDegraded: boolean): ReturnType<typeof scan> {
  const idle = search.busyAgents?.size ? scan(search, exclude, { acceptDegraded, idleOnly: true }) : null;
  return idle?.pick ? idle : scan(search, exclude, { acceptDegraded });
}

function formatSkippedQuotaNote(skipped: readonly SkippedQuotaCandidate[]): string | undefined {
  const first = new Map<string, string>();
  for (const s of skipped) if (!first.has(`${s.agent}/${s.model}`)) first.set(`${s.agent}/${s.model}`, s.detail);
  return first.size ? `Skipped due to quota: ${[...first].map(([name, detail]) => `${name} (${detail})`).join(", ")}` : undefined;
}

function withNotes(pick: ModelPick, skips: Skips): ModelPick {
  const other = (s: { readonly agent: string; readonly model: string }) => !(s.agent === pick.agent && s.model === pick.model);
  const quotaNote = [formatSkippedQuotaNote(skips.quota.filter(other)), pick.quotaNote].filter(Boolean).join("; ");
  const catalogNote = [formatSkippedUnavailableNote(skips.unavailable.filter(other)), ...new Set(skips.unsupported), pick.catalogNote].filter(Boolean).join("; ");
  return { ...pick, ...(quotaNote ? { quotaNote } : {}), ...(catalogNote ? { catalogNote } : {}) };
}

export function pickModel(
  candidates: readonly RoleCandidate[], available: readonly AvailableModel[],
  excludeFamily: string | readonly string[] | null, defaultEffort: OrcaEffort = "high", overrideEffort?: OrcaEffort,
  quotaConfig?: ResolvedQuotaConfig, unavailableAgents?: Readonly<Record<string, string>>,
): ModelPick | null {
  const search = { candidates, available, defaultEffort, overrideEffort, quotaConfig, unavailableAgents };
  const healthy = scan(search, excludeFamily, { acceptDegraded: false }), pick = healthy.pick ?? scan(search, excludeFamily, { acceptDegraded: true }).pick;
  return pick && withNotes(pick, healthy.skips);
}

export type FamilyBranch = "unknown_author" | "any" | "cross" | "same_fallback";
export type FamilySelection =
  | { readonly ok: true; readonly pick: ModelPick; readonly branch: FamilyBranch }
  | { readonly ok: false; readonly branch: "unknown_author" | CrossFamilyMode; readonly notes: string };

/** Which families to leave out, from the best choice to the last resort. */
function exclusions(mode: CrossFamilyMode, author: string | null, avoid: string | null): readonly Families[] {
  if (author === null) return avoid && mode === "prefer_cross" ? [avoid, null] : [null];
  const cross: readonly Families[] = avoid ? [[author, avoid], author] : [author];
  switch (mode) {
    case "any": return [null];
    case "require_cross": return cross;
    case "prefer_cross": return [...cross, null];
    default: return assertNever(mode, "unknown CrossFamilyMode");
  }
}

/** Tries every family choice within quota first, then the same choices below the quota threshold. */
export function selectByFamily(search: ModelSearch, want: { readonly mode: CrossFamilyMode; readonly authorFamily: string | null; readonly avoidFamily?: string | null }): FamilySelection {
  const { mode, authorFamily: author } = want, skipped = emptySkips();
  for (const acceptDegraded of search.degradedIsHealthy ? [false] : [false, true]) {
    for (const exclude of exclusions(mode, author, want.avoidFamily ?? null)) {
      const { pick, skips } = scanIdleFirst(search, exclude, acceptDegraded);
      if (!acceptDegraded) {
        skipped.quota.push(...skips.quota);
        skipped.unavailable.push(...skips.unavailable);
        skipped.unsupported.push(...skips.unsupported);
      }
      if (!pick) continue;
      const branch = author === null ? "unknown_author" : mode === "any" ? "any" : exclude === null ? "same_fallback" : "cross";
      const crossFamily = author === null ? null : branch === "cross" || isProvenCrossFamily(author, pick.family);
      return { ok: true, branch, pick: withNotes({ ...pick, crossFamily }, skipped) };
    }
  }
  const notes = [formatSkippedUnavailableNote(skipped.unavailable), ...new Set(skipped.unsupported), formatSkippedQuotaNote(skipped.quota)];
  return { ok: false, branch: author === null ? "unknown_author" : mode, notes: notes.filter(Boolean).join("; ") };
}

export function selectOracleModel(policy: OwlGatePolicy, available: readonly AvailableModel[], options: OraclePickOptions = {}): FamilySelection {
  const { overrideEffort, unavailableAgents } = options;
  return selectByFamily({
    candidates: policy.roles.oracle, available, defaultEffort: "xhigh", overrideEffort, checkEffort: true,
    quotaConfig: resolveQuotaConfig(policy), unavailableAgents,
  }, { mode: policy.cross_family?.oracle ?? "prefer_cross", authorFamily: normalizeFamily(options.authorFamily), avoidFamily: normalizeFamily(options.avoidFamily) });
}

export function pickOracleModel(policy: OwlGatePolicy, available: readonly AvailableModel[], options: OraclePickOptions = {}): ModelPick | null {
  const res = selectOracleModel(policy, available, options);
  return res.ok ? res.pick : null;
}
