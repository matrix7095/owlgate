import { readFileSync } from "node:fs";
import picomatch from "picomatch";
import { parse as parseYaml } from "yaml";
import type { GlobMatcher, L2RuleSet } from "../../kernel/risk.js";

export class PicomatchGlobMatcher implements GlobMatcher {
  match(pattern: string, path: string): boolean {
    const isMatch = picomatch(pattern, { dot: true, posixSlashes: true });
    return isMatch(path);
  }
}

export function parseL2RulesYaml(raw: string, sourceLabel: string): L2RuleSet {
  const parsed = parseYaml(raw) as unknown;
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1
  ) {
    throw new Error(`Invalid L2 rules file (expected version: 1): ${sourceLabel}`);
  }
  const rules = parsed as L2RuleSet;
  if (
    !Array.isArray(rules.path_globs) ||
    !Array.isArray(rules.command_patterns) ||
    !Array.isArray(rules.change_types)
  ) {
    throw new Error(`L2 rules file missing required sections: ${sourceLabel}`);
  }
  return rules;
}

export function loadL2RulesFromYaml(filePath: string): L2RuleSet {
  return parseL2RulesYaml(readFileSync(filePath, "utf8"), filePath);
}
