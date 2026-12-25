import type { ReviewerFinding } from "../contracts/index.js";
import type { FindingRecord } from "../ports/store.js";
import { isPlainObject } from "./utils.js";

export function hydrateBlockerAcceptanceCriteria(raw: unknown, priorOpenBlockers: readonly { readonly id: string; readonly acceptanceCriteria?: string | null }[]): unknown {
  if (!isPlainObject(raw) || priorOpenBlockers.length === 0) return raw;
  const rawFindings = raw["findings"];
  if (!Array.isArray(rawFindings)) return raw;
  const priorById = new Map(priorOpenBlockers.map((b) => [b.id, b]));
  let changed = false;
  const nextFindings = rawFindings.map((item: unknown) => {
    if (!isPlainObject(item)) return item;
    if (item["severity"] !== "blocker" || (typeof item["acceptance_criteria"] === "string" && item["acceptance_criteria"].trim())) return item;
    const matched = (typeof item["prior_id"] === "string" ? priorById.get(item["prior_id"]) : undefined) ?? (typeof item["id"] === "string" ? priorById.get(item["id"]) : undefined);
    if (!matched?.acceptanceCriteria?.trim()) return item;
    changed = true;
    return { ...item, acceptance_criteria: matched.acceptanceCriteria };
  });
  return changed ? { ...raw, findings: nextFindings } : raw;
}

export function validateBlockerVerdictConsistency(
  errors: string[], verdict: string, fieldName: "verdict" | "result", blockLabel: string, passLabel: string,
  findings: readonly { readonly id: string; readonly severity: string; readonly acceptance_criteria?: string | null }[],
  opts: { readonly checkDuplicateIds?: boolean; readonly conclusionLabel?: string; readonly criteriaSuffix?: string } = {},
): void {
  const hasBlocker = findings.some((f) => f.severity === "blocker");
  if (verdict === blockLabel && !hasBlocker) errors.push(`${fieldName} is "${blockLabel}" but no finding has severity "blocker"; findings with only major/minor must return "${passLabel}"`);
  if (verdict === passLabel && hasBlocker) errors.push(`${fieldName} is "${passLabel}" but findings contain severity "blocker"; blocker findings must return "${blockLabel}"`);
  const seen = opts.checkDuplicateIds ? new Set<string>() : null;
  const label = opts.conclusionLabel ?? "plan conclusion";
  for (const f of findings) {
    if (seen) { if (seen.has(f.id)) errors.push(`duplicate finding id "${f.id}" in ${label}; every finding must have a unique "id"`); else seen.add(f.id); }
    if (f.severity === "blocker" && (typeof f.acceptance_criteria !== "string" || !f.acceptance_criteria.trim())) {
      errors.push(`finding "${f.id}" has severity "blocker" and must include non-empty "acceptance_criteria"${opts.criteriaSuffix ?? ""}`);
    }
  }
}

export function allocateFreshId(baseId: string, round: number, usedIds: Set<string>): string {
  const first = `${baseId}-r${round}`;
  let next = first;
  for (let seq = 2; usedIds.has(next); seq += 1) next = `${first}-${seq}`;
  usedIds.add(next);
  return next;
}

export function restoreUnresolvedBlockers<TFinding extends { readonly id: string; readonly severity: string }, TPrior extends { readonly id: string; readonly severity: string }>(
  findings: readonly TFinding[], priorBlockers: readonly TPrior[], resolvedIds: ReadonlySet<string>, overruledIds: ReadonlySet<string> | null,
  shouldRestore: boolean, buildFinding: (prior: TPrior) => TFinding,
): TFinding[] {
  const effective = [...findings];
  if (!shouldRestore || effective.some((f) => f.severity === "blocker")) return effective;
  const missing = priorBlockers.filter((b) => b.severity === "blocker" && !overruledIds?.has(b.id) && !resolvedIds.has(b.id));
  if (missing.length === 0) return effective;
  const missingIds = new Set(missing.map((b) => b.id));
  return [...effective.filter((f) => !missingIds.has(f.id)), ...missing.map(buildFinding)];
}

export function runConvergenceFreezeCore<
  TFinding extends { readonly id: string; readonly severity: string; readonly claim: string; readonly prior_id?: string | null },
  TPrior extends { readonly id: string; readonly severity: string; readonly claim: string },
  TReason extends string,
