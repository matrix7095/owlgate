import type { OwlGatePolicy, PolicyRule, RoleCandidate, RuleCondition } from "../contracts/index.js";
import type { OrcaEffort } from "../ports/orca.js";
import { assertNever } from "./assert-never.js";
import { inferModelFamily, isProvenCrossFamily } from "./model-family.js";
import type { GlobMatcher, RiskTier } from "./risk.js";

export type PolicyEvent = "push" | "pr_create" | "pr_merge" | "manual";
export type ReviewerFamilyMode = "prefer_cross" | "require_cross" | "any";
export type CrossFamilyMode = ReviewerFamilyMode;

export interface ResolvedCrossFamilyConfig {
  readonly reviewer: CrossFamilyMode;
  readonly oracle: CrossFamilyMode;
}
export const DEFAULT_CROSS_FAMILY_CONFIG: ResolvedCrossFamilyConfig = {
  reviewer: "prefer_cross",
  oracle: "prefer_cross",
};
export interface OraclePickOptions {
  readonly authorFamily?: string | null;
  readonly avoidFamily?: string | null;
  readonly overrideEffort?: OrcaEffort;
}
export interface ChangedFileStat {
  readonly path: string;
  readonly added: number;
  readonly deleted: number;
}
export interface AvailableModel {
  readonly agent: string;
  readonly model: string;
  readonly family?: string;
}
export interface ReviewSessionState {
  readonly round: number;
  readonly reviewerAlive: boolean;
  readonly totalTokens: number | null;
  readonly agent?: string | null;
  readonly model?: string | null;
}
export interface PolicyInput {
  readonly event: PolicyEvent;
  readonly changedFiles: readonly ChangedFileStat[];
  readonly risk: RiskTier;
  readonly authorAgent: string | null;
  readonly authorFamily: string | null;
  readonly available: readonly AvailableModel[];
  readonly reviewState: ReviewSessionState | null;
}
export interface ModelPick {
  readonly agent: string;
  readonly model: string;
  readonly effort: OrcaEffort;
  readonly family: string;
  readonly crossFamily: boolean | null;
}

export type PolicyDecision =
  | { readonly action: "skip"; readonly reason: string; readonly ruleIndex: number }
  | { readonly action: "human"; readonly reason: string; readonly ruleIndex: number }
  | {
      readonly action: "review";
      readonly role: "reviewer";
      readonly pick: ModelPick;
      readonly reuseSession: boolean;
      readonly reason: string;
      readonly ruleIndex: number;
    }
  | {
      readonly action: "arbitrate";
      readonly role: "oracle";
      readonly pick: ModelPick;
      readonly reason: string;
    }
  | {
      readonly action: "no_model";
      readonly role: "oracle" | "reviewer";
      readonly reason: string;
      readonly ruleIndex?: number;
    };

export interface ResolvedReviewConfig {
  readonly reviewer_family: ReviewerFamilyMode;
  readonly arbitrate_after: number;
  readonly max_rounds: number;
  readonly rotate_after_rounds: number;
  readonly rotate_after_tokens: number;
  readonly timeout_minutes: number;
}
export const DEFAULT_REVIEW_CONFIG: ResolvedReviewConfig = {
  reviewer_family: "prefer_cross",
  arbitrate_after: 3,
  max_rounds: 6,
  rotate_after_rounds: 3,
  rotate_after_tokens: 400_000,
  timeout_minutes: 30,
};
export interface ResolvedOracleConfig {
  readonly plan_max_rounds: number;
}
export const DEFAULT_ORACLE_CONFIG: ResolvedOracleConfig = { plan_max_rounds: 2 };

export const resolveOracleConfig = (policy: OwlGatePolicy): ResolvedOracleConfig => ({
  plan_max_rounds: policy.oracle?.plan_max_rounds ?? DEFAULT_ORACLE_CONFIG.plan_max_rounds,
});

export const resolveCrossFamilyConfig = (policy: OwlGatePolicy): ResolvedCrossFamilyConfig => ({
  reviewer: policy.cross_family?.reviewer ?? policy.review?.reviewer_family ?? DEFAULT_CROSS_FAMILY_CONFIG.reviewer,
  oracle: policy.cross_family?.oracle ?? DEFAULT_CROSS_FAMILY_CONFIG.oracle,
});

