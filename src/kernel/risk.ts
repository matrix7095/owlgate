import type { OwlGatePolicy, PolicyRule } from "../contracts/index.js";
import { assertNever } from "./assert-never.js";
import type { LineStat } from "./git-output.js";
import { normalizeRepoPath } from "./utils.js";

export type RiskTier = "L0" | "L1" | "L2";
export type L2ReviewMode = "block" | "warn";
export type RiskChangeType = "schema_change" | "data_deletion" | "external_send" | "secret_file" | "gate_relaxation" | "regular";
export interface GlobMatcher { match(pattern: string, path: string): boolean; }
export interface L2PathRule {
  readonly id: string;
  readonly pattern: string;
  readonly reason: string;
  readonly review_mode?: L2ReviewMode;
  readonly exclude?: readonly string[];
}
export interface L2CommandRule { readonly id: string; readonly regex: string; readonly reason: string; }
export interface L2ChangeTypeRule { readonly id: string; readonly type: RiskChangeType; readonly reason: string; }
export interface L2RuleSet {
  readonly version: number; readonly path_globs: readonly L2PathRule[];
  readonly command_patterns: readonly L2CommandRule[]; readonly change_types: readonly L2ChangeTypeRule[];
}
export interface PolicyRelaxationInput { readonly previous: OwlGatePolicy; readonly next: OwlGatePolicy; readonly l2RulesRemovedOrWeakened?: boolean; }
export interface RiskAssessmentInput {
  readonly changedPaths: readonly string[]; readonly commands?: readonly string[]; readonly changeTypes?: readonly RiskChangeType[];
  readonly policyDiff?: PolicyRelaxationInput; readonly modelProposedTier?: RiskTier;
}
export interface RiskRuleMatch {
  readonly id: string;
  readonly reason: string;
  readonly matchedPaths: readonly string[];
  readonly reviewMode: L2ReviewMode;
}
export interface RiskAssessment {
  readonly tier: RiskTier;
  readonly deterministicTier: RiskTier;
  readonly autoDecisionAllowed: boolean;
  readonly reviewBlocking: boolean;
  readonly matchedRuleIds: readonly string[];
  readonly reasons: readonly string[];
  readonly matches: readonly RiskRuleMatch[];
  readonly blockingMatches: readonly RiskRuleMatch[];
  readonly warningMatches: readonly RiskRuleMatch[];
}

const TIER_RANK: Readonly<Record<RiskTier, number>> = { L0: 0, L1: 1, L2: 2 };
const FAMILY_STRICTNESS: Readonly<Record<"any" | "prefer_cross" | "require_cross", number>> = { any: 0, prefer_cross: 1, require_cross: 2 };
const INF = Number.POSITIVE_INFINITY;

export const hasL2HumanGuardRule = (policy: OwlGatePolicy): boolean =>
  policy.rules.some((r) => "when" in r && r.when.risk === "L2" && r.then.action === "human"
    && r.when.event === undefined && r.when.paths === undefined && r.when.lines_changed === undefined && r.when.only === undefined);

function parseLinesInterval(expr: string | undefined): readonly [number, number] | null {
  if (expr === undefined) return [0, INF];
  const m = /^(<=|>=|==|<|>)\s*(\d+)$/.exec(expr.trim());
  if (!m) return null;
  const n = Number.parseInt(m[2]!, 10);
  return m[1] === "<" ? [0, n - 1] : m[1] === "<=" ? [0, n] : m[1] === ">" ? [n + 1, INF] : m[1] === ">=" ? [n, INF] : [n, n];
}

function isLinesConditionSubset(prevExpr: string | undefined, nextExpr: string | undefined): boolean {
  if (prevExpr === nextExpr) return true;
  const prev = parseLinesInterval(prevExpr), next = parseLinesInterval(nextExpr);
  return Boolean(prev && next && (next[0] > next[1] || (prev[0] <= next[0] && next[1] <= prev[1])));
}

function matchesSimpleGlobLiteral(pattern: string, literal: string): boolean {
  if (/[[\]{}!]/.test(pattern)) return false;
  let re = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    if (pattern.startsWith("**/", i)) { re += "(?:.*/)?"; i += 2; }
    else if (pattern.startsWith("**", i)) { re += ".*"; i += 1; }
    else if (pattern[i] === "*") re += "[^/]*";
    else if (pattern[i] === "?") re += "[^/]";
    else re += pattern[i]!.replace(/[.+^$|()\\]/g, "\\$&");
  }
  return new RegExp(`${re}$`).test(literal);
}

