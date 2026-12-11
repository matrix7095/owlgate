import type { OwlGatePolicy, PolicyRule, RoleCandidate, RuleCondition } from "../contracts/index.js";
import type { OrcaEffort } from "../ports/orca.js";
import { assertNever } from "./assert-never.js";
import { inferModelFamily, isProvenCrossFamily } from "./model-family.js";
import { classifyModelQuota, getAgentQuotaThreshold, resolveQuotaConfig, type ModelQuotaInfo, type ResolvedQuotaConfig } from "./quota.js";
import type { GlobMatcher, RiskTier } from "./risk.js";

export type PolicyEvent = "push" | "pr_create" | "pr_merge" | "manual";
export type CrossFamilyMode = "prefer_cross" | "require_cross" | "any";
export interface ResolvedCrossFamilyConfig { readonly reviewer: CrossFamilyMode; readonly oracle: CrossFamilyMode; }
export const DEFAULT_CROSS_FAMILY_CONFIG: ResolvedCrossFamilyConfig = { reviewer: "prefer_cross", oracle: "prefer_cross" };
export interface OraclePickOptions { readonly authorFamily?: string | null; readonly avoidFamily?: string | null; readonly overrideEffort?: OrcaEffort; }
export interface ChangedFileStat { readonly path: string; readonly added: number; readonly deleted: number; }
export interface AvailableModel { readonly agent: string; readonly model: string; readonly family?: string; readonly quota?: ModelQuotaInfo; }
export interface ReviewSessionState {
  readonly round: number; readonly reviewerAlive: boolean; readonly totalTokens: number | null;
  readonly agent?: string | null; readonly model?: string | null;
}
export interface PolicyInput {
  readonly event: PolicyEvent; readonly changedFiles: readonly ChangedFileStat[]; readonly risk: RiskTier;
  readonly authorAgent: string | null; readonly authorFamily: string | null;
  readonly available: readonly AvailableModel[]; readonly reviewState: ReviewSessionState | null;
}
export interface ModelPick {
  readonly agent: string; readonly model: string; readonly effort: OrcaEffort; readonly family: string; readonly crossFamily: boolean | null;
  readonly quotaFallback?: boolean; readonly quotaNote?: string;
}
export type PolicyDecision =
  | { readonly action: "skip"; readonly reason: string; readonly ruleIndex: number }
  | { readonly action: "human"; readonly reason: string; readonly ruleIndex: number }
  | { readonly action: "review"; readonly role: "reviewer"; readonly pick: ModelPick; readonly reuseSession: boolean; readonly reason: string; readonly ruleIndex: number }
  | { readonly action: "arbitrate"; readonly role: "oracle"; readonly pick: ModelPick; readonly reason: string }
  | { readonly action: "no_model"; readonly role: "oracle" | "reviewer"; readonly reason: string; readonly ruleIndex?: number };

export interface ResolvedReviewConfig {
  readonly arbitrate_after: number; readonly max_rounds: number; readonly rotate_after_rounds: number;
  readonly rotate_after_tokens: number; readonly timeout_minutes: number;
}
export const DEFAULT_REVIEW_CONFIG: ResolvedReviewConfig = {
  arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30,
};
export interface ResolvedOracleConfig { readonly plan_max_rounds: number; }
export const DEFAULT_ORACLE_CONFIG: ResolvedOracleConfig = { plan_max_rounds: 2 };

