import { needsPlan } from "./plan-evidence.js";
import type { OwlGatePolicy, PolicyRule, RoleCandidate, RuleCondition } from "../contracts/index.js";
import type { OrcaEffort } from "../ports/orca.js";
import { assertNever } from "./assert-never.js";
import {
  formatCatalogFallbackNote, formatPickNotes, formatSkippedUnavailableNote, type SkippedUnavailableCandidate,
} from "./model-catalog.js";
import { inferModelFamily, isProvenCrossFamily } from "./model-family.js";
import { classifyModelQuota, getAgentQuotaThreshold, resolveQuotaConfig, type ModelQuotaInfo, type ResolvedQuotaConfig } from "./quota.js";
import { isWithinSessionRotationBounds } from "./review-loop.js";
import { formatRiskMatchesCompact, formatRiskMatchesInline, type GlobMatcher, type RiskAssessment, type RiskRuleMatch, type RiskTier } from "./risk.js";
import { normalizeRepoPath } from "./utils.js";

export type PolicyEvent = "push" | "pr_create" | "pr_merge" | "manual";
export type CrossFamilyMode = "prefer_cross" | "require_cross" | "any";
export interface ResolvedCrossFamilyConfig { readonly reviewer: CrossFamilyMode; readonly oracle: CrossFamilyMode; }
export const DEFAULT_CROSS_FAMILY_CONFIG: ResolvedCrossFamilyConfig = { reviewer: "prefer_cross", oracle: "prefer_cross" };
export interface OraclePickOptions { readonly authorFamily?: string | null; readonly avoidFamily?: string | null; readonly overrideEffort?: OrcaEffort; readonly unavailableAgents?: Readonly<Record<string, string>>; }
export interface ChangedFileStat { readonly path: string; readonly added: number; readonly deleted: number; }
export interface AvailableModel { readonly agent: string; readonly model: string; readonly family?: string; readonly quota?: ModelQuotaInfo; readonly catalogFallbackReason?: string; }
export interface ReviewSessionState {
  readonly round: number; readonly reviewerAlive: boolean; readonly totalTokens: number | null;
  readonly agent?: string | null; readonly model?: string | null;
}
export interface PolicyInput {
  readonly event: PolicyEvent; readonly changedFiles: readonly ChangedFileStat[]; readonly risk: RiskTier;
  readonly planRequired?: boolean;
  readonly riskAssessment?: RiskAssessment;
  readonly authorAgent: string | null; readonly authorFamily: string | null;
  readonly available: readonly AvailableModel[]; readonly reviewState: ReviewSessionState | null;
  readonly busyAgents?: ReadonlySet<string>;
  readonly extraGeneratedPaths?: readonly string[];
  readonly unavailableAgents?: Readonly<Record<string, string>>;
}
export interface ModelPick {
  readonly agent: string; readonly model: string; readonly effort: OrcaEffort; readonly family: string; readonly crossFamily: boolean | null;
  readonly quotaFallback?: boolean; readonly quotaNote?: string; readonly catalogNote?: string;
}
export type PolicyDecision =
  | { readonly action: "skip"; readonly reason: string; readonly ruleIndex: number }
  | { readonly action: "human"; readonly reason: string; readonly ruleIndex: number; readonly riskMatches?: readonly RiskRuleMatch[] }
  | { readonly action: "review"; readonly role: "reviewer"; readonly pick: ModelPick; readonly reuseSession: boolean; readonly reason: string; readonly ruleIndex: number; readonly riskWarnings?: readonly RiskRuleMatch[] }
  | { readonly action: "arbitrate"; readonly role: "oracle"; readonly pick: ModelPick; readonly reason: string }
  | { readonly action: "no_model"; readonly role: "oracle" | "reviewer"; readonly reason: string; readonly ruleIndex?: number; readonly riskWarnings?: readonly RiskRuleMatch[] };

