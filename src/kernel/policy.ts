import type {
  OwlGatePolicy,
  PolicyRule,
  RoleCandidate,
  RuleCondition,
} from "../contracts/index.js";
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

export const DEFAULT_ORACLE_CONFIG: ResolvedOracleConfig = {
  plan_max_rounds: 2,
};

export function resolveOracleConfig(policy: OwlGatePolicy): ResolvedOracleConfig {
  const o = policy.oracle;
  return {
    plan_max_rounds: o?.plan_max_rounds ?? DEFAULT_ORACLE_CONFIG.plan_max_rounds,
  };
}

export function resolveCrossFamilyConfig(policy: OwlGatePolicy): ResolvedCrossFamilyConfig {
  return {
    reviewer:
      policy.cross_family?.reviewer ??
      policy.review?.reviewer_family ??
      DEFAULT_CROSS_FAMILY_CONFIG.reviewer,
    oracle: policy.cross_family?.oracle ?? DEFAULT_CROSS_FAMILY_CONFIG.oracle,
  };
}

export function resolveReviewConfig(policy: OwlGatePolicy): ResolvedReviewConfig {
  const r = policy.review;
  return {
    reviewer_family: resolveCrossFamilyConfig(policy).reviewer,
    arbitrate_after: r?.arbitrate_after ?? DEFAULT_REVIEW_CONFIG.arbitrate_after,
    max_rounds: r?.max_rounds ?? DEFAULT_REVIEW_CONFIG.max_rounds,
    rotate_after_rounds: r?.rotate_after_rounds ?? DEFAULT_REVIEW_CONFIG.rotate_after_rounds,
    rotate_after_tokens: r?.rotate_after_tokens ?? DEFAULT_REVIEW_CONFIG.rotate_after_tokens,
    timeout_minutes: r?.timeout_minutes ?? DEFAULT_REVIEW_CONFIG.timeout_minutes,
  };
}

export function inferAuthorFamily(agent: string | null, model?: string | null): string | null {
  if (model && model.trim().length > 0) {
    const fam = inferModelFamily(model);
    return fam === "unknown" ? null : fam;
  }
  const norm = agent?.trim().toLowerCase();
  if (norm === "claude") return "claude";
  if (norm === "codex") return "openai";
  return null;
}