export const resolveOracleConfig = (policy: OwlGatePolicy): ResolvedOracleConfig => ({
  plan_max_rounds: policy.oracle?.plan_max_rounds ?? DEFAULT_ORACLE_CONFIG.plan_max_rounds,
});
export const resolveCrossFamilyConfig = (policy: OwlGatePolicy): ResolvedCrossFamilyConfig => ({
  reviewer: policy.cross_family?.reviewer ?? DEFAULT_CROSS_FAMILY_CONFIG.reviewer,
  oracle: policy.cross_family?.oracle ?? DEFAULT_CROSS_FAMILY_CONFIG.oracle,
});
export const resolveReviewConfig = (policy: OwlGatePolicy): ResolvedReviewConfig => {
  const r = policy.review;
  return {
    arbitrate_after: r?.arbitrate_after ?? DEFAULT_REVIEW_CONFIG.arbitrate_after,
    max_rounds: r?.max_rounds ?? DEFAULT_REVIEW_CONFIG.max_rounds,
    rotate_after_rounds: r?.rotate_after_rounds ?? DEFAULT_REVIEW_CONFIG.rotate_after_rounds,
    rotate_after_tokens: r?.rotate_after_tokens ?? DEFAULT_REVIEW_CONFIG.rotate_after_tokens,
    timeout_minutes: r?.timeout_minutes ?? DEFAULT_REVIEW_CONFIG.timeout_minutes,
  };
};

export function inferAuthorFamily(agent: string | null, model?: string | null): string | null {
  if (model?.trim()) { const fam = inferModelFamily(model); return fam === "unknown" ? null : fam; }
  const norm = agent?.trim().toLowerCase();
  return norm === "claude" ? "claude" : norm === "codex" ? "openai" : null;
}

const LINE_CMP: Readonly<Record<string, (a: number, b: number) => boolean>> = {
  ">": (a, b) => a > b, ">=": (a, b) => a >= b, "<": (a, b) => a < b, "<=": (a, b) => a <= b, "==": (a, b) => a === b,
};

export function evaluateLinesChanged(expr: string, totalLines: number): boolean {
  const m = /^(>=|<=|==|>|<)\s*(\d+)$/.exec(expr.trim());
  return Boolean(m && LINE_CMP[m[1]!]?.(totalLines, Number.parseInt(m[2]!, 10)));
}

const GENERATED_BASENAMES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "cargo.lock", "go.sum", "gemfile.lock", "poetry.lock", "composer.lock"]);
const GENERATED_SUFFIXES = [".bundle.mjs", ".bundle.cjs", ".bundle.js", ".generated.ts", ".generated.js", ".generated.mjs", ".min.js", ".min.css", ".js.map", ".mjs.map", ".css.map"] as const;
const normalizePath = (p: string): string => p.replace(/^\/+/, "").replace(/\\/g, "/");

export function isGeneratedArtifactPath(filePath: string): boolean {
  const norm = normalizePath(filePath).toLowerCase();
  const base = norm.slice(norm.lastIndexOf("/") + 1);
  return GENERATED_BASENAMES.has(base) || GENERATED_SUFFIXES.some((s) => base.endsWith(s));
}

export const totalLinesChanged = (files: readonly ChangedFileStat[]): number => files.reduce((sum, f) => sum + f.added + f.deleted, 0);

export function sourceLinesChanged(files: readonly ChangedFileStat[]): number {
  const nonGen = files.filter((f) => !isGeneratedArtifactPath(f.path));
  return totalLinesChanged(nonGen.length > 0 ? nonGen : files);
}

function matchesCondition(cond: RuleCondition, input: PolicyInput, totalLines: number, glob: GlobMatcher): boolean {
  if (cond.risk !== undefined && input.risk !== cond.risk) return false;
  if (cond.event !== undefined && input.event !== cond.event) return false;
  if (cond.lines_changed !== undefined && !evaluateLinesChanged(cond.lines_changed, totalLines)) return false;
  if (cond.paths !== undefined) {
    const matchesFile = (fp: string) => cond.paths!.some((pat) => glob.match(pat, normalizePath(fp)));
    return cond.only === true ? input.changedFiles.length > 0 && input.changedFiles.every((f) => matchesFile(f.path)) : input.changedFiles.some((f) => matchesFile(f.path));
  }
  return true;
}

function describeRule(rule: PolicyRule, ruleIndex: number): string {
  if ("default" in rule) return `Matched default rule #${ruleIndex}`;
  const parts = [
    rule.when.risk ? `risk=${rule.when.risk}` : "",
    rule.when.event ? `event=${rule.when.event}` : "",
    rule.when.paths ? `paths=${JSON.stringify(rule.when.paths)}${rule.when.only ? "(only)" : ""}` : "",
    rule.when.lines_changed ? `lines_changed ${rule.when.lines_changed}` : "",
  ].filter(Boolean);
  return `Matched rule #${ruleIndex} (${parts.join(", ")})`;
}