>(opts: {
  readonly round: number; readonly findings: readonly TFinding[]; readonly activePriorBlockerIds: ReadonlySet<string>;
  readonly priorNonBlockers: readonly TPrior[]; readonly reservedIds: ReadonlySet<string>;
  readonly classifyPromoted: (finding: TFinding, prior: TPrior) => TReason | null; readonly classifyNew: (finding: TFinding) => TReason | null;
  readonly applyDowngrade: (finding: TFinding, reason: TReason) => TFinding; readonly withId: (finding: TFinding, id: string) => TFinding;
}): { readonly nextFindings: TFinding[]; readonly downgraded: readonly { readonly id: string; readonly reason: TReason }[]; readonly rekeyedIds: readonly { readonly from: string; readonly to: string }[] } {
  const priorNbById = new Map(opts.priorNonBlockers.map((nb) => [nb.id, nb])), usedIds = new Set<string>([...opts.reservedIds, ...opts.findings.map((f) => f.id)]);
  const downgraded: { readonly id: string; readonly reason: TReason }[] = [], rekeyedIds: { readonly from: string; readonly to: string }[] = [], nextFindings: TFinding[] = [];
  const rekey = (f: TFinding): TFinding => { const id = allocateFreshId(f.id, opts.round, usedIds); rekeyedIds.push({ from: f.id, to: id }); return opts.withId(f, id); };
  for (let f of opts.findings) {
    if (opts.activePriorBlockerIds.has(f.id) || (Boolean(f.prior_id) && opts.activePriorBlockerIds.has(f.prior_id!))) { nextFindings.push(f); continue; }
    const byId = priorNbById.get(f.id);
    const matchedNb = (f.prior_id ? priorNbById.get(f.prior_id) : undefined) ?? (byId && f.claim.trim().toLowerCase() === byId.claim.trim().toLowerCase() ? byId : undefined);
    if (f.severity !== "blocker") { if (!matchedNb && opts.reservedIds.has(f.id) && f.prior_id !== f.id) f = rekey(f); nextFindings.push(f); continue; }
    let reason: TReason | null;
    if (matchedNb) { reason = opts.classifyPromoted(f, matchedNb); if (reason === null && opts.reservedIds.has(f.id)) f = rekey(f); }
    else { if (opts.reservedIds.has(f.id) && f.prior_id !== f.id) f = rekey(f); reason = opts.classifyNew(f); }
    if (reason) { downgraded.push({ id: f.id, reason }); nextFindings.push(opts.applyDowngrade(f, reason)); } else nextFindings.push(f);
  }
  return { nextFindings, downgraded, rekeyedIds };
}

type NewFinding = Pick<ReviewerFinding, "id" | "severity" | "file" | "line" | "claim" | "acceptance_criteria" | "rubric_id">;

/** The findings that one conclusion adds or changes. Oracle rulings stand: overruled stays closed and upheld stays open. */
export function mergeFindings(stored: readonly FindingRecord[], caseId: string, round: number, resolvedIds: readonly string[], found: readonly NewFinding[]): readonly FindingRecord[] {
  const byId = new Map(stored.map((f) => [f.findingId, f])), changed = new Map<string, FindingRecord>();
  const put = (f: FindingRecord) => { byId.set(f.findingId, f); changed.set(f.findingId, f); };
  for (const id of resolvedIds) {
    const prev = byId.get(id);
    if (prev && prev.status !== "overruled") put({ ...prev, lastRound: round, status: "resolved" });
  }
  for (const f of found) {
    const prev = byId.get(f.id), isUpheld = prev?.status === "upheld";
    if (prev?.status === "overruled") continue;
    put({
      caseId, findingId: f.id, firstRound: prev?.firstRound ?? round, lastRound: round, file: f.file, line: f.line, claim: f.claim,
      severity: isUpheld && prev.severity === "blocker" ? "blocker" : f.severity, status: isUpheld ? "upheld" : "open",
      acceptanceCriteria: f.acceptance_criteria ?? prev?.acceptanceCriteria ?? null, rubricId: f.rubric_id ?? prev?.rubricId ?? null,
      dispute: prev?.dispute ?? null, rulingReason: prev?.rulingReason ?? null,
    });
  }
  return [...changed.values()];
}
