import type { RoleCandidate } from "../contracts/index.js";
import { inferModelFamily, isProvenCrossFamily } from "./model-family.js";

export const CATALOG_CLI_MISSING_RE = /\bcliMissing\b|\bcli\s+(?:is\s+(?:missing|not\s+(?:installed|found))|not\s+(?:installed|found))\b|\bexecutable\s+(?:is\s+(?:missing|not\s+(?:installed|found))|not\s+(?:installed|found))\b|\bnot\s+installed\b/i;
export const CATALOG_SIGNED_OUT_RE = /account is signed out|not signed in|\bnotSignedIn\b/i;
export const CATALOG_RENEWAL_DUE_RE = /\blogin\s+renewal\s+is\s+due\b|\bafter\s+its\s+sign-in\s+renews\b|\bstale[-_\s]?token\b/i;

export type CatalogProbeFailureKind = "cli_missing" | "not_signed_in" | "renewal_due" | "probe_failed";

export interface SkippedUnavailableCandidate {
  readonly agent: string;
  readonly model: string;
  readonly detail: string;
}

export function classifyCatalogProbeError(detail: string): CatalogProbeFailureKind {
  if (CATALOG_CLI_MISSING_RE.test(detail)) return "cli_missing";
  if (CATALOG_SIGNED_OUT_RE.test(detail)) return "not_signed_in";
  if (CATALOG_RENEWAL_DUE_RE.test(detail)) return "renewal_due";
  return "probe_failed";
}

export function canFallbackToCachedCatalog(detail: string): boolean {
  const kind = classifyCatalogProbeError(detail);
  return kind === "renewal_due" || kind === "probe_failed";
}

export function formatCatalogFailureShort(detail: string, agent?: string): string {
  let cleaned = detail.replace(/\s+/g, " ").trim();
  if (agent?.trim()) {
    const escaped = agent.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const dupRe = new RegExp(`^${escaped}\\s*[:：]\\s*`, "i");
    while (dupRe.test(cleaned)) cleaned = cleaned.replace(dupRe, "").trim();
  }
  cleaned = cleaned.replace(/^error\s*:\s*/i, "").trim();
  if (!cleaned) return "model discovery failed";
  return cleaned.length > 120 ? `${cleaned.slice(0, 117)}...` : cleaned;
}

export function formatSkippedUnavailableNote(skipped: readonly SkippedUnavailableCandidate[]): string | undefined {
  if (skipped.length === 0) return undefined;
  const deduped: SkippedUnavailableCandidate[] = [];
  const seen = new Set<string>();
  for (const s of skipped) {
    const key = `${s.agent}/${s.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(s);
  }
  return `Skipped unavailable model catalog: ${deduped.map((s) => `${s.agent}/${s.model} (${s.detail})`).join(", ")}`;
}

export function formatCatalogFallbackNote(agent: string, model: string, detail: string): string {
  return `Using cached model catalog for ${agent}/${model} (${detail})`;
}

export function formatPickNotes(pick: { readonly catalogNote?: string; readonly quotaNote?: string }): string | undefined {
  const combined = [pick.catalogNote, pick.quotaNote].filter(Boolean).join("; ");
  return combined || undefined;
}

export function formatUnavailableCandidatesNote(
  candidates: readonly RoleCandidate[],
  unavailableAgents: Readonly<Record<string, string>> | undefined,
  excludeFamily?: string | null,
): string | undefined {
  if (!unavailableAgents) return undefined;
  const ex = excludeFamily?.trim().toLowerCase();
  const normEx = ex && ex !== "unknown" ? ex : null;
  const skipped: SkippedUnavailableCandidate[] = [];
  for (const c of candidates) {
    if (c.enabled === false) continue;
    if (normEx && !isProvenCrossFamily(normEx, inferModelFamily(c.model))) continue;
    const err = unavailableAgents[c.agent.trim().toLowerCase()];
    if (err) skipped.push({ agent: c.agent, model: c.model, detail: err });
  }
  return formatSkippedUnavailableNote(skipped);
}