const normalizeFamily = (v: string | null | undefined): string | null => {
  const t = v?.trim().toLowerCase();
  return t && t !== "unknown" ? t : null;
};

interface SkippedQuotaCandidate {
  readonly agent: string;
  readonly model: string;
  readonly state: "degraded" | "exhausted";
  readonly detail: string;
}

interface QuotaPickScanResult {
  readonly pick: ModelPick | null;
  readonly skipped: readonly SkippedQuotaCandidate[];
}

function scanCandidatesWithQuota(
  candidates: readonly RoleCandidate[],
  available: readonly AvailableModel[],
  excludeFamily: string | readonly string[] | null,
  defaultEffort: OrcaEffort,
  overrideEffort: OrcaEffort | undefined,
  quotaConfig: ResolvedQuotaConfig | undefined,
  opts: { readonly acceptDegraded: boolean; readonly treatDegradedAsHealthy?: boolean },
): QuotaPickScanResult {
  const excluded = (Array.isArray(excludeFamily) ? excludeFamily : excludeFamily !== null ? [excludeFamily] : [])
    .map(normalizeFamily).filter((f): f is string => f !== null);
  const skipped: SkippedQuotaCandidate[] = [];
  for (const c of candidates) {
    if (c.enabled === false) continue;
    const found = available.find((a) => a.agent === c.agent && a.model === c.model);
    if (!found) continue;
    const family = found.family?.trim() ? found.family.trim().toLowerCase() : inferModelFamily(c.model);
    if (excluded.some((ex) => !isProvenCrossFamily(ex, family))) continue;
    const cls = classifyModelQuota(found.quota, getAgentQuotaThreshold(quotaConfig, c.agent));
    if (cls.state === "exhausted") {
      skipped.push({ agent: c.agent, model: c.model, state: "exhausted", detail: cls.detail ?? "quota exhausted" });
      continue;
    }
    if (cls.state === "degraded" && !opts.acceptDegraded && !opts.treatDegradedAsHealthy) {
      skipped.push({ agent: c.agent, model: c.model, state: "degraded", detail: cls.detail ?? "below quota threshold" });
      continue;
    }
    const isDegradedFallback = cls.state === "degraded" && !opts.treatDegradedAsHealthy;
    return {
      pick: {
        agent: c.agent, model: c.model, effort: overrideEffort ?? c.effort ?? defaultEffort, family,
        crossFamily: excluded.length === 0 ? null : isProvenCrossFamily(excluded[0]!, family),
        ...(isDegradedFallback ? { quotaFallback: true } : {}),
        ...(isDegradedFallback && cls.detail ? { quotaNote: `All candidates below quota threshold; falling back to ${c.agent}/${c.model} (${cls.detail})` } : {}),
      },
      skipped,
    };
  }
  return { pick: null, skipped };
}

