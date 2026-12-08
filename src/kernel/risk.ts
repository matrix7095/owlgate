import type { OwlGatePolicy, PolicyRule } from "../contracts/index.js";
import { assertNever } from "./assert-never.js";

export type RiskTier = "L0" | "L1" | "L2";

export interface GlobMatcher {
  match(pattern: string, path: string): boolean;
}

export interface L2PathRule {
  readonly id: string;
  readonly pattern: string;
  readonly reason: string;
}

export interface L2CommandRule {
  readonly id: string;
  readonly regex: string;
  readonly reason: string;
}

export interface L2ChangeTypeRule {
  readonly id: string;
  readonly type: RiskChangeType;
  readonly reason: string;
}

export interface L2RuleSet {
  readonly version: number;
  readonly path_globs: readonly L2PathRule[];
  readonly command_patterns: readonly L2CommandRule[];
  readonly change_types: readonly L2ChangeTypeRule[];
}

export type RiskChangeType =
  | "schema_change"
  | "data_deletion"
  | "external_send"
  | "secret_file"
  | "gate_relaxation"
  | "regular";

export interface PolicyRelaxationInput {
  readonly previous: OwlGatePolicy;
  readonly next: OwlGatePolicy;
  readonly l2RulesRemovedOrWeakened?: boolean;
}

export interface RiskAssessmentInput {
  readonly changedPaths: readonly string[];
  readonly commands?: readonly string[];
  readonly changeTypes?: readonly RiskChangeType[];
  readonly policyDiff?: PolicyRelaxationInput;
  readonly modelProposedTier?: RiskTier;
}

export interface RiskAssessment {
  readonly tier: RiskTier;
  readonly deterministicTier: RiskTier;
  readonly autoDecisionAllowed: boolean;
  readonly matchedRuleIds: readonly string[];
  readonly reasons: readonly string[];
}

const TIER_RANK: Readonly<Record<RiskTier, number>> = {
  L0: 0,
  L1: 1,
  L2: 2,
};

const FAMILY_STRICTNESS: Readonly<Record<"any" | "prefer_cross" | "require_cross", number>> = {
  any: 0,
  prefer_cross: 1,
  require_cross: 2,
};

export function hasL2HumanGuardRule(policy: OwlGatePolicy): boolean {
  return policy.rules.some(
    (rule) =>
      "when" in rule &&
      rule.when.risk === "L2" &&
      rule.then.action === "human" &&
      rule.when.event === undefined &&
      rule.when.paths === undefined &&
      rule.when.lines_changed === undefined &&
      rule.when.only === undefined,
  );
}

function parseLinesInterval(expr: string | undefined): readonly [number, number] | null {
  if (expr === undefined) return [0, Number.POSITIVE_INFINITY];
  const m = /^(<=|>=|==|<|>)\s*(\d+)$/.exec(expr.trim());
  if (!m) return null;
  const n = Number.parseInt(m[2]!, 10);
  switch (m[1]) {
    case "<":
      return [0, n - 1];
    case "<=":
      return [0, n];
    case ">":
      return [n + 1, Number.POSITIVE_INFINITY];
    case ">=":
      return [n, Number.POSITIVE_INFINITY];
    case "==":
      return [n, n];
    default:
      return null;
  }
}

function isLinesConditionSubset(prevExpr: string | undefined, nextExpr: string | undefined): boolean {
  if (prevExpr === nextExpr) return true;
  const prev = parseLinesInterval(prevExpr);
  const next = parseLinesInterval(nextExpr);
  if (!prev || !next) return false;
  if (next[0] > next[1]) return true;
  return prev[0] <= next[0] && next[1] <= prev[1];
}

function matchesSimpleGlobLiteral(pattern: string, literal: string): boolean {
  if (/[[\]{}!]/.test(pattern)) return false;
  let re = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    if (pattern.startsWith("**/", i)) {
      re += "(?:.*/)?";
      i += 2;
    } else if (pattern.startsWith("**", i)) {
      re += ".*";
      i += 1;
    } else if (pattern[i] === "*") {
      re += "[^/]*";
    } else if (pattern[i] === "?") {
      re += "[^/]";
    } else {
      re += pattern[i]!.replace(/[.+^$|()\\]/g, "\\$&");
    }
  }
  re += "$";
  return new RegExp(re).test(literal);
}