export const resolveReviewConfig = (policy: OwlGatePolicy): ResolvedReviewConfig => {
  const r = policy.review;
  return {
    reviewer_family: resolveCrossFamilyConfig(policy).reviewer,
    arbitrate_after: r?.arbitrate_after ?? DEFAULT_REVIEW_CONFIG.arbitrate_after,
    max_rounds: r?.max_rounds ?? DEFAULT_REVIEW_CONFIG.max_rounds,
    rotate_after_rounds: r?.rotate_after_rounds ?? DEFAULT_REVIEW_CONFIG.rotate_after_rounds,
    rotate_after_tokens: r?.rotate_after_tokens ?? DEFAULT_REVIEW_CONFIG.rotate_after_tokens,
    timeout_minutes: r?.timeout_minutes ?? DEFAULT_REVIEW_CONFIG.timeout_minutes,
  };
};

export function inferAuthorFamily(agent: string | null, model?: string | null): string | null {
  if (model?.trim()) {
    const fam = inferModelFamily(model);
    return fam === "unknown" ? null : fam;
  }
  const norm = agent?.trim().toLowerCase();
  return norm === "claude" ? "claude" : norm === "codex" ? "openai" : null;
}

const LINE_CMP: Readonly<Record<string, (a: number, b: number) => boolean>> = {
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  "==": (a, b) => a === b,
};

export function evaluateLinesChanged(expr: string, totalLines: number): boolean {
  const m = /^(>=|<=|==|>|<)\s*(\d+)$/.exec(expr.trim());
  return Boolean(m && LINE_CMP[m[1]!]?.(totalLines, Number.parseInt(m[2]!, 10)));
}

const GENERATED_BASENAMES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "cargo.lock",
  "go.sum",
  "gemfile.lock",
  "poetry.lock",
  "composer.lock",
]);
const GENERATED_SUFFIXES = [
  ".bundle.mjs",
  ".bundle.cjs",
  ".bundle.js",
  ".generated.ts",
  ".generated.js",
  ".generated.mjs",
  ".min.js",
  ".min.css",
  ".js.map",
  ".mjs.map",
  ".css.map",
] as const;

const normalizePath = (p: string): string => p.replace(/^\/+/, "").replace(/\\/g, "/");

export function isGeneratedArtifactPath(filePath: string): boolean {
  const normalized = normalizePath(filePath).toLowerCase();
  const base = normalized.slice(normalized.lastIndexOf("/") + 1);
  return GENERATED_BASENAMES.has(base) || GENERATED_SUFFIXES.some((s) => base.endsWith(s));
}

export const totalLinesChanged = (files: readonly ChangedFileStat[]): number =>
  files.reduce((sum, f) => sum + f.added + f.deleted, 0);

export function sourceLinesChanged(files: readonly ChangedFileStat[]): number {
  const nonGenerated = files.filter((f) => !isGeneratedArtifactPath(f.path));
  return totalLinesChanged(nonGenerated.length > 0 ? nonGenerated : files);
}

function matchesCondition(cond: RuleCondition, input: PolicyInput, totalLines: number, glob: GlobMatcher): boolean {
  if (cond.risk !== undefined && input.risk !== cond.risk) return false;
  if (cond.event !== undefined && input.event !== cond.event) return false;
  if (cond.lines_changed !== undefined && !evaluateLinesChanged(cond.lines_changed, totalLines)) return false;
  if (cond.paths !== undefined) {
    const matchesFile = (fp: string) => cond.paths!.some((pat) => glob.match(pat, normalizePath(fp)));
    if (cond.only === true) {
      return input.changedFiles.length > 0 && input.changedFiles.every((f) => matchesFile(f.path));
    }
    return input.changedFiles.some((f) => matchesFile(f.path));
  }
  return true;
}

function describeRule(rule: PolicyRule, ruleIndex: number): string {
  if ("default" in rule) return `命中默认规则 #${ruleIndex}`;
  const parts = [
    rule.when.risk ? `risk=${rule.when.risk}` : "",
    rule.when.event ? `event=${rule.when.event}` : "",
    rule.when.paths ? `paths=${JSON.stringify(rule.when.paths)}${rule.when.only ? "(only)" : ""}` : "",
    rule.when.lines_changed ? `lines_changed ${rule.when.lines_changed}` : "",
  ].filter(Boolean);
  return `命中规则 #${ruleIndex}（${parts.join(", ")}）`;
}

function normalizeFamily(value: string | null | undefined): string | null {
  const trimmed = value?.trim().toLowerCase();
  return trimmed && trimmed !== "unknown" ? trimmed : null;
}