export interface ResolvedReviewConfig {
  readonly arbitrate_after: number; readonly max_rounds: number; readonly rotate_after_rounds: number;
  readonly rotate_after_tokens: number; readonly timeout_minutes: number;
  readonly max_concurrent_per_agent: number; readonly generated_paths: readonly string[];
}
export const DEFAULT_REVIEW_CONFIG: ResolvedReviewConfig = {
  arbitrate_after: 3, max_rounds: 6, rotate_after_rounds: 3, rotate_after_tokens: 400_000, timeout_minutes: 30,
  max_concurrent_per_agent: 2, generated_paths: [],
};
export interface ResolvedOracleConfig { readonly plan_max_rounds: number; readonly confirm_plans: boolean; }
export const DEFAULT_ORACLE_CONFIG: ResolvedOracleConfig = { plan_max_rounds: 2, confirm_plans: false };

export const resolveOracleConfig = (policy: OwlGatePolicy): ResolvedOracleConfig => ({
  plan_max_rounds: policy.oracle?.plan_max_rounds ?? DEFAULT_ORACLE_CONFIG.plan_max_rounds,
  confirm_plans: policy.oracle?.confirm_plans ?? DEFAULT_ORACLE_CONFIG.confirm_plans,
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
    max_concurrent_per_agent: r?.max_concurrent_per_agent ?? DEFAULT_REVIEW_CONFIG.max_concurrent_per_agent,
    generated_paths: r?.generated_paths ? [...r.generated_paths] : [],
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
const GENERATED_SUFFIXES = [
  ".bundle.mjs", ".bundle.cjs", ".bundle.js", ".generated.d.ts", ".generated.d.mts", ".generated.ts", ".generated.mts",
  ".generated.js", ".generated.mjs", ".generated.cjs", ".min.js", ".min.css", ".js.map", ".mjs.map", ".css.map",
  ".pb.go", "_pb2.py", "_pb2.pyi", ".pb.ts", ".g.dart", ".freezed.dart",
] as const;

export function isGeneratedArtifactPath(filePath: string, extraPatterns?: readonly string[], glob?: GlobMatcher): boolean {
  const norm = normalizeRepoPath(filePath);
  const lower = norm.toLowerCase();
  const base = lower.slice(lower.lastIndexOf("/") + 1);
  if (GENERATED_BASENAMES.has(base) || GENERATED_SUFFIXES.some((s) => base.endsWith(s))) return true;
  if (extraPatterns?.length && glob) return extraPatterns.some((pat) => glob.match(pat, norm));
  return false;
}

export const totalLinesChanged = (files: readonly ChangedFileStat[]): number => files.reduce((sum, f) => sum + f.added + f.deleted, 0);

export function sourceLinesChanged(files: readonly ChangedFileStat[], extraGeneratedPaths?: readonly string[], glob?: GlobMatcher): number {
  const nonGen = files.filter((f) => !isGeneratedArtifactPath(f.path, extraGeneratedPaths, glob));
  return totalLinesChanged(nonGen.length > 0 ? nonGen : files);
}

export function matchesPathOnlySkipRule(
  policy: OwlGatePolicy,
  input: Pick<PolicyInput, "event" | "changedFiles" | "risk"> & { readonly hasBinary?: boolean },
  glob: GlobMatcher,
): { readonly matched: true; readonly reason: string; readonly ruleIndex: number } | { readonly matched: false } {
  if (input.risk === "L2" || input.changedFiles.length === 0) return { matched: false };
  const probe: PolicyInput = { ...input, authorAgent: null, authorFamily: null, available: [], reviewState: null };
  const lines = totalLinesChanged(input.changedFiles);
  for (let i = 0; i < policy.rules.length; i += 1) {
    const rule = policy.rules[i]!;
    if ("default" in rule) return { matched: false };
    if (input.hasBinary && rule.when.lines_changed !== undefined) return { matched: false };
    if (!matchesCondition(rule.when, probe, lines, glob)) continue;
    if (rule.then.action === "skip" && rule.when.paths !== undefined && rule.when.only === true && rule.when.lines_changed === undefined) {
      return { matched: true, reason: describeRule(rule, i), ruleIndex: i };
    }
    return { matched: false };
  }
  return { matched: false };
}

function matchesCondition(cond: RuleCondition, input: PolicyInput, totalLines: number, glob: GlobMatcher): boolean {
  if (cond.risk !== undefined && input.risk !== cond.risk) return false;
  if (cond.event !== undefined && input.event !== cond.event) return false;
  if (cond.lines_changed !== undefined && !evaluateLinesChanged(cond.lines_changed, totalLines)) return false;
  if (cond.paths !== undefined) {
    const matchesFile = (fp: string) => cond.paths!.some((pat) => glob.match(pat, normalizeRepoPath(fp)));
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

interface SkippedQuotaCandidate { readonly agent: string; readonly model: string; readonly state: "degraded" | "exhausted"; readonly detail: string; }
interface QuotaPickScanResult { readonly pick: ModelPick | null; readonly skipped: readonly SkippedQuotaCandidate[]; readonly skippedUnavailable: readonly SkippedUnavailableCandidate[]; }

function scanCandidatesWithQuota(
  candidates: readonly RoleCandidate[], available: readonly AvailableModel[], excludeFamily: string | readonly string[] | null,
  defaultEffort: OrcaEffort, overrideEffort: OrcaEffort | undefined, quotaConfig: ResolvedQuotaConfig | undefined,
  opts: { readonly acceptDegraded: boolean; readonly treatDegradedAsHealthy?: boolean; readonly busyAgents?: ReadonlySet<string>; readonly acceptBusy?: boolean; readonly unavailableAgents?: Readonly<Record<string, string>> },
): QuotaPickScanResult {
  const excluded = (Array.isArray(excludeFamily) ? excludeFamily : excludeFamily !== null ? [excludeFamily] : [])
    .map(normalizeFamily).filter((f): f is string => f !== null);
  const skipped: SkippedQuotaCandidate[] = [], skippedUnavailable: SkippedUnavailableCandidate[] = [];
  for (const c of candidates) {
    if (c.enabled === false) continue;
    const found = available.find((a) => a.agent === c.agent && a.model === c.model);
    const family = found?.family?.trim() ? found.family.trim().toLowerCase() : inferModelFamily(c.model);
    if (excluded.some((ex) => !isProvenCrossFamily(ex, family))) continue;
    if (!found) {
      const err = opts.unavailableAgents?.[c.agent.trim().toLowerCase()];
      if (err) skippedUnavailable.push({ agent: c.agent, model: c.model, detail: err });
      continue;
    }
    const cls = classifyModelQuota(found.quota, getAgentQuotaThreshold(quotaConfig, c.agent));
    if (cls.state === "exhausted") { skipped.push({ agent: c.agent, model: c.model, state: "exhausted", detail: cls.detail ?? "quota exhausted" }); continue; }
    if (cls.state === "degraded" && !opts.acceptDegraded && !opts.treatDegradedAsHealthy) {
      skipped.push({ agent: c.agent, model: c.model, state: "degraded", detail: cls.detail ?? "below quota threshold" }); continue;
    }
    if (opts.acceptBusy === false && opts.busyAgents?.has(c.agent.trim().toLowerCase())) continue;
    const isDegradedFallback = cls.state === "degraded" && !opts.treatDegradedAsHealthy;
    return {
      pick: {
        agent: c.agent, model: c.model, effort: overrideEffort ?? c.effort ?? defaultEffort, family,
        crossFamily: excluded.length === 0 ? null : isProvenCrossFamily(excluded[0]!, family),
        ...(isDegradedFallback ? { quotaFallback: true } : {}),
        ...(isDegradedFallback && cls.detail ? { quotaNote: `All candidates below quota threshold; falling back to ${c.agent}/${c.model} (${cls.detail})` } : {}),
        ...(found.catalogFallbackReason ? { catalogNote: formatCatalogFallbackNote(c.agent, c.model, found.catalogFallbackReason) } : {}),
      },
      skipped, skippedUnavailable,
    };
  }
  return { pick: null, skipped, skippedUnavailable };
}

function formatSkippedQuotaNote(skipped: readonly SkippedQuotaCandidate[]): string | undefined {
  if (skipped.length === 0) return undefined;
  const deduped: SkippedQuotaCandidate[] = [], seen = new Set<string>();
  for (const s of skipped) { const k = `${s.agent}/${s.model}`; if (!seen.has(k)) { seen.add(k); deduped.push(s); } }
  return `Skipped due to quota: ${deduped.map((s) => `${s.agent}/${s.model} (${s.detail})`).join(", ")}`;
}

function attachSelectionNotes(pick: ModelPick, skipped: readonly SkippedQuotaCandidate[], skippedUnavailable: readonly SkippedUnavailableCandidate[]): ModelPick {
  const skippedNote = formatSkippedQuotaNote(skipped.filter((s) => !(s.agent === pick.agent && s.model === pick.model)));
  const quotaNote = [skippedNote, pick.quotaNote].filter(Boolean).join("; ");
  const unavailNote = formatSkippedUnavailableNote(skippedUnavailable.filter((s) => !(s.agent === pick.agent && s.model === pick.model)));
  const catalogNote = [unavailNote, pick.catalogNote].filter(Boolean).join("; ");
  return { ...pick, ...(quotaNote ? { quotaNote } : {}), ...(catalogNote ? { catalogNote } : {}) };
}

export function pickModel(
  candidates: readonly RoleCandidate[], available: readonly AvailableModel[],
  excludeFamily: string | readonly string[] | null, defaultEffort: OrcaEffort = "high", overrideEffort?: OrcaEffort,
  quotaConfig?: ResolvedQuotaConfig, unavailableAgents?: Readonly<Record<string, string>>,
): ModelPick | null {
  const unavail = unavailableAgents ? { unavailableAgents } : {};
  const healthy = scanCandidatesWithQuota(candidates, available, excludeFamily, defaultEffort, overrideEffort, quotaConfig, { acceptDegraded: false, ...unavail });
  if (healthy.pick) return attachSelectionNotes(healthy.pick, healthy.skipped, healthy.skippedUnavailable);
  const degraded = scanCandidatesWithQuota(candidates, available, excludeFamily, defaultEffort, overrideEffort, quotaConfig, { acceptDegraded: true, ...unavail });
  return degraded.pick ? attachSelectionNotes(degraded.pick, healthy.skipped, healthy.skippedUnavailable) : null;
}

type CrossFamilySelectionOutcome =
  | { readonly ok: true; readonly pick: ModelPick; readonly crossFamily: boolean | null; readonly branch: "unknown_author" | "any" | "cross" | "same_fallback" }
  | { readonly ok: false; readonly branch: "unknown_author" | "any" | "require_cross" | "prefer_cross"; readonly skipped: readonly SkippedQuotaCandidate[]; readonly skippedUnavailable: readonly SkippedUnavailableCandidate[] };

function selectCrossFamilyCandidate(inp: {
  readonly candidates: readonly RoleCandidate[]; readonly available: readonly AvailableModel[]; readonly mode: CrossFamilyMode;
  readonly authorFamily: string | null; readonly avoidFamily?: string | null; readonly defaultEffort: OrcaEffort;
  readonly overrideEffort?: OrcaEffort; readonly quotaConfig?: ResolvedQuotaConfig; readonly treatDegradedAsHealthy?: boolean;
  readonly busyAgents?: ReadonlySet<string>; readonly unavailableAgents?: Readonly<Record<string, string>>;
}): CrossFamilySelectionOutcome {
  const { candidates, available, mode, authorFamily, defaultEffort, overrideEffort, quotaConfig, treatDegradedAsHealthy = false, busyAgents, unavailableAgents } = inp;
  const avoid = inp.avoidFamily ?? null, skippedAll: SkippedQuotaCandidate[] = [], skippedUnavailableAll: SkippedUnavailableCandidate[] = [];
  const hasBusy = Boolean(busyAgents && busyAgents.size > 0), unavail = unavailableAgents ? { unavailableAgents } : {};
  const pickHealthy = (ex: string | readonly string[] | null): ModelPick | null => {
    if (hasBusy) {
      const idleRes = scanCandidatesWithQuota(candidates, available, ex, defaultEffort, overrideEffort, quotaConfig, { acceptDegraded: false, treatDegradedAsHealthy, ...(busyAgents ? { busyAgents } : {}), acceptBusy: false, ...unavail });
      if (idleRes.pick) { skippedAll.push(...idleRes.skipped); skippedUnavailableAll.push(...idleRes.skippedUnavailable); return idleRes.pick; }
    }
    const res = scanCandidatesWithQuota(candidates, available, ex, defaultEffort, overrideEffort, quotaConfig, { acceptDegraded: false, treatDegradedAsHealthy, ...unavail });
    skippedAll.push(...res.skipped); skippedUnavailableAll.push(...res.skippedUnavailable);
    return res.pick;
  };
  const pickDegraded = (ex: string | readonly string[] | null): ModelPick | null => {
    if (treatDegradedAsHealthy) return null;
    if (hasBusy) {
      const idle = scanCandidatesWithQuota(candidates, available, ex, defaultEffort, overrideEffort, quotaConfig, { acceptDegraded: true, treatDegradedAsHealthy, ...(busyAgents ? { busyAgents } : {}), acceptBusy: false, ...unavail }).pick;
      if (idle) return idle;
    }
    return scanCandidatesWithQuota(candidates, available, ex, defaultEffort, overrideEffort, quotaConfig, { acceptDegraded: true, treatDegradedAsHealthy, ...unavail }).pick;
  };
  const ok = (p: ModelPick, crossFamily: boolean | null, branch: "unknown_author" | "any" | "cross" | "same_fallback"): CrossFamilySelectionOutcome =>
    ({ ok: true, pick: attachSelectionNotes({ ...p, crossFamily }, skippedAll, skippedUnavailableAll), crossFamily, branch });
  const fail = (branch: "unknown_author" | "any" | "require_cross" | "prefer_cross"): CrossFamilySelectionOutcome =>
    ({ ok: false, branch, skipped: skippedAll, skippedUnavailable: skippedUnavailableAll });

  if (authorFamily === null) {
    const p = ((avoid && mode === "prefer_cross" ? pickHealthy(avoid) : null) ?? pickHealthy(null))
      ?? ((avoid && mode === "prefer_cross" ? pickDegraded(avoid) : null) ?? pickDegraded(null));
    return p ? ok(p, null, "unknown_author") : fail("unknown_author");
  }
  const pickCross = (fn: (ex: string | readonly string[] | null) => ModelPick | null): ModelPick | null => (avoid ? fn([authorFamily, avoid]) : null) ?? fn(authorFamily);
  switch (mode) {
    case "any": { const p = pickHealthy(null) ?? pickDegraded(null); return p ? ok(p, isProvenCrossFamily(authorFamily, p.family), "any") : fail("any"); }
    case "require_cross": { const p = pickCross(pickHealthy) ?? pickCross(pickDegraded); return p ? ok(p, true, "cross") : fail("require_cross"); }
    case "prefer_cross": {
      const hc = pickCross(pickHealthy); if (hc) return ok(hc, true, "cross");
      const hs = pickHealthy(null); if (hs) return ok(hs, isProvenCrossFamily(authorFamily, hs.family), "same_fallback");
      const dc = pickCross(pickDegraded); if (dc) return ok(dc, true, "cross");
      const ds = pickDegraded(null); if (ds) return ok(ds, isProvenCrossFamily(authorFamily, ds.family), "same_fallback");
      return fail("prefer_cross");
    }
    default: return assertNever(mode, "unknown CrossFamilyMode");
  }
}

export function pickOracleModel(policy: OwlGatePolicy, available: readonly AvailableModel[], options?: OraclePickOptions): ModelPick | null {
  const res = selectCrossFamilyCandidate({
    candidates: policy.roles.oracle, available, mode: resolveCrossFamilyConfig(policy).oracle,
    authorFamily: normalizeFamily(options?.authorFamily), avoidFamily: normalizeFamily(options?.avoidFamily),
    defaultEffort: "xhigh", ...(options?.overrideEffort !== undefined ? { overrideEffort: options.overrideEffort } : {}),
    quotaConfig: resolveQuotaConfig(policy), ...(options?.unavailableAgents ? { unavailableAgents: options.unavailableAgents } : {}),
  });
  return res.ok ? res.pick : null;
}

export function shouldReuseSession(policy: OwlGatePolicy, reviewState: ReviewSessionState | null, selected?: { readonly agent: string; readonly model: string }): boolean {
  if (!reviewState) return false;
  const cfg = resolveReviewConfig(policy);
  return isWithinSessionRotationBounds({ round: reviewState.round, reviewerAlive: reviewState.reviewerAlive, totalTokens: reviewState.totalTokens, prevAgent: reviewState.agent ?? null, prevModel: reviewState.model ?? null, selectedAgent: selected?.agent ?? null, selectedModel: selected?.model ?? null, rotateAfterRounds: cfg.rotate_after_rounds, rotateAfterTokens: cfg.rotate_after_tokens });
}

const humanWithRisk = (ruleIndex: number, baseReason: string, matches: readonly RiskRuleMatch[]): PolicyDecision => {
  const detail = matches.length > 0 ? formatRiskMatchesInline(matches) : "";
  return { action: "human", ruleIndex, reason: detail ? `${baseReason}: ${detail}` : baseReason, ...(matches.length > 0 ? { riskMatches: matches } : {}) };
};

export function decide(policy: OwlGatePolicy, input: PolicyInput, glob: GlobMatcher): PolicyDecision {
  const ra = input.riskAssessment;
  const isHardBlockingL2 = input.risk === "L2" && (ra === undefined ? true : ra.reviewBlocking || ra.tier !== "L2");
  if (isHardBlockingL2) {
    const l2Idx = policy.rules.findIndex((r) =>
      "when" in r && r.when.risk === "L2" && r.when.paths === undefined && r.when.lines_changed === undefined
      && (r.when.event === undefined || r.when.event === input.event) && r.then.action === "human");
    const baseReason = l2Idx >= 0 ? describeRule(policy.rules[l2Idx]!, l2Idx) : "Deterministic L2 risk; kernel mandates human escalation regardless of rule order";
    return humanWithRisk(l2Idx, baseReason, ra ? (ra.blockingMatches.length > 0 ? ra.blockingMatches : ra.matches) : []);
  }
  const isWarningOnlyL2 = input.risk === "L2", riskWarnings = isWarningOnlyL2 ? (ra?.warningMatches ?? []) : [];
  const warningSuffix = riskWarnings.length > 0 ? `; High-risk review warning: ${formatRiskMatchesCompact(riskWarnings)}` : "";
  const extraGen = input.extraGeneratedPaths ?? policy.review?.generated_paths;
  const rawLines = totalLinesChanged(input.changedFiles), nonGenLines = sourceLinesChanged(input.changedFiles, extraGen, glob);
  const planRequired = input.planRequired ?? needsPlan(input.changedFiles.map(f => f.path), policy.oracle?.require_plan_for ?? [], glob);
  const matchFirst = (lines: number) => {
    const idx = policy.rules.findIndex((r) =>
      !(planRequired && r.then.action === "skip") && ("default" in r || ((!isWarningOnlyL2 || (r.then.action !== "skip" && !(r.when.risk === "L2" && r.when.paths === undefined && r.then.action === "human")))
        && matchesCondition(r.when, input, lines, glob))));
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
    case "human": return humanWithRisk(ruleIndex, baseReason, riskWarnings);
    case "review": {
      const reviewerMode = resolveCrossFamilyConfig(policy).reviewer, quotaCfg = resolveQuotaConfig(policy);
      const cands = thenAction.model !== undefined ? policy.roles.reviewer.filter((c) => c.model === thenAction.model) : policy.roles.reviewer;
      const noModel = (detail: string): PolicyDecision => ({ action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}; ${detail}${warningSuffix}`, ...(riskWarnings.length > 0 ? { riskWarnings } : {}) });
      if (thenAction.model !== undefined && cands.length > 0 && cands.every((c) => c.enabled === false)) {
        return noModel(`Rule-specified model ${thenAction.model} is disabled (enabled: false)`);
      }
      const authorFamily = normalizeFamily(input.authorFamily);

      const selectReviewer = (treatDegradedAsHealthy: boolean):
        | { readonly ok: true; readonly pick: ModelPick; readonly crossFamily: boolean | null; readonly detail: string }
        | { readonly ok: false; readonly detail: string } => {
        const res = selectCrossFamilyCandidate({
          candidates: cands, available: input.available, mode: reviewerMode, authorFamily, defaultEffort: "high",
          ...(thenAction.effort !== undefined ? { overrideEffort: thenAction.effort } : {}), quotaConfig: quotaCfg, treatDegradedAsHealthy,
          ...(input.busyAgents ? { busyAgents: input.busyAgents } : {}),
          ...(input.unavailableAgents ? { unavailableAgents: input.unavailableAgents } : {}),
        });
        if (!res.ok) {
          const notes = [formatSkippedUnavailableNote(res.skippedUnavailable), formatSkippedQuotaNote(res.skipped)].filter(Boolean).join("; ");
          const suffix = notes ? ` (${notes})` : "";
          const baseErr = res.branch === "unknown_author" ? "Author family unknown and no available Reviewer model in candidate list"
            : res.branch === "require_cross" ? `cross_family.reviewer=require_cross; no available cross-family model (author family: ${authorFamily})`
            : "No available Reviewer model in candidate list";
          return { ok: false, detail: `${baseErr}${suffix}` };
        }
        const p = res.pick;
        const baseDetail = res.branch === "unknown_author" ? `Author family unknown; picked ${p.agent}/${p.model} by candidate order`
          : res.branch === "any" ? `cross_family.reviewer=any; picked ${p.agent}/${p.model}`
          : res.branch === "cross" ? `Picked cross-family ${p.agent}/${p.model}`
          : `No cross-family model available; fell back to same-family ${p.model}`;
        const notes = formatPickNotes(p);
        return { ok: true, pick: p, crossFamily: res.crossFamily, detail: notes ? `${baseDetail}; ${notes}` : baseDetail };
      };

      const buildReviewDecision = (
        selected: { readonly pick: ModelPick; readonly crossFamily: boolean | null; readonly detail: string }, reuseSession: boolean, extraNote?: string,
      ): PolicyDecision => ({
        action: "review", role: "reviewer", pick: { ...selected.pick, crossFamily: selected.crossFamily }, reuseSession, ruleIndex,
        reason: `${baseReason}; ${selected.detail}${extraNote ? `; ${extraNote}` : ""}${thenAction.effort !== undefined ? ` (rule #${ruleIndex} overrides effort to ${selected.pick.effort})` : ` (using candidate effort ${selected.pick.effort})`}${warningSuffix}`,
        ...(riskWarnings.length > 0 ? { riskWarnings } : {}),
      });

      const fresh = selectReviewer(false);
      const prevAgent = input.reviewState?.agent?.trim() || null, prevModel = input.reviewState?.model?.trim() || null;
      const freshMatchesPrev = Boolean(fresh.ok && prevAgent && prevModel && fresh.pick.agent === prevAgent && fresh.pick.model === prevModel);
      if (input.reviewState?.reviewerAlive && prevAgent && prevModel && !freshMatchesPrev) {
        const nonDegraded = selectReviewer(true);
        if (nonDegraded.ok && nonDegraded.pick.agent === prevAgent && nonDegraded.pick.model === prevModel && shouldReuseSession(policy, input.reviewState, nonDegraded.pick)) {
          return buildReviewDecision(nonDegraded, true, "Reusing live session (low quota, not exhausted)");
        }
      }

      if (!fresh.ok) return noModel(fresh.detail);
      return buildReviewDecision(fresh, shouldReuseSession(policy, input.reviewState, fresh.pick));
    }
    default: return assertNever(thenAction.action, "unknown policy rule action");
  }
}
