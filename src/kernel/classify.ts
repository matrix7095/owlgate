import type { OwlGateConfig } from "../contracts/index.js";
import { assertNever } from "./assert-never.js";
import type { GlobMatcher, PresetName, RiskTier } from "./ports.js";

export type ChangeType =
  | "schema_change"
  | "data_deletion"
  | "external_send"
  | "secret_file"
  | "gate_relaxation"
  | "regular";

export interface L2RuleSet {
  readonly version: 1;
  readonly path_globs: readonly {
    readonly id: string;
    readonly pattern: string;
    readonly reason: string;
  }[];
  readonly command_patterns: readonly {
    readonly id: string;
    readonly regex: string;
    readonly reason: string;
  }[];
  readonly change_types: readonly {
    readonly id: string;
    readonly type: Exclude<ChangeType, "regular">;
    readonly reason: string;
  }[];
}

export interface ConfigRelaxationInput {
  readonly previous: OwlGateConfig;
  readonly next: OwlGateConfig;
  readonly l2RulesRemovedOrWeakened?: boolean;
  readonly authorSessionAllowedAsReviewer?: boolean;
  readonly checksDowngradedToWarn?: boolean;
}

export interface ClassificationInput {
  readonly changedPaths: readonly string[];
  readonly commands: readonly string[];
  readonly changeTypes: readonly ChangeType[];
  readonly configDiff?: ConfigRelaxationInput;
  readonly modelProposedTier?: RiskTier;
}

export interface ClassificationResult {
  readonly tier: RiskTier;
  readonly deterministicTier: RiskTier;
  readonly autoDecisionAllowed: boolean;
  readonly matchedRuleIds: readonly string[];
  readonly reasons: readonly string[];
}

const PRESET_STRICTNESS: Readonly<Record<PresetName, number>> = {
  "lightweight-gate": 1,
  "afk-autopilot": 2,
  "balanced-overnight": 3,
  "strict-guard": 4,
};

const TIER_RANK: Readonly<Record<RiskTier, number>> = {
  L0: 0,
  L1: 1,
  L2: 2,
};

export function detectGateRelaxation(diff: ConfigRelaxationInput): readonly string[] {
  const reasons: string[] = [];
  if (diff.l2RulesRemovedOrWeakened) {
    reasons.push("gate-relaxation: L2 rules removed or weakened");
  }
  if (diff.authorSessionAllowedAsReviewer) {
    reasons.push("gate-relaxation: author session added to reviewer allowlist");
  }
  if (diff.checksDowngradedToWarn) {
    reasons.push("gate-relaxation: blocking check downgraded to warning");
  }
  if (diff.next.limits.maxQaRounds > diff.previous.limits.maxQaRounds) {
    reasons.push("gate-relaxation: maxQaRounds increased");
  }
  if (diff.next.limits.maxExtendedRounds > diff.previous.limits.maxExtendedRounds) {
    reasons.push("gate-relaxation: maxExtendedRounds increased");
  }
  if (diff.next.limits.maxWaiveFollowUps > diff.previous.limits.maxWaiveFollowUps) {
    reasons.push("gate-relaxation: maxWaiveFollowUps increased");
  }
  if (diff.next.limits.diffReviewMaxLines > diff.previous.limits.diffReviewMaxLines) {
    reasons.push("gate-relaxation: diffReviewMaxLines increased");
  }
  const prevCommands = new Set(diff.previous.preflight.commands);
  const nextCommands = new Set(diff.next.preflight.commands);
  for (const cmd of prevCommands) {
    if (!nextCommands.has(cmd)) {
      reasons.push(`gate-relaxation: preflight command removed (${cmd})`);
    }
  }
  if (PRESET_STRICTNESS[diff.next.preset] < PRESET_STRICTNESS[diff.previous.preset]) {
    reasons.push(
      `gate-relaxation: preset weakened (${diff.previous.preset} -> ${diff.next.preset})`,
    );
  }
  return reasons;
}

export function classifyRisk(
  input: ClassificationInput,
  rules: L2RuleSet,
  glob: GlobMatcher,
): ClassificationResult {
  const matchedRuleIds: string[] = [];
  const reasons: string[] = [];

  for (const rule of rules.path_globs) {
    for (const changedPath of input.changedPaths) {
      const normalized = changedPath.replace(/^\/+/, "");
      if (glob.match(rule.pattern, normalized)) {
        matchedRuleIds.push(rule.id);
        reasons.push(`${rule.id}: ${rule.reason} (${changedPath})`);
        break;
      }
    }
  }

  for (const rule of rules.command_patterns) {
    const re = new RegExp(rule.regex, "i");
    for (const command of input.commands) {
      if (re.test(command)) {
        matchedRuleIds.push(rule.id);
        reasons.push(`${rule.id}: ${rule.reason}`);
        break;
      }
    }
  }

  for (const rule of rules.change_types) {
    if (input.changeTypes.includes(rule.type)) {
      matchedRuleIds.push(rule.id);
      reasons.push(`${rule.id}: ${rule.reason}`);
    }
  }

  if (input.configDiff) {
    const relaxations = detectGateRelaxation(input.configDiff);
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