function isGlobPatternCovered(prevPattern: string, nextPattern: string, glob?: GlobMatcher): boolean {
  if (prevPattern === nextPattern) return true;
  if (nextPattern.includes("..") || /[{}()!|\\]/.test(nextPattern)) return false;
  if (prevPattern === "**") return true;
  if (!/[*?[\]]/.test(nextPattern)) return glob ? glob.match(prevPattern, nextPattern) : matchesSimpleGlobLiteral(prevPattern, nextPattern);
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
  const bw = broader.when, nw = narrower.when;
  return (bw.event === undefined || bw.event === nw.event)
    && (bw.risk === undefined || bw.risk === nw.risk)
    && isLinesConditionSubset(bw.lines_changed, nw.lines_changed)
    && (!bw.only || Boolean(nw.only))
    && (bw.paths === undefined || (nw.paths !== undefined && nw.paths.every((np) => bw.paths!.some((bp) => isGlobPatternCovered(bp, np, glob)))));
}

const isNonSkipGuardPreserved = (prevGuard: PolicyRule, nextGuard: PolicyRule, glob?: GlobMatcher): boolean =>
  prevGuard.then.action !== "skip" && nextGuard.then.action !== "skip"
  && !(prevGuard.then.action === "human" && nextGuard.then.action !== "human")
  && isConditionCovered(nextGuard, prevGuard, glob);

const areRuleConditionsDisjoint = (a: PolicyRule, b: PolicyRule): boolean =>
  "when" in a && "when" in b
  && ((a.when.event !== undefined && b.when.event !== undefined && a.when.event !== b.when.event)
    || (a.when.risk !== undefined && b.when.risk !== undefined && a.when.risk !== b.when.risk));

function hasAddedOrBroadenedSkipRule(previous: OwlGatePolicy, next: OwlGatePolicy, glob?: GlobMatcher): boolean {
  return next.rules.some((nr, ni) => {
    if (nr.then.action !== "skip") return false;
    const nextBeforeNonSkip = next.rules.slice(0, ni).filter((r) => r.then.action !== "skip");
    return !previous.rules.some((pr, pi) =>
      pr.then.action === "skip" && isConditionCovered(pr, nr, glob)
      && previous.rules.slice(0, pi).filter((r) => r.then.action !== "skip" && !areRuleConditionsDisjoint(r, nr))
        .every((pg) => nextBeforeNonSkip.some((ng) => isNonSkipGuardPreserved(pg, ng, glob))));
  });
}

export function detectDelegationRelaxation(previous: OwlGatePolicy, next: OwlGatePolicy, glob?: GlobMatcher): readonly string[] {
  const reasons: string[] = [];
  const prevDel = previous.delegation, nextDel = next.delegation;
  if (prevDel?.enabled === false && nextDel?.enabled !== false) {
    reasons.push("gate-relaxation: delegation.enabled re-enabled over disabled baseline");
  }
  const prevPaths = prevDel?.allowed_paths;
  const nextPaths = nextDel?.allowed_paths;
  if (Array.isArray(prevPaths) && prevPaths.length > 0) {
    if (!Array.isArray(nextPaths) || nextPaths.length === 0) {
      reasons.push("gate-relaxation: delegation.allowed_paths removed or emptied");
    } else if (nextPaths.some((np) => !prevPaths.some((bp) => isGlobPatternCovered(bp, np, glob)))) {
      reasons.push("gate-relaxation: delegation.allowed_paths broadened beyond baseline");
    }
  }
  return reasons;
}

export function detectRubricRelaxation(previous: OwlGatePolicy, next: OwlGatePolicy, glob?: GlobMatcher): readonly string[] {
  const reasons: string[] = [];
  const prevItems = previous.rubrics?.items;
  if (!prevItems) return reasons;
  const nextItems = next.rubrics?.items ?? {};
  for (const [id, prevEntry] of Object.entries(prevItems)) {
    if (!prevEntry || prevEntry.enforcement !== "blocking") continue;
    const nextEntry = nextItems[id];
    const nextEnforcement = nextEntry?.enforcement ?? "default";
    if (nextEnforcement !== "blocking") {
      reasons.push(`gate-relaxation: blocking rubric weakened (${id}: blocking -> ${nextEnforcement})`);
      continue;
    }
    const prevPaths = prevEntry.paths && prevEntry.paths.length > 0 ? prevEntry.paths : ["**/*"];
    const nextPaths = nextEntry?.paths && nextEntry.paths.length > 0 ? nextEntry.paths : ["**/*"];
    const coversAll = prevPaths.every((pp) => nextPaths.some((np) => isGlobPatternCovered(np, pp, glob)));
    if (!coversAll) {
      reasons.push(`gate-relaxation: blocking rubric paths narrowed (${id})`);
    }
  }
  return reasons;
}

