import type { OwlGatePolicy } from "../contracts/index.js";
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
    (rule) => "when" in rule && rule.when.risk === "L2" && rule.then.action === "human",
  );
}

export function detectPolicyRelaxation(diff: PolicyRelaxationInput): readonly string[] {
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
    const relaxations = detectPolicyRelaxation(input.policyDiff);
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