function isGlobPatternCovered(
  prevPattern: string,
  nextPattern: string,
  glob?: GlobMatcher,
): boolean {
  if (prevPattern === nextPattern) return true;
  if (nextPattern.includes("..") || /[{}()!|\\]/.test(nextPattern)) return false;
  if (prevPattern === "**") return true;
  if (!/[*?[\]]/.test(nextPattern)) {
    return glob ? glob.match(prevPattern, nextPattern) : matchesSimpleGlobLiteral(prevPattern, nextPattern);
  }
  if (prevPattern.endsWith("/**")) {
    const prefix = prevPattern.slice(0, -2); // keep trailing '/'
    if (!/[*?[\]{}()!|\\]/.test(prefix) && nextPattern.startsWith(prefix)) {
      return true;
    }
  }
  if (prevPattern.startsWith("**/*")) {
    const ext = prevPattern.slice(4);
    if (ext.length > 0 && !/[*?[\]{}()!|\\/]/.test(ext) && nextPattern.endsWith(ext)) {
      return true;
    }
  }
  return false;
}

function isSkipRuleCovered(prev: PolicyRule, next: PolicyRule, glob?: GlobMatcher): boolean {
  if (prev.then.action !== "skip" || next.then.action !== "skip") return false;
  if ("default" in prev) return true;
  if (!("when" in prev) || !("when" in next)) return false;
  if (prev.when.event !== undefined && prev.when.event !== next.when.event) return false;
  if (prev.when.risk !== undefined && prev.when.risk !== next.when.risk) return false;
  if (!isLinesConditionSubset(prev.when.lines_changed, next.when.lines_changed)) return false;
  if (prev.when.only && !next.when.only) return false;
  if (
    prev.when.paths !== undefined &&
    (next.when.paths === undefined ||
      !next.when.paths.every((np) => prev.when.paths!.some((pp) => isGlobPatternCovered(pp, np, glob))))
  ) {
    return false;
  }
  return true;
}

function isNonSkipGuardPreserved(
  prevGuard: PolicyRule,
  nextGuard: PolicyRule,
  glob?: GlobMatcher,
): boolean {
  if (prevGuard.then.action === "skip" || nextGuard.then.action === "skip") return false;
  if (prevGuard.then.action === "human" && nextGuard.then.action !== "human") return false;
  if ("default" in nextGuard) return true;
  if (!("when" in prevGuard) || !("when" in nextGuard)) return false;
  if (nextGuard.when.event !== undefined && nextGuard.when.event !== prevGuard.when.event) return false;
  if (nextGuard.when.risk !== undefined && nextGuard.when.risk !== prevGuard.when.risk) return false;
  if (!isLinesConditionSubset(nextGuard.when.lines_changed, prevGuard.when.lines_changed)) return false;
  if (nextGuard.when.only && !prevGuard.when.only) return false;
  if (
    nextGuard.when.paths !== undefined &&
    (prevGuard.when.paths === undefined ||
      !prevGuard.when.paths.every((pp) => nextGuard.when.paths!.some((np) => isGlobPatternCovered(np, pp, glob))))
  ) {
    return false;
  }
  return true;
}

function areRuleConditionsDisjoint(a: PolicyRule, b: PolicyRule): boolean {
  if (!("when" in a) || !("when" in b)) return false;
  if (a.when.event !== undefined && b.when.event !== undefined && a.when.event !== b.when.event) {
    return true;
  }
  if (a.when.risk !== undefined && b.when.risk !== undefined && a.when.risk !== b.when.risk) {
    return true;
  }
  return false;
}

function hasAddedOrBroadenedSkipRule(
  previous: OwlGatePolicy,
  next: OwlGatePolicy,
  glob?: GlobMatcher,
): boolean {
  for (let ni = 0; ni < next.rules.length; ni += 1) {
    const nr = next.rules[ni]!;
    if (nr.then.action !== "skip") continue;
    const nextBeforeNonSkip = next.rules.slice(0, ni).filter((r) => r.then.action !== "skip");
    const covered = previous.rules.some(
      (pr, pi) =>
        isSkipRuleCovered(pr, nr, glob) &&
        previous.rules
          .slice(0, pi)
          .filter((r) => r.then.action !== "skip" && !areRuleConditionsDisjoint(r, nr))
          .every((pg) => nextBeforeNonSkip.some((ng) => isNonSkipGuardPreserved(pg, ng, glob))),
    );
    if (!covered) return true;
  }
  return false;
}