export function detectReviewGeneratedPathsRelaxation(previous: OwlGatePolicy, next: OwlGatePolicy, glob?: GlobMatcher): readonly string[] {
  const prevPaths = previous.review?.generated_paths ?? [];
  const nextPaths = next.review?.generated_paths ?? [];
  if (nextPaths.length === 0) return [];
  const broadened = nextPaths.filter((np) => !prevPaths.some((pp) => isGlobPatternCovered(pp, np, glob)));
  return broadened.length > 0 ? [`gate-relaxation: review.generated_paths added or broadened (${broadened.join(", ")})`] : [];
}

export function detectPolicyRelaxation(diff: PolicyRelaxationInput, glob?: GlobMatcher): readonly string[] {
  const reasons: string[] = [];
  if (diff.l2RulesRemovedOrWeakened) reasons.push("gate-relaxation: L2 rules removed or weakened");
  for (const [role, prevFam, nextFam] of [
    ["reviewer", diff.previous.cross_family?.reviewer ?? "prefer_cross", diff.next.cross_family?.reviewer ?? "prefer_cross"],
    ["oracle", diff.previous.cross_family?.oracle ?? "prefer_cross", diff.next.cross_family?.oracle ?? "prefer_cross"],
  ] as const) {
    if (FAMILY_STRICTNESS[nextFam] < FAMILY_STRICTNESS[prevFam]) reasons.push(`gate-relaxation: cross_family.${role} weakened (${prevFam} -> ${nextFam})`);
  }
  if (hasL2HumanGuardRule(diff.previous) && !hasL2HumanGuardRule(diff.next)) reasons.push("gate-relaxation: L2 human escalation rule removed or weakened");
  if (hasAddedOrBroadenedSkipRule(diff.previous, diff.next, glob)) reasons.push("gate-relaxation: skip rule added or broadened");
  if (diff.previous.oracle?.require_plan_for?.some(path => !diff.next.oracle?.require_plan_for?.includes(path))) {
    reasons.push("gate-relaxation: oracle.require_plan_for removed or narrowed");
  }
  reasons.push(...detectDelegationRelaxation(diff.previous, diff.next, glob));
  reasons.push(...detectRubricRelaxation(diff.previous, diff.next, glob));
  reasons.push(...detectReviewGeneratedPathsRelaxation(diff.previous, diff.next, glob));
  return reasons;
}

const MAX_CMD_REGEX_CACHE = 64, cmdRegexCache = new Map<string, RegExp>();
function getCompiledCommandRegex(pattern: string): RegExp {
  let re = cmdRegexCache.get(pattern);
  if (!re) {
    re = new RegExp(pattern, "i");
    if (cmdRegexCache.size >= MAX_CMD_REGEX_CACHE) { const k = cmdRegexCache.keys().next().value; if (k !== undefined) cmdRegexCache.delete(k); }
    cmdRegexCache.set(pattern, re);
  }
  return re;
}

const isPolicyRelaxationPath = (p: string): boolean =>
  p === ".owlgate/policy.yaml"
  || p.startsWith(".owlgate/policy.yaml.")
  || p === "policy/l2-rules.yaml"
  || p === "policy/default.yaml";

export function collectUniqueMatchedPaths(matches: readonly Pick<RiskRuleMatch, "matchedPaths">[]): readonly string[] {
  const out: string[] = [], seen = new Set<string>();
  for (const m of matches) {
    for (const p of m.matchedPaths) {
      if (p && !seen.has(p)) { seen.add(p); out.push(p); }
    }
  }
  return out;
}

export function formatRiskRuleMatchInline(m: RiskRuleMatch): string {
  const files = m.matchedPaths.length > 0 ? ` (${m.matchedPaths.join(", ")})` : "";
  return `${m.id}: ${m.reason}${files}`;
}

