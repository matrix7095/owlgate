import { existsSync } from "node:fs";
import { join } from "node:path";
import type { L2RuleSet } from "../../kernel/risk.js";
import { cloneL2RuleSet, loadL2RulesFromYaml, parseL2RulesYaml } from "./l2-rules.js";
import { getEmbeddedPackagedAssets, resolvePackagedAsset } from "./package-asset.js";

type PathRule = L2RuleSet["path_globs"][number];
const freezePath = (r: PathRule): PathRule => Object.freeze({ ...r, ...(r.exclude ? { exclude: Object.freeze([...r.exclude]) } : {}) });
const isWarning = (r: PathRule): boolean => r.review_mode === "warn";

/** The baseline and then the extra items that have a new key. */
function addNew<T>(baseline: readonly T[], extra: readonly T[], keyOf: (item: T) => string): readonly T[] {
  const byKey = new Map(baseline.map((item) => [keyOf(item), item]));
  for (const item of extra) if (!byKey.has(keyOf(item))) byKey.set(keyOf(item), item);
  return [...baseline, ...[...byKey.values()].filter((item) => !baseline.includes(item))];
}

/** A repository can add rules and turn a warning into a block. It can never weaken a rule of the baseline. */
export function mergeL2RuleSetsMonotonic(baseline: L2RuleSet, extra: L2RuleSet): L2RuleSet {
  const keyOf = (r: PathRule) => `${r.id}\0${r.pattern}`, blocking = new Set(extra.path_globs.filter((r) => !isWarning(r)).map(keyOf));
  const tighten = (r: PathRule): PathRule => freezePath(isWarning(r) && blocking.has(keyOf(r)) ? { ...r, review_mode: "block" } : r);
  return {
    version: 1,
    path_globs: addNew(baseline.path_globs, extra.path_globs, keyOf).map(tighten),
    command_patterns: addNew(baseline.command_patterns, extra.command_patterns, (r) => `${r.id}\0${r.regex}`),
    change_types: addNew(baseline.change_types, extra.change_types, (r) => `${r.id}\0${r.type}`),
  };
}

let embeddedBaseline: L2RuleSet | null = null;

export function loadTrustedBaselineL2Rules(): L2RuleSet {
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  if (packaged) return loadL2RulesFromYaml(packaged);
  if (embeddedBaseline) return cloneL2RuleSet(embeddedBaseline);
  const embedded = getEmbeddedPackagedAssets()["policy/l2-rules.yaml"];
  if (embedded) return cloneL2RuleSet((embeddedBaseline = parseL2RulesYaml(embedded, "<embedded:policy/l2-rules.yaml>")));
  throw new Error("Trusted baseline policy/l2-rules.yaml is missing from both package and embedded assets.");
}

export function loadBundledL2Rules(repoRoot?: string): L2RuleSet {
  const baseline = loadTrustedBaselineL2Rules();
  if (!repoRoot) return baseline;
  const repoRules = join(repoRoot, "policy", "l2-rules.yaml");
  if (!existsSync(repoRules)) return baseline;
  return mergeL2RuleSetsMonotonic(baseline, loadL2RulesFromYaml(repoRules));
}