export function detectPolicyRelaxation(
  diff: PolicyRelaxationInput,
  glob?: GlobMatcher,
): readonly string[] {
  const reasons: string[] = [];
  if (diff.l2RulesRemovedOrWeakened) {
    reasons.push("gate-relaxation: L2 rules removed or weakened");
  }
  const prevEnforce = diff.previous.enforce ?? true;
  const nextEnforce = diff.next.enforce ?? true;
  if (prevEnforce && !nextEnforce) {
    reasons.push("gate-relaxation: enforce disabled (true -> false)");
  }
  const prevReviewerFamily =
    diff.previous.cross_family?.reviewer ?? diff.previous.review?.reviewer_family ?? "prefer_cross";
  const nextReviewerFamily =
    diff.next.cross_family?.reviewer ?? diff.next.review?.reviewer_family ?? "prefer_cross";
  if (FAMILY_STRICTNESS[nextReviewerFamily] < FAMILY_STRICTNESS[prevReviewerFamily]) {
    reasons.push(
      `gate-relaxation: cross_family.reviewer weakened (${prevReviewerFamily} -> ${nextReviewerFamily})`,
    );
  }
  const prevOracleFamily = diff.previous.cross_family?.oracle ?? "prefer_cross";
  const nextOracleFamily = diff.next.cross_family?.oracle ?? "prefer_cross";
  if (FAMILY_STRICTNESS[nextOracleFamily] < FAMILY_STRICTNESS[prevOracleFamily]) {
    reasons.push(
      `gate-relaxation: cross_family.oracle weakened (${prevOracleFamily} -> ${nextOracleFamily})`,
    );
  }
  if (hasL2HumanGuardRule(diff.previous) && !hasL2HumanGuardRule(diff.next)) {
    reasons.push("gate-relaxation: L2 human escalation rule removed or weakened");
  }
  if (hasAddedOrBroadenedSkipRule(diff.previous, diff.next, glob)) {
    reasons.push("gate-relaxation: skip rule added or broadened");
  }
  return reasons;
}

export function assessRisk(
  input: RiskAssessmentInput,
  rules: L2RuleSet,
  glob: GlobMatcher,
): RiskAssessment {
  const matchedRuleIds: string[] = [];
  const reasons: string[] = [];

  for (const rule of rules.path_globs) {
    for (const changedPath of input.changedPaths) {
      const normalized = changedPath.replace(/^\/+/, "").replace(/\\/g, "/");
      if (glob.match(rule.pattern, normalized)) {
        matchedRuleIds.push(rule.id);
        reasons.push(`${rule.id}: ${rule.reason} (${changedPath})`);
        break;
      }
    }
  }

  const commands = input.commands ?? [];
  for (const rule of rules.command_patterns) {
    const re = new RegExp(rule.regex, "i");
    for (const command of commands) {
      if (re.test(command)) {
        matchedRuleIds.push(rule.id);
        reasons.push(`${rule.id}: ${rule.reason}`);
        break;
      }
    }
  }

  const changeTypes = input.changeTypes ?? [];
  for (const rule of rules.change_types) {
    if (changeTypes.includes(rule.type)) {
      matchedRuleIds.push(rule.id);
      reasons.push(`${rule.id}: ${rule.reason}`);
    }
  }

  if (input.policyDiff) {
    const relaxations = detectPolicyRelaxation(input.policyDiff, glob);
    if (relaxations.length > 0) {
      matchedRuleIds.push("L2-BUILTIN-GATE-RELAXATION");
      reasons.push(...relaxations);
    }
  }

  const deterministicTier: RiskTier = matchedRuleIds.length > 0 ? "L2" : "L0";
  let finalTier: RiskTier = deterministicTier;

  if (input.modelProposedTier !== undefined) {
    const proposed = input.modelProposedTier;
    switch (proposed) {
      case "L0":
      case "L1":
      case "L2":
        if (TIER_RANK[proposed] > TIER_RANK[deterministicTier]) {
          finalTier = proposed;
        }
        break;
      default:
        assertNever(proposed, "unknown RiskTier");
    }
  }

  return {
    tier: finalTier,
    deterministicTier,
    autoDecisionAllowed: finalTier !== "L2",
    matchedRuleIds,
    reasons,
  };
}