export function evaluateLinesChanged(expr: string, totalLines: number): boolean {
  const m = /^(>=|<=|==|>|<)\s*(\d+)$/.exec(expr.trim());
  if (!m) return false;
  const threshold = Number.parseInt(m[2]!, 10);
  if (m[1] === ">") return totalLines > threshold;
  if (m[1] === ">=") return totalLines >= threshold;
  if (m[1] === "<") return totalLines < threshold;
  if (m[1] === "<=") return totalLines <= threshold;
  return m[1] === "==" ? totalLines === threshold : false;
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

/** Identify generated bundles, lockfiles, and codegen artifacts whose churn should not inflate diff-size thresholds or crowd out source diffs. */
export function isGeneratedArtifactPath(filePath: string): boolean {
  const normalized = normalizePath(filePath).toLowerCase();
  const slashIdx = normalized.lastIndexOf("/");
  const base = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
  if (GENERATED_BASENAMES.has(base)) return true;
  return GENERATED_SUFFIXES.some((suffix) => base.endsWith(suffix));
}

export function totalLinesChanged(files: readonly ChangedFileStat[]): number {
  return files.reduce((sum, f) => sum + f.added + f.deleted, 0);
}

/**
 * Count changed lines excluding generated artifacts (bundles, lockfiles, codegen)
 * when non-generated source files are present. Used only for `review` action rules
 * (e.g. `lines_changed: ">800"` -> `effort: xhigh`), while `skip` and `human`
 * action rules always use raw `totalLinesChanged` so required action selection is preserved.
 */
export function sourceLinesChanged(files: readonly ChangedFileStat[]): number {
  const nonGenerated = files.filter((f) => !isGeneratedArtifactPath(f.path));
  const counted = nonGenerated.length > 0 ? nonGenerated : files;
  return totalLinesChanged(counted);
}

function normalizePath(p: string): string {
  return p.replace(/^\/+/, "").replace(/\\/g, "/");
}

function matchesCondition(
  cond: RuleCondition,
  input: PolicyInput,
  totalLines: number,
  glob: GlobMatcher,
): boolean {
  if (cond.risk !== undefined && input.risk !== cond.risk) {
    return false;
  }
  if (cond.event !== undefined && input.event !== cond.event) {
    return false;
  }
  if (cond.lines_changed !== undefined && !evaluateLinesChanged(cond.lines_changed, totalLines)) {
    return false;
  }
  if (cond.paths !== undefined) {
    const patterns = cond.paths;
    const matchesFile = (filePath: string): boolean => {
      const normalized = normalizePath(filePath);
      return patterns.some((pattern) => glob.match(pattern, normalized));
    };
    if (cond.only === true) {
      if (input.changedFiles.length === 0) return false;
      if (!input.changedFiles.every((f) => matchesFile(f.path))) return false;
    } else {
      if (!input.changedFiles.some((f) => matchesFile(f.path))) return false;
    }
  }
  return true;
}

function describeRule(rule: PolicyRule, ruleIndex: number): string {
  if ("default" in rule) {
    return `命中默认规则 #${ruleIndex}`;
  }
  const parts: string[] = [];
  if (rule.when.risk) parts.push(`risk=${rule.when.risk}`);
  if (rule.when.event) parts.push(`event=${rule.when.event}`);
  if (rule.when.paths) {
    parts.push(`paths=${JSON.stringify(rule.when.paths)}${rule.when.only ? "(only)" : ""}`);
  }
  if (rule.when.lines_changed) parts.push(`lines_changed ${rule.when.lines_changed}`);
  return `命中规则 #${ruleIndex}（${parts.join(", ")}）`;
}

function normalizeFamily(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 && trimmed !== "unknown" ? trimmed : null;
}

export function pickModel(
  candidates: readonly RoleCandidate[],
  available: readonly AvailableModel[],
  excludeFamily: string | readonly string[] | null,
  defaultEffort: OrcaEffort = "high",
  overrideEffort?: OrcaEffort,
): ModelPick | null {
  const excluded = (
    Array.isArray(excludeFamily)
      ? excludeFamily
      : excludeFamily !== null
        ? [excludeFamily]
        : []
  )
    .map((f) => normalizeFamily(f))
    .filter((f): f is string => f !== null);

  for (const candidate of candidates) {
    if (candidate.enabled === false) continue;
    const found = available.find(
      (a) => a.agent === candidate.agent && a.model === candidate.model,
    );
    if (!found) continue;
    const family =
      found.family && found.family.trim().length > 0
        ? found.family.trim().toLowerCase()
        : inferModelFamily(candidate.model);
    if (excluded.length > 0 && excluded.some((ex) => !isProvenCrossFamily(ex, family))) {
      continue;
    }
    const effort: OrcaEffort = overrideEffort ?? candidate.effort ?? defaultEffort;
    const crossFamily =
      excluded.length === 0 ? null : isProvenCrossFamily(excluded[0]!, family);
    return {
      agent: candidate.agent,
      model: candidate.model,
      effort,
      family,
      crossFamily,
    };
  }
  return null;
}

export function pickOracleModel(
  policy: OwlGatePolicy,
  available: readonly AvailableModel[],
  options?: OraclePickOptions,
): ModelPick | null {
  const candidates = policy.roles.oracle;
  const author = normalizeFamily(options?.authorFamily);
  const avoid = normalizeFamily(options?.avoidFamily);
  const overrideEffort = options?.overrideEffort;
  const mode = resolveCrossFamilyConfig(policy).oracle;

  if (author === null) {
    const pick =
      (avoid && mode === "prefer_cross"
        ? pickModel(candidates, available, avoid, "xhigh", overrideEffort)
        : null) ?? pickModel(candidates, available, null, "xhigh", overrideEffort);
    return pick ? { ...pick, crossFamily: null } : null;
  }

  if (mode === "any") {
    const pick = pickModel(candidates, available, null, "xhigh", overrideEffort);
    return pick ? { ...pick, crossFamily: isProvenCrossFamily(author, pick.family) } : null;
  }

  if (mode === "require_cross") {
    const pick =
      (avoid ? pickModel(candidates, available, [author, avoid], "xhigh", overrideEffort) : null) ??
      pickModel(candidates, available, author, "xhigh", overrideEffort);
    return pick ? { ...pick, crossFamily: true } : null;
  }

  // prefer_cross
  const crossPick =
    (avoid ? pickModel(candidates, available, [author, avoid], "xhigh", overrideEffort) : null) ??
    pickModel(candidates, available, author, "xhigh", overrideEffort);
  if (crossPick) {
    return { ...crossPick, crossFamily: true };
  }
  const samePick = pickModel(candidates, available, null, "xhigh", overrideEffort);
  return samePick ? { ...samePick, crossFamily: false } : null;
}

export function shouldReuseSession(
  policy: OwlGatePolicy,
  reviewState: ReviewSessionState | null,
  selected?: { readonly agent: string; readonly model: string },
): boolean {
  if (!reviewState || !reviewState.reviewerAlive || reviewState.round <= 0) {
    return false;
  }
  if (
    selected &&
    ((reviewState.agent && reviewState.agent !== selected.agent) ||
      (reviewState.model && reviewState.model !== selected.model))
  ) {
    return false;
  }
  const cfg = resolveReviewConfig(policy);
  if (reviewState.round >= cfg.rotate_after_rounds) {
    return false;
  }
  if (reviewState.totalTokens !== null && reviewState.totalTokens >= cfg.rotate_after_tokens) {
    return false;
  }
  return true;
}

export function decide(
  policy: OwlGatePolicy,
  input: PolicyInput,
  glob: GlobMatcher,
): PolicyDecision {
  // Kernel INV-02 guarantee: L2 changes always escalate to human before any rule/glob evaluation.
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

  const matchFirstRule = (lines: number): { rule: PolicyRule; index: number } | null => {
    for (let i = 0; i < policy.rules.length; i++) {
      const rule = policy.rules[i]!;
      if ("default" in rule) {
        return { rule, index: i };
      }
      if (matchesCondition(rule.when, input, lines, glob)) {
        return { rule, index: i };
      }
    }
    return null;
  };

  // Always determine the required action (skip / human / review) using raw total lines first,
  // so generated-file filtering can never bypass a human-review or skip boundary under any
  // rule ordering. Only when the raw match already selects `review` do we re-evaluate with
  // non-generated source lines to avoid false review effort/model escalation (e.g. >800 -> xhigh).
  const rawMatch = matchFirstRule(rawLines);
  let effectiveMatch = rawMatch;
  const rawAction = rawMatch?.rule.then.action ?? "review";
  if (rawAction === "review" && nonGeneratedLines !== rawLines) {
    const sourceMatch = matchFirstRule(nonGeneratedLines);
    if (sourceMatch === null || sourceMatch.rule.then.action === "review") {
      effectiveMatch = sourceMatch;
    }
  }
  const matchedRule = effectiveMatch?.rule ?? null;
  const ruleIndex = effectiveMatch?.index ?? -1;

  const thenAction = matchedRule?.then ?? { action: "review" as const };
  const baseReason = matchedRule
    ? describeRule(matchedRule, ruleIndex)
    : "未命中显式规则，默认执行审查";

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
      if (
        thenAction.model !== undefined &&
        candidates.length > 0 &&
        candidates.every((c) => c.enabled === false)
      ) {
        return {
          action: "no_model",
          role: "reviewer",
          ruleIndex,
          reason: `${baseReason}；规则指定模型 ${thenAction.model} 已禁用（enabled: false）`,
        };
      }
      const authorFamily = normalizeFamily(input.authorFamily);
      const effortSuffix = (effort: OrcaEffort): string =>
        thenAction.effort !== undefined
          ? `（规则 #${ruleIndex} 覆盖档位为 ${effort}）`
          : `（沿用候选模型档位 ${effort}）`;

      if (authorFamily === null) {
        const pick = pickModel(candidates, input.available, null, "high", thenAction.effort);
        if (!pick) {
          return { action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}；作者家族未知，且候选表中无可用 Reviewer 模型` };
        }
        const reuseSession = shouldReuseSession(policy, input.reviewState, pick);
        return {
          action: "review", role: "reviewer", pick: { ...pick, crossFamily: null }, reuseSession, ruleIndex,
          reason: `${baseReason}；作者家族未知，按候选顺序选用 ${pick.agent}/${pick.model}${effortSuffix(pick.effort)}`,
        };
      }

      if (cfg.reviewer_family === "any") {
        const pick = pickModel(candidates, input.available, null, "high", thenAction.effort);
        if (!pick) {
          return { action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}；候选表中无可用 Reviewer 模型` };
        }
        const reuseSession = shouldReuseSession(policy, input.reviewState, pick);
        return {
          action: "review", role: "reviewer", pick: { ...pick, crossFamily: isProvenCrossFamily(authorFamily, pick.family) }, reuseSession, ruleIndex,
          reason: `${baseReason}；reviewer_family=any，选用 ${pick.agent}/${pick.model}${effortSuffix(pick.effort)}`,
        };
      }

      if (cfg.reviewer_family === "require_cross") {
        const pick = pickModel(candidates, input.available, authorFamily, "high", thenAction.effort);
        if (!pick) {
          return { action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}；reviewer_family=require_cross，无可用跨家族模型（作者家族：${authorFamily}）` };
        }
        const reuseSession = shouldReuseSession(policy, input.reviewState, pick);
        return {
          action: "review", role: "reviewer", pick: { ...pick, crossFamily: true }, reuseSession, ruleIndex,
          reason: `${baseReason}；跨家族选用 ${pick.agent}/${pick.model}${effortSuffix(pick.effort)}`,
        };
      }

      const crossPick = pickModel(candidates, input.available, authorFamily, "high", thenAction.effort);
      if (crossPick) {
        const reuseSession = shouldReuseSession(policy, input.reviewState, crossPick);
        return {
          action: "review", role: "reviewer", pick: { ...crossPick, crossFamily: true }, reuseSession, ruleIndex,
          reason: `${baseReason}；优先跨家族选用 ${crossPick.agent}/${crossPick.model}${effortSuffix(crossPick.effort)}`,
        };
      }

      const samePick = pickModel(candidates, input.available, null, "high", thenAction.effort);
      if (!samePick) {
        return { action: "no_model", role: "reviewer", ruleIndex, reason: `${baseReason}；候选表中无可用 Reviewer 模型` };
      }
      const reuseSession = shouldReuseSession(policy, input.reviewState, samePick);
      return {
        action: "review", role: "reviewer", pick: { ...samePick, crossFamily: false }, reuseSession, ruleIndex,
        reason: `${baseReason}；无可用跨家族模型，已用同家族 ${samePick.model}${effortSuffix(samePick.effort)}`,
      };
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
  const pick = pickOracleModel(policy, available, options);
  if (!pick) {
    const mode = resolveCrossFamilyConfig(policy).oracle;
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
  const mode = resolveCrossFamilyConfig(policy).oracle;
  const fullReason =
    mode === "prefer_cross" && pick.crossFamily === false
      ? pick.family === "unknown"
        ? `${reason}；未能确认跨家族，已选用未知家族 ${pick.model}`
        : `${reason}；无可用跨家族模型，已用同家族 ${pick.model}`
      : reason;
  return {
    action: "arbitrate",
    role: "oracle",
    pick,
    reason: fullReason,
  };
}
