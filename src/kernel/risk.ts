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

const TIER_RANK: Readonly<Record<RiskTier, number>> = { L0: 0, L1: 1, L2: 2 };
const FAMILY_STRICTNESS: Readonly<Record<"any" | "prefer_cross" | "require_cross", number>> = {
  any: 0,
  prefer_cross: 1,
  require_cross: 2,
};

export function hasL2HumanGuardRule(policy: OwlGatePolicy): boolean {
  return policy.rules.some(
    (r) =>
      "when" in r &&
      r.when.risk === "L2" &&
      r.then.action === "human" &&
      r.when.event === undefined &&
      r.when.paths === undefined &&
      r.when.lines_changed === undefined &&
      r.when.only === undefined,
  );
}

const INF = Number.POSITIVE_INFINITY;
function parseLinesInterval(expr: string | undefined): readonly [number, number] | null {
  if (expr === undefined) return [0, INF];
  const m = /^(<=|>=|==|<|>)\s*(\d+)$/.exec(expr.trim());
  if (!m) return null;
  const n = Number.parseInt(m[2]!, 10);
  if (m[1] === "<") return [0, n - 1];
  if (m[1] === "<=") return [0, n];
  if (m[1] === ">") return [n + 1, INF];
  if (m[1] === ">=") return [n, INF];
  return [n, n];
}

function isLinesConditionSubset(prevExpr: string | undefined, nextExpr: string | undefined): boolean {
  if (prevExpr === nextExpr) return true;
  const prev = parseLinesInterval(prevExpr);
  const next = parseLinesInterval(nextExpr);
  return Boolean(prev && next && (next[0] > next[1] || (prev[0] <= next[0] && next[1] <= prev[1])));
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
    } else if (pattern[i] === "*") re += "[^/]*";
    else if (pattern[i] === "?") re += "[^/]";
    else re += pattern[i]!.replace(/[.+^$|()\\]/g, "\\$&");
  }
  return new RegExp(`${re}$`).test(literal);
}

function isGlobPatternCovered(prevPattern: string, nextPattern: string, glob?: GlobMatcher): boolean {
  if (prevPattern === nextPattern) return true;
  if (nextPattern.includes("..") || /[{}()!|\\]/.test(nextPattern)) return false;
  if (prevPattern === "**") return true;
  if (!/[*?[\]]/.test(nextPattern)) {
    return glob ? glob.match(prevPattern, nextPattern) : matchesSimpleGlobLiteral(prevPattern, nextPattern);
  }
  if (prevPattern.endsWith("/**")) {
    const prefix = prevPattern.slice(0, -2);
    if (!/[*?[\]{}()!|\\]/.test(prefix) && nextPattern.startsWith(prefix)) return true;
  }
  if (prevPattern.startsWith("**/*")) {
    const ext = prevPattern.slice(4);
    if (ext.length > 0 && !/[*?[\]{}()!|\\/]/.test(ext) && nextPattern.endsWith(ext)) return true;
  }
  return false;
}

function isConditionCovered(broader: PolicyRule, narrower: PolicyRule, glob?: GlobMatcher): boolean {
  if ("default" in broader) return true;
  if (!("when" in broader) || !("when" in narrower)) return false;
  const bw = broader.when;
  const nw = narrower.when;
  return (
    (bw.event === undefined || bw.event === nw.event) &&
    (bw.risk === undefined || bw.risk === nw.risk) &&
    isLinesConditionSubset(bw.lines_changed, nw.lines_changed) &&
    (!bw.only || Boolean(nw.only)) &&
    (bw.paths === undefined ||
      (nw.paths !== undefined && nw.paths.every((np) => bw.paths!.some((bp) => isGlobPatternCovered(bp, np, glob)))))
  );
}

const isNonSkipGuardPreserved = (prevGuard: PolicyRule, nextGuard: PolicyRule, glob?: GlobMatcher): boolean =>
  prevGuard.then.action !== "skip" &&
  nextGuard.then.action !== "skip" &&
  !(prevGuard.then.action === "human" && nextGuard.then.action !== "human") &&
  isConditionCovered(nextGuard, prevGuard, glob);

