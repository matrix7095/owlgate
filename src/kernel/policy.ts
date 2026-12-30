import { needsPlan } from "./plan-evidence.js";
import type { OwlGatePolicy, PolicyRule, RuleCondition } from "../contracts/index.js";
import { assertNever } from "./assert-never.js";
import type { LineStat } from "./git-output.js";
import { formatPickNotes } from "./model-catalog.js";
import { inferModelFamily } from "./model-family.js";
import { normalizeFamily, selectByFamily, type AvailableModel, type CrossFamilyMode, type ModelPick, type ModelSearch } from "./model-pick.js";
import { resolveQuotaConfig } from "./quota.js";
import { isWithinSessionRotationBounds } from "./review-loop.js";
import { formatRiskMatchesCompact, formatRiskMatchesInline, type GlobMatcher, type RiskAssessment, type RiskRuleMatch, type RiskTier } from "./risk.js";
import { normalizeRepoPath } from "./utils.js";

export type PolicyEvent = "push" | "pr_create" | "pr_merge" | "manual";
export { pickModel, pickOracleModel, selectOracleModel, type AvailableModel, type CrossFamilyMode, type ModelPick, type OraclePickOptions } from "./model-pick.js";
export interface ResolvedCrossFamilyConfig { readonly reviewer: CrossFamilyMode; readonly oracle: CrossFamilyMode; }
export const DEFAULT_CROSS_FAMILY_CONFIG: ResolvedCrossFamilyConfig = { reviewer: "prefer_cross", oracle: "prefer_cross" };
export type ChangedFileStat = LineStat;
export interface ReviewSessionState {
  readonly round: number; readonly reviewerAlive: boolean; readonly totalTokens: number | null;
  readonly agent?: string | null; readonly model?: string | null; readonly effort?: string | null;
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

export function shouldReuseSession(policy: OwlGatePolicy, reviewState: ReviewSessionState | null, selected?: Pick<ModelPick, "agent" | "model" | "effort">): boolean {
  if (!reviewState) return false;
  const cfg = resolveReviewConfig(policy);
  return isWithinSessionRotationBounds({
    ...reviewState, prevAgent: reviewState.agent ?? null, prevModel: reviewState.model ?? null, prevEffort: reviewState.effort ?? null,
    selectedAgent: selected?.agent ?? null, selectedModel: selected?.model ?? null, selectedEffort: selected?.effort ?? null,
    rotateAfterRounds: cfg.rotate_after_rounds, rotateAfterTokens: cfg.rotate_after_tokens,
  });
}

const humanWithRisk = (ruleIndex: number, baseReason: string, matches: readonly RiskRuleMatch[]): PolicyDecision => {
  const detail = matches.length > 0 ? formatRiskMatchesInline(matches) : "";
  return { action: "human", ruleIndex, reason: detail ? `${baseReason}: ${detail}` : baseReason, ...(matches.length > 0 ? { riskMatches: matches } : {}) };
};

export function decide(policy: OwlGatePolicy, input: PolicyInput, glob: GlobMatcher): PolicyDecision {
  const ra = input.riskAssessment;
  if (input.risk === "L2" && (!ra || ra.reviewBlocking || ra.tier !== "L2")) return blockForRisk(policy, input);
  const warnings = input.risk === "L2" ? (ra?.warningMatches ?? []) : [], matched = matchRule(policy, input, glob);
  const then: PolicyRule["then"] = matched?.rule.then ?? { action: "review" as const }, ruleIndex = matched?.index ?? -1;
  const reason = matched ? describeRule(matched.rule, ruleIndex) : "No explicit rule matched; defaulting to review";
  switch (then.action) {
    case "skip": return { action: "skip", reason, ruleIndex };
    case "human": return humanWithRisk(ruleIndex, reason, warnings);
    case "review": return chooseReviewer(policy, input, then, { ruleIndex, reason, warnings });
    default: return assertNever(then.action, "unknown policy rule action");
  }
}

/** A blocking L2 risk always goes to a human. A rule can only give the reason. */
function blockForRisk(policy: OwlGatePolicy, { event, riskAssessment: ra }: PolicyInput): PolicyDecision {
  const index = policy.rules.findIndex((r) => "when" in r && isPlainL2(r.when) && r.when.lines_changed === undefined && (r.when.event === undefined || r.when.event === event) && r.then.action === "human");
  const reason = index >= 0 ? describeRule(policy.rules[index]!, index) : "Deterministic L2 risk; kernel mandates human escalation regardless of rule order";
  return humanWithRisk(index, reason, ra ? (ra.blockingMatches.length > 0 ? ra.blockingMatches : ra.matches) : []);
}
const isPlainL2 = (when: RuleCondition): boolean => when.risk === "L2" && when.paths === undefined;

/** The first rule that applies. Generated files count only when the rule for all lines and the one for source lines agree on a review. */
function matchRule(policy: OwlGatePolicy, input: PolicyInput, glob: GlobMatcher): { readonly rule: PolicyRule; readonly index: number } | null {
  const planRequired = input.planRequired ?? needsPlan(input.changedFiles.map((f) => f.path), policy.oracle?.require_plan_for ?? [], glob);
  const applies = (r: PolicyRule, lines: number): boolean => {
    if (planRequired && r.then.action === "skip") return false;
    if ("default" in r) return true;
    // Here an L2 risk only warns, so it can neither skip the review nor stop for a human by the general L2 rule.
    if (input.risk === "L2" && (r.then.action === "skip" || (isPlainL2(r.when) && r.then.action === "human"))) return false;
    return matchesCondition(r.when, input, lines, glob);
  };
  const first = (lines: number) => {
    const index = policy.rules.findIndex((r) => applies(r, lines));
    return index < 0 ? null : { rule: policy.rules[index]!, index };
  };
  const isReview = (m: ReturnType<typeof first>): boolean => (m?.rule.then.action ?? "review") === "review";
  const all = totalLinesChanged(input.changedFiles), source = sourceLinesChanged(input.changedFiles, input.extraGeneratedPaths ?? policy.review?.generated_paths, glob);
  const byAll = first(all), bySource = source === all ? byAll : first(source);
  return isReview(byAll) && isReview(bySource) ? bySource : byAll;
}

interface RuleOutcome { readonly ruleIndex: number; readonly reason: string; readonly warnings: readonly RiskRuleMatch[] }

function chooseReviewer(policy: OwlGatePolicy, input: PolicyInput, then: Pick<PolicyRule["then"], "model" | "effort">, { ruleIndex, reason, warnings }: RuleOutcome): PolicyDecision {
  const { model, effort } = then, candidates = model === undefined ? policy.roles.reviewer : policy.roles.reviewer.filter((c) => c.model === model);
  const suffix = warnings.length > 0 ? `; High-risk review warning: ${formatRiskMatchesCompact(warnings)}` : "", risk = warnings.length > 0 ? { riskWarnings: warnings } : {};
  const noModel = (detail: string): PolicyDecision => ({ action: "no_model", role: "reviewer", ruleIndex, reason: `${reason}; ${detail}${suffix}`, ...risk });
  if (model !== undefined && candidates.length > 0 && candidates.every((c) => c.enabled === false)) return noModel(`Rule-specified model ${model} is disabled (enabled: false)`);

  const search: ModelSearch = { candidates, available: input.available, defaultEffort: "high", overrideEffort: effort, quotaConfig: resolveQuotaConfig(policy), busyAgents: input.busyAgents, unavailableAgents: input.unavailableAgents };
  const review = ({ pick, detail }: Reviewer, reuseSession: boolean): PolicyDecision => ({
    action: "review", role: "reviewer", pick, reuseSession, ruleIndex, ...risk,
    reason: `${reason}; ${detail} (${effort === undefined ? `using candidate effort ${pick.effort}` : `rule #${ruleIndex} overrides effort to ${pick.effort}`})${suffix}`,
  });
  const fresh = selectReviewer(policy, input, search), live = input.reviewState?.reviewerAlive ? input.reviewState : null;
  if (live && !(fresh.pick && isSameModel(live, fresh.pick))) {
    const current = selectReviewer(policy, input, { ...search, degradedIsHealthy: true });
    if (current.pick && isSameModel(live, current.pick) && shouldReuseSession(policy, live, current.pick)) {
      return review({ ...current, detail: `${current.detail}; Reusing live session (low quota, not exhausted)` }, true);
    }
  }
  return fresh.pick ? review(fresh, shouldReuseSession(policy, input.reviewState, fresh.pick)) : noModel(fresh.detail);
}

interface Reviewer { readonly pick: ModelPick; readonly detail: string }
const isSameModel = (live: ReviewSessionState, pick: ModelPick): boolean => live.agent?.trim() === pick.agent && live.model?.trim() === pick.model;

function selectReviewer(policy: OwlGatePolicy, input: PolicyInput, search: ModelSearch): Reviewer | { readonly pick: null; readonly detail: string } {
  const mode = resolveCrossFamilyConfig(policy).reviewer, authorFamily = normalizeFamily(input.authorFamily), res = selectByFamily(search, { mode, authorFamily });
  if (!res.ok) {
    const problem = res.branch === "unknown_author" ? "Author family unknown and no available Reviewer model in candidate list"
      : res.branch === "require_cross" ? `cross_family.reviewer=require_cross; no available cross-family model (author family: ${authorFamily})` : "No available Reviewer model in candidate list";
    return { pick: null, detail: res.notes ? `${problem} (${res.notes})` : problem };
  }
  const { pick, branch } = res, name = `${pick.agent}/${pick.model}`, notes = formatPickNotes(pick);
  const how = {
    unknown_author: `Author family unknown; picked ${name} by candidate order`, any: `cross_family.reviewer=any; picked ${name}`,
    cross: `Picked cross-family ${name}`, same_fallback: `No cross-family model available; fell back to same-family ${pick.model}`,
  }[branch];
  return { pick, detail: notes ? `${how}; ${notes}` : how };
}