export function formatRiskMatchesInline(matches: readonly RiskRuleMatch[]): string {
  return matches.map(formatRiskRuleMatchInline).join("; ");
}

export function formatRiskMatchesCompact(matches: readonly RiskRuleMatch[]): string {
  return matches
    .map((m) => (m.matchedPaths.length > 0 ? `${m.id} (${m.matchedPaths.join(", ")})` : `${m.id}: ${m.reason}`))
    .join("; ");
}

/** A rename touches both paths for risk, but contributes only one file to line counts and ordinary policy rules. */
export function assessFileRisk(files: readonly LineStat[], rules: L2RuleSet, glob: GlobMatcher, policyDiff?: PolicyRelaxationInput): RiskAssessment {
  const changedPaths = files.flatMap(({ path, sourcePath }) => sourcePath ? [sourcePath, path] : path);
  return assessRisk({ changedPaths, ...(policyDiff ? { policyDiff } : {}) }, rules, glob);
}

export function assessRisk(input: RiskAssessmentInput, rules: L2RuleSet, glob: GlobMatcher): RiskAssessment {
  const matchedRuleIds: string[] = [], reasons: string[] = [], matches: RiskRuleMatch[] = [];
  const normalizedPaths: string[] = [], seenPaths = new Set<string>();
  for (const rawPath of input.changedPaths) {
    const norm = normalizeRepoPath(rawPath);
    if (norm && !seenPaths.has(norm)) { seenPaths.add(norm); normalizedPaths.push(norm); }
  }
  for (const r of rules.path_globs) {
    const hits = normalizedPaths.filter(
      (p) => glob.match(r.pattern, p) && !(r.exclude?.some((ex) => glob.match(ex, p))),
    );
    if (hits.length > 0) {
      const reviewMode: L2ReviewMode = r.review_mode ?? "block";
      matchedRuleIds.push(r.id);
      reasons.push(`${r.id}: ${r.reason} (${hits.join(", ")})`);
      matches.push({ id: r.id, reason: r.reason, matchedPaths: hits, reviewMode });
    }
  }
  const commands = input.commands ?? [];
  if (commands.length > 0) {
    for (const r of rules.command_patterns) {
      const re = getCompiledCommandRegex(r.regex);
      if (commands.some((c) => re.test(c))) {
        matchedRuleIds.push(r.id);
        reasons.push(`${r.id}: ${r.reason}`);
        matches.push({ id: r.id, reason: r.reason, matchedPaths: [], reviewMode: "block" });
      }
    }
  }
  const changeTypes = input.changeTypes ?? [];
  for (const r of rules.change_types) {
    if (changeTypes.includes(r.type)) {
      matchedRuleIds.push(r.id);
      reasons.push(`${r.id}: ${r.reason}`);
      matches.push({ id: r.id, reason: r.reason, matchedPaths: [], reviewMode: "block" });
    }
  }
  if (input.policyDiff) {
    const relaxations = detectPolicyRelaxation(input.policyDiff, glob);
    if (relaxations.length > 0) {
      const policyPaths = normalizedPaths.filter(isPolicyRelaxationPath);
      matchedRuleIds.push("L2-BUILTIN-GATE-RELAXATION");
      reasons.push(...relaxations);
      matches.push({
        id: "L2-BUILTIN-GATE-RELAXATION",
        reason: relaxations.join("; "),
        matchedPaths: policyPaths,
        reviewMode: "block",
      });
    }
  }
  const deterministicTier: RiskTier = matchedRuleIds.length > 0 ? "L2" : "L0";
  let tier: RiskTier = deterministicTier;
  if (input.modelProposedTier !== undefined) {
    const p = input.modelProposedTier;
    if (p === "L0" || p === "L1" || p === "L2") { if (TIER_RANK[p] > TIER_RANK[deterministicTier]) tier = p; }
    else assertNever(p, "unknown RiskTier");
  }
  const blockingMatches = matches.filter((m) => m.reviewMode === "block");
  const warningMatches = matches.filter((m) => m.reviewMode === "warn");
  const reviewBlocking = blockingMatches.length > 0 || (tier === "L2" && matches.length === 0);
  return {
    tier,
    deterministicTier,
    autoDecisionAllowed: tier !== "L2",
    reviewBlocking,
    matchedRuleIds,
    reasons,
    matches,
    blockingMatches,
    warningMatches,
  };
}
