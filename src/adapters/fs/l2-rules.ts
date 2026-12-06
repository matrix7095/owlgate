import { readFileSync } from "node:fs";
import picomatch from "picomatch";
import { parse as parseYaml } from "yaml";
import type { L2RuleSet } from "../../kernel/classify.js";
import type { GlobMatcher } from "../../kernel/ports.js";

export class PicomatchGlobMatcher implements GlobMatcher {
  match(pattern: string, path: string): boolean {
    const isMatch = picomatch(pattern, { dot: true, posixSlashes: true });
    return isMatch(path);
  }
}

export function loadL2RulesFromYaml(filePath: string): L2RuleSet {
  const raw = readFileSync(filePath, "utf8");
  const parsed = parseYaml(raw) as unknown;
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1
  ) {
    throw new Error(`Invalid L2 rules file (expected version: 1): ${filePath}`);
  }
  const rules = parsed as L2RuleSet;
  if (
    !Array.isArray(rules.path_globs) ||
    !Array.isArray(rules.command_patterns) ||
    !Array.isArray(rules.change_types)
  ) {
    throw new Error(`L2 rules file missing required sections: ${filePath}`);
  }
  return rules;
}