export function pickModel(
  candidates: readonly RoleCandidate[],
  available: readonly AvailableModel[],
  excludeFamily: string | readonly string[] | null,
  defaultEffort: OrcaEffort = "high",
  overrideEffort?: OrcaEffort,
): ModelPick | null {
  const excluded = (Array.isArray(excludeFamily) ? excludeFamily : excludeFamily !== null ? [excludeFamily] : [])
    .map(normalizeFamily)
    .filter((f): f is string => f !== null);

  for (const c of candidates) {
    if (c.enabled === false) continue;
    const found = available.find((a) => a.agent === c.agent && a.model === c.model);
    if (!found) continue;
    const family = found.family?.trim() ? found.family.trim().toLowerCase() : inferModelFamily(c.model);
    if (excluded.some((ex) => !isProvenCrossFamily(ex, family))) continue;
    return {
      agent: c.agent,
      model: c.model,
      effort: overrideEffort ?? c.effort ?? defaultEffort,
      family,
      crossFamily: excluded.length === 0 ? null : isProvenCrossFamily(excluded[0]!, family),
    };
  }
  return null;
}

export function pickOracleModel(
  policy: OwlGatePolicy,
  available: readonly AvailableModel[],
  options?: OraclePickOptions,
): ModelPick | null {
  const cands = policy.roles.oracle;
  const author = normalizeFamily(options?.authorFamily);
  const avoid = normalizeFamily(options?.avoidFamily);
  const eff = options?.overrideEffort;
  const mode = resolveCrossFamilyConfig(policy).oracle;
  const pick = (ex: string | readonly string[] | null) => pickModel(cands, available, ex, "xhigh", eff);

  if (author === null) {
    const p = (avoid && mode === "prefer_cross" ? pick(avoid) : null) ?? pick(null);
    return p ? { ...p, crossFamily: null } : null;
  }
  if (mode === "any") {
    const p = pick(null);
    return p ? { ...p, crossFamily: isProvenCrossFamily(author, p.family) } : null;
  }
  const cross = (avoid ? pick([author, avoid]) : null) ?? pick(author);
  if (cross) return { ...cross, crossFamily: true };
  if (mode === "require_cross") return null;
  const same = pick(null);
  return same ? { ...same, crossFamily: false } : null;
}

export function shouldReuseSession(
  policy: OwlGatePolicy,
  reviewState: ReviewSessionState | null,
  selected?: { readonly agent: string; readonly model: string },
): boolean {
  if (!reviewState?.reviewerAlive || reviewState.round <= 0) return false;
  if (
    selected &&
    ((reviewState.agent && reviewState.agent !== selected.agent) ||
      (reviewState.model && reviewState.model !== selected.model))
  ) {
    return false;
  }
  const cfg = resolveReviewConfig(policy);
  return (
    reviewState.round < cfg.rotate_after_rounds &&
    (reviewState.totalTokens === null || reviewState.totalTokens < cfg.rotate_after_tokens)
  );
}