function formatSkippedQuotaNote(skipped: readonly SkippedQuotaCandidate[]): string | undefined {
  if (skipped.length === 0) return undefined;
  const deduped: SkippedQuotaCandidate[] = [];
  const seen = new Set<string>();
  for (const s of skipped) {
    const key = `${s.agent}/${s.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(s);
  }
  return `Skipped due to quota: ${deduped.map((s) => `${s.agent}/${s.model} (${s.detail})`).join(", ")}`;
}

function attachQuotaNote(pick: ModelPick, skipped: readonly SkippedQuotaCandidate[]): ModelPick {
  const skippedNote = formatSkippedQuotaNote(skipped.filter((s) => !(s.agent === pick.agent && s.model === pick.model)));
  const combined = [skippedNote, pick.quotaNote].filter(Boolean).join("; ");
  return combined ? { ...pick, quotaNote: combined } : pick;
}

export function pickModel(
  candidates: readonly RoleCandidate[], available: readonly AvailableModel[],
  excludeFamily: string | readonly string[] | null, defaultEffort: OrcaEffort = "high", overrideEffort?: OrcaEffort,
  quotaConfig?: ResolvedQuotaConfig,
): ModelPick | null {
  const healthy = scanCandidatesWithQuota(candidates, available, excludeFamily, defaultEffort, overrideEffort, quotaConfig, { acceptDegraded: false });
  if (healthy.pick) return attachQuotaNote(healthy.pick, healthy.skipped);
  const degraded = scanCandidatesWithQuota(candidates, available, excludeFamily, defaultEffort, overrideEffort, quotaConfig, { acceptDegraded: true });
  return degraded.pick ? attachQuotaNote(degraded.pick, healthy.skipped) : null;
}

export function pickOracleModel(policy: OwlGatePolicy, available: readonly AvailableModel[], options?: OraclePickOptions): ModelPick | null {
  const cands = policy.roles.oracle, author = normalizeFamily(options?.authorFamily), avoid = normalizeFamily(options?.avoidFamily);
  const mode = resolveCrossFamilyConfig(policy).oracle, quotaCfg = resolveQuotaConfig(policy);
  const skippedAll: SkippedQuotaCandidate[] = [];
  const pickHealthy = (ex: string | readonly string[] | null): ModelPick | null => {
    const res = scanCandidatesWithQuota(cands, available, ex, "xhigh", options?.overrideEffort, quotaCfg, { acceptDegraded: false });
    skippedAll.push(...res.skipped);
    return res.pick;
  };
  const pickDegraded = (ex: string | readonly string[] | null): ModelPick | null =>
    scanCandidatesWithQuota(cands, available, ex, "xhigh", options?.overrideEffort, quotaCfg, { acceptDegraded: true }).pick;
  const finish = (p: ModelPick | null, crossFamily: boolean | null): ModelPick | null =>
    p ? attachQuotaNote({ ...p, crossFamily }, skippedAll) : null;

  if (author === null) {
    const healthy = (avoid && mode === "prefer_cross" ? pickHealthy(avoid) : null) ?? pickHealthy(null);
    if (healthy) return finish(healthy, null);
    const degraded = (avoid && mode === "prefer_cross" ? pickDegraded(avoid) : null) ?? pickDegraded(null);
    return finish(degraded, null);
  }
  switch (mode) {
    case "any": {
      const healthy = pickHealthy(null);
      if (healthy) return finish(healthy, isProvenCrossFamily(author, healthy.family));
      const degraded = pickDegraded(null);
      return finish(degraded, degraded ? isProvenCrossFamily(author, degraded.family) : null);
    }
    case "require_cross": {
      const healthy = (avoid ? pickHealthy([author, avoid]) : null) ?? pickHealthy(author);
      if (healthy) return finish(healthy, true);
      const degraded = (avoid ? pickDegraded([author, avoid]) : null) ?? pickDegraded(author);
      return finish(degraded, true);
    }
    case "prefer_cross": {
      const healthyCross = (avoid ? pickHealthy([author, avoid]) : null) ?? pickHealthy(author);
      if (healthyCross) return finish(healthyCross, true);
      const healthySame = pickHealthy(null);
      if (healthySame) return finish(healthySame, isProvenCrossFamily(author, healthySame.family));
      const degradedCross = (avoid ? pickDegraded([author, avoid]) : null) ?? pickDegraded(author);
      if (degradedCross) return finish(degradedCross, true);
      const degradedSame = pickDegraded(null);
      return finish(degradedSame, degradedSame ? isProvenCrossFamily(author, degradedSame.family) : false);
    }
  }
}

export function shouldReuseSession(
  policy: OwlGatePolicy, reviewState: ReviewSessionState | null, selected?: { readonly agent: string; readonly model: string },
): boolean {
  if (!reviewState?.reviewerAlive || reviewState.round <= 0) return false;
  if (selected && ((reviewState.agent && reviewState.agent !== selected.agent) || (reviewState.model && reviewState.model !== selected.model))) return false;
  const cfg = resolveReviewConfig(policy);
  return reviewState.round < cfg.rotate_after_rounds && (reviewState.totalTokens === null || reviewState.totalTokens < cfg.rotate_after_tokens);
}

export function decide(policy: OwlGatePolicy, input: PolicyInput, glob: GlobMatcher): PolicyDecision {
  if (input.risk === "L2") {
    const l2Idx = policy.rules.findIndex((r) =>
      "when" in r && r.when.risk === "L2" && r.when.paths === undefined && r.when.lines_changed === undefined
      && (r.when.event === undefined || r.when.event === input.event) && r.then.action === "human");
    return {
      action: "human", ruleIndex: l2Idx,
      reason: l2Idx >= 0 ? describeRule(policy.rules[l2Idx]!, l2Idx) : "Deterministic L2 risk; kernel mandates human escalation regardless of rule order",
    };
  }
  const rawLines = totalLinesChanged(input.changedFiles), nonGenLines = sourceLinesChanged(input.changedFiles);
  const matchFirst = (lines: number) => {
    const idx = policy.rules.findIndex((r) => "default" in r || matchesCondition(r.when, input, lines, glob));
    return idx >= 0 ? { rule: policy.rules[idx]!, index: idx } : null;
  };
  let eff = matchFirst(rawLines);
  if ((eff?.rule.then.action ?? "review") === "review" && nonGenLines !== rawLines) {
    const srcMatch = matchFirst(nonGenLines);
    if (srcMatch === null || srcMatch.rule.then.action === "review") eff = srcMatch;
  }
  const matchedRule = eff?.rule ?? null, ruleIndex = eff?.index ?? -1, thenAction = matchedRule?.then ?? { action: "review" as const };
  const baseReason = matchedRule ? describeRule(matchedRule, ruleIndex) : "No explicit rule matched; defaulting to review";
  switch (thenAction.action) {
    case "skip": return { action: "skip", reason: baseReason, ruleIndex };
    case "human": return { action: "human", reason: baseReason, ruleIndex };
    case "review": {
      const reviewerMode = resolveCrossFamilyConfig(policy).reviewer, quotaCfg = resolveQuotaConfig(policy);
      const cands = thenAction.model !== undefined ? policy.roles.reviewer.filter((c) => c.model === thenAction.model) : policy.roles.reviewer;
      const noModel = (detail: string): PolicyDecision => ({ action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}; ${detail}` });
      if (thenAction.model !== undefined && cands.length > 0 && cands.every((c) => c.enabled === false)) {
        return noModel(`Rule-specified model ${thenAction.model} is disabled (enabled: false)`);
      }
      const authorFamily = normalizeFamily(input.authorFamily);

      const selectReviewer = (treatDegradedAsHealthy: boolean):
        | { readonly ok: true; readonly pick: ModelPick; readonly crossFamily: boolean | null; readonly detail: string }
        | { readonly ok: false; readonly detail: string } => {
        const skippedAll: SkippedQuotaCandidate[] = [];
        const pickHealthy = (ex: string | null): ModelPick | null => {
          const res = scanCandidatesWithQuota(cands, input.available, ex, "high", thenAction.effort, quotaCfg, { acceptDegraded: false, treatDegradedAsHealthy });
          skippedAll.push(...res.skipped);
          return res.pick;
        };
        const pickDegraded = (ex: string | null): ModelPick | null =>
          treatDegradedAsHealthy
            ? null
            : scanCandidatesWithQuota(cands, input.available, ex, "high", thenAction.effort, quotaCfg, { acceptDegraded: true, treatDegradedAsHealthy }).pick;
        const skippedExhaustedSuffix = () => {
          const note = formatSkippedQuotaNote(skippedAll);
          return note ? ` (${note})` : "";
        };
        const wrapOk = (p: ModelPick, crossFamily: boolean | null, detail: string) => {
          const annotated = attachQuotaNote(p, skippedAll);
          const fullDetail = annotated.quotaNote ? `${detail}; ${annotated.quotaNote}` : detail;
          return { ok: true as const, pick: annotated, crossFamily, detail: fullDetail };
        };

        if (authorFamily === null) {
          const p = pickHealthy(null) ?? pickDegraded(null);
          return p ? wrapOk(p, null, `Author family unknown; picked ${p.agent}/${p.model} by candidate order`)
            : { ok: false, detail: `Author family unknown and no available Reviewer model in candidate list${skippedExhaustedSuffix()}` };
        }
        switch (reviewerMode) {
          case "any": {
            const p = pickHealthy(null) ?? pickDegraded(null);
            return p ? wrapOk(p, isProvenCrossFamily(authorFamily, p.family), `cross_family.reviewer=any; picked ${p.agent}/${p.model}`)
              : { ok: false, detail: `No available Reviewer model in candidate list${skippedExhaustedSuffix()}` };
          }
          case "require_cross": {
            const p = pickHealthy(authorFamily) ?? pickDegraded(authorFamily);
            return p ? wrapOk(p, true, `Picked cross-family ${p.agent}/${p.model}`)
              : { ok: false, detail: `cross_family.reviewer=require_cross; no available cross-family model (author family: ${authorFamily})${skippedExhaustedSuffix()}` };
          }
          case "prefer_cross": {
            const healthyCross = pickHealthy(authorFamily);
            if (healthyCross) return wrapOk(healthyCross, true, `Picked cross-family ${healthyCross.agent}/${healthyCross.model}`);
            const healthySame = pickHealthy(null);
            if (healthySame) return wrapOk(healthySame, isProvenCrossFamily(authorFamily, healthySame.family), `No cross-family model available; fell back to same-family ${healthySame.model}`);
            const degradedCross = pickDegraded(authorFamily);
            if (degradedCross) return wrapOk(degradedCross, true, `Picked cross-family ${degradedCross.agent}/${degradedCross.model}`);
            const degradedSame = pickDegraded(null);
            if (degradedSame) return wrapOk(degradedSame, isProvenCrossFamily(authorFamily, degradedSame.family), `No cross-family model available; fell back to same-family ${degradedSame.model}`);
            return { ok: false, detail: `No available Reviewer model in candidate list${skippedExhaustedSuffix()}` };
          }
        }
      };

      const buildReviewDecision = (
        selected: { readonly pick: ModelPick; readonly crossFamily: boolean | null; readonly detail: string },
        reuseSession: boolean,
        extraNote?: string,
      ): PolicyDecision => ({
        action: "review", role: "reviewer", pick: { ...selected.pick, crossFamily: selected.crossFamily },
        reuseSession, ruleIndex,
        reason: `${baseReason}; ${selected.detail}${extraNote ? `; ${extraNote}` : ""}${thenAction.effort !== undefined ? ` (rule #${ruleIndex} overrides effort to ${selected.pick.effort})` : ` (using candidate effort ${selected.pick.effort})`}`,
      });

      const fresh = selectReviewer(false);
      const prevAgent = input.reviewState?.agent?.trim() || null;
      const prevModel = input.reviewState?.model?.trim() || null;
      const freshMatchesPrev = Boolean(fresh.ok && prevAgent && prevModel && fresh.pick.agent === prevAgent && fresh.pick.model === prevModel);
      if (input.reviewState?.reviewerAlive && prevAgent && prevModel && !freshMatchesPrev) {
        const nonDegraded = selectReviewer(true);
        if (
          nonDegraded.ok
          && nonDegraded.pick.agent === prevAgent
          && nonDegraded.pick.model === prevModel
          && shouldReuseSession(policy, input.reviewState, nonDegraded.pick)
        ) {
          return buildReviewDecision(nonDegraded, true, "Reusing live session (low quota, not exhausted)");
        }
      }

      if (!fresh.ok) return noModel(fresh.detail);
      return buildReviewDecision(fresh, shouldReuseSession(policy, input.reviewState, fresh.pick));
    }
    default: return assertNever(thenAction.action, "unknown policy rule action");
  }
}