const areRuleConditionsDisjoint = (a: PolicyRule, b: PolicyRule): boolean =>
  "when" in a &&
  "when" in b &&
  ((a.when.event !== undefined && b.when.event !== undefined && a.when.event !== b.when.event) ||
    (a.when.risk !== undefined && b.when.risk !== undefined && a.when.risk !== b.when.risk));

function hasAddedOrBroadenedSkipRule(previous: OwlGatePolicy, next: OwlGatePolicy, glob?: GlobMatcher): boolean {
  return next.rules.some((nr, ni) => {
    if (nr.then.action !== "skip") return false;
    const nextBeforeNonSkip = next.rules.slice(0, ni).filter((r) => r.then.action !== "skip");
    return !previous.rules.some(
      (pr, pi) =>
        pr.then.action === "skip" &&
        isConditionCovered(pr, nr, glob) &&
        previous.rules
          .slice(0, pi)
          .filter((r) => r.then.action !== "skip" && !areRuleConditionsDisjoint(r, nr))
          .every((pg) => nextBeforeNonSkip.some((ng) => isNonSkipGuardPreserved(pg, ng, glob))),
    );
  });
}

export function detectPolicyRelaxation(diff: PolicyRelaxationInput, glob?: GlobMatcher): readonly string[] {
  const reasons: string[] = [];
  if (diff.l2RulesRemovedOrWeakened) reasons.push("gate-relaxation: L2 rules removed or weakened");
  if ((diff.previous.enforce ?? true) && !(diff.next.enforce ?? true)) {
    reasons.push("gate-relaxation: enforce disabled (true -> false)");
  }
  const familyChecks = [
    [
      "reviewer",
      diff.previous.cross_family?.reviewer ?? diff.previous.review?.reviewer_family ?? "prefer_cross",
      diff.next.cross_family?.reviewer ?? diff.next.review?.reviewer_family ?? "prefer_cross",
    ],
    ["oracle", diff.previous.cross_family?.oracle ?? "prefer_cross", diff.next.cross_family?.oracle ?? "prefer_cross"],
  ] as const;
  for (const [role, prevFam, nextFam] of familyChecks) {
    if (FAMILY_STRICTNESS[nextFam] < FAMILY_STRICTNESS[prevFam]) {
      reasons.push(`gate-relaxation: cross_family.${role} weakened (${prevFam} -> ${nextFam})`);
    }
  }
  if (hasL2HumanGuardRule(diff.previous) && !hasL2HumanGuardRule(diff.next)) {
    reasons.push("gate-relaxation: L2 human escalation rule removed or weakened");
  }
  if (hasAddedOrBroadenedSkipRule(diff.previous, diff.next, glob)) {
    reasons.push("gate-relaxation: skip rule added or broadened");
  }
  return reasons;
}

export function assessRisk(input: RiskAssessmentInput, rules: L2RuleSet, glob: GlobMatcher): RiskAssessment {
  const matchedRuleIds: string[] = [];
  const reasons: string[] = [];

  for (const rule of rules.path_globs) {
    const hit = input.changedPaths.find((p) => glob.match(rule.pattern, p.replace(/^\/+/, "").replace(/\\/g, "/")));
    if (hit) {
      matchedRuleIds.push(rule.id);
      reasons.push(`${rule.id}: ${rule.reason} (${hit})`);
    }
  }
  const commands = input.commands ?? [];
  for (const rule of rules.command_patterns) {
    const re = new RegExp(rule.regex, "i");
    if (commands.some((c) => re.test(c))) {
      matchedRuleIds.push(rule.id);
      reasons.push(`${rule.id}: ${rule.reason}`);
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
  let tier: RiskTier = deterministicTier;
  if (input.modelProposedTier !== undefined) {
    const proposed = input.modelProposedTier;
    if (proposed === "L0" || proposed === "L1" || proposed === "L2") {
      if (TIER_RANK[proposed] > TIER_RANK[deterministicTier]) tier = proposed;
    } else {
      assertNever(proposed, "unknown RiskTier");
    }
  }
  return { tier, deterministicTier, autoDecisionAllowed: tier !== "L2", matchedRuleIds, reasons };
}