export function decide(policy: OwlGatePolicy, input: PolicyInput, glob: GlobMatcher): PolicyDecision {
  if (input.risk === "L2") {
    const l2Idx = policy.rules.findIndex(
      (r) =>
        "when" in r &&
        r.when.risk === "L2" &&
        r.when.paths === undefined &&
        r.when.lines_changed === undefined &&
        (r.when.event === undefined || r.when.event === input.event) &&
        r.then.action === "human",
    );
    return {
      action: "human",
      ruleIndex: l2Idx,
      reason:
        l2Idx >= 0
          ? describeRule(policy.rules[l2Idx]!, l2Idx)
          : "确定性风险为 L2，内核强制转人工处理（不受规则顺序影响）",
    };
  }
  const rawLines = totalLinesChanged(input.changedFiles);
  const nonGeneratedLines = sourceLinesChanged(input.changedFiles);
  const matchFirst = (lines: number) => {
    const idx = policy.rules.findIndex((r) => "default" in r || matchesCondition(r.when, input, lines, glob));
    return idx >= 0 ? { rule: policy.rules[idx]!, index: idx } : null;
  };
  const rawMatch = matchFirst(rawLines);
  let effectiveMatch = rawMatch;
  if ((rawMatch?.rule.then.action ?? "review") === "review" && nonGeneratedLines !== rawLines) {
    const srcMatch = matchFirst(nonGeneratedLines);
    if (srcMatch === null || srcMatch.rule.then.action === "review") effectiveMatch = srcMatch;
  }
  const matchedRule = effectiveMatch?.rule ?? null;
  const ruleIndex = effectiveMatch?.index ?? -1;
  const thenAction = matchedRule?.then ?? { action: "review" as const };
  const baseReason = matchedRule ? describeRule(matchedRule, ruleIndex) : "未命中显式规则，默认执行审查";

  switch (thenAction.action) {
    case "skip":
      return { action: "skip", reason: baseReason, ruleIndex };
    case "human":
      return { action: "human", reason: baseReason, ruleIndex };
    case "review": {
      const cfg = resolveReviewConfig(policy);
      const candidates =
        thenAction.model !== undefined
          ? policy.roles.reviewer.filter((c) => c.model === thenAction.model)
          : policy.roles.reviewer;
      const noModel = (detail: string): PolicyDecision => ({
        action: "no_model",
        role: "reviewer",
        ruleIndex,
        reason: `${baseReason}；${detail}`,
      });
      if (thenAction.model !== undefined && candidates.length > 0 && candidates.every((c) => c.enabled === false)) {
        return noModel(`规则指定模型 ${thenAction.model} 已禁用（enabled: false）`);
      }
      const reviewPick = (pick: ModelPick, crossFamily: boolean | null, detail: string): PolicyDecision => ({
        action: "review",
        role: "reviewer",
        pick: { ...pick, crossFamily },
        reuseSession: shouldReuseSession(policy, input.reviewState, pick),
        ruleIndex,
        reason: `${baseReason}；${detail}${
          thenAction.effort !== undefined
            ? `（规则 #${ruleIndex} 覆盖档位为 ${pick.effort}）`
            : `（沿用候选模型档位 ${pick.effort}）`
        }`,
      });
      const pick = (ex: string | null) => pickModel(candidates, input.available, ex, "high", thenAction.effort);
      const authorFamily = normalizeFamily(input.authorFamily);
      if (authorFamily === null) {
        const p = pick(null);
        return p
          ? reviewPick(p, null, `作者家族未知，按候选顺序选用 ${p.agent}/${p.model}`)
          : noModel("作者家族未知，且候选表中无可用 Reviewer 模型");
      }
      if (cfg.reviewer_family === "any") {
        const p = pick(null);
        return p
          ? reviewPick(p, isProvenCrossFamily(authorFamily, p.family), `reviewer_family=any，选用 ${p.agent}/${p.model}`)
          : noModel("候选表中无可用 Reviewer 模型");
      }
      const crossPick = pick(authorFamily);
      if (cfg.reviewer_family === "require_cross") {
        return crossPick
          ? reviewPick(crossPick, true, `跨家族选用 ${crossPick.agent}/${crossPick.model}`)
          : noModel(`reviewer_family=require_cross，无可用跨家族模型（作者家族：${authorFamily}）`);
      }
      if (crossPick) return reviewPick(crossPick, true, `优先跨家族选用 ${crossPick.agent}/${crossPick.model}`);
      const samePick = pick(null);
      return samePick
        ? reviewPick(samePick, false, `无可用跨家族模型，已用同家族 ${samePick.model}`)
        : noModel("候选表中无可用 Reviewer 模型");
    }
    default:
      return assertNever(thenAction.action, "unknown policy rule action");
  }
}

export function decideArbitration(
  policy: OwlGatePolicy,
  available: readonly AvailableModel[],
  reason: string,
  options?: OraclePickOptions,
): PolicyDecision {
  const mode = resolveCrossFamilyConfig(policy).oracle;
  const pick = pickOracleModel(policy, available, options);
  if (!pick) {
    const author = normalizeFamily(options?.authorFamily);
    return {
      action: "no_model",
      role: "oracle",
      reason:
        mode === "require_cross" && author
          ? `${reason}；cross_family.oracle=require_cross，无可用跨家族模型（作者家族：${author}）`
          : `${reason}；候选表中无可用 Oracle 模型`,
    };
  }
  const fullReason =
    mode === "prefer_cross" && pick.crossFamily === false
      ? `${reason}；${
          pick.family === "unknown"
            ? `未能确认跨家族，已选用未知家族 ${pick.model}`
            : `无可用跨家族模型，已用同家族 ${pick.model}`
        }`
      : reason;
  return { action: "arbitrate", role: "oracle", pick, reason: fullReason };
}
