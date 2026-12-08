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

const VALID_RISK_CHANGE_TYPES = new Set([
  "schema_change",
  "data_deletion",
  "external_send",
  "secret_file",
  "gate_relaxation",
  "regular",
]);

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
  for (const entry of rules.path_globs) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof entry.id !== "string" ||
      entry.id.trim().length === 0 ||
      typeof entry.pattern !== "string" ||
      entry.pattern.trim().length === 0 ||
      typeof entry.reason !== "string"
    ) {
      throw new Error(`Invalid path_globs entry in L2 rules: ${sourceLabel}`);
    }
    picomatch(entry.pattern, { dot: true, posixSlashes: true });
  }
  for (const entry of rules.command_patterns) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof entry.id !== "string" ||
      entry.id.trim().length === 0 ||
      typeof entry.regex !== "string" ||
      entry.regex.trim().length === 0 ||
      typeof entry.reason !== "string"
    ) {
      throw new Error(`Invalid command_patterns entry in L2 rules: ${sourceLabel}`);
    }
    new RegExp(entry.regex, "i");
  }
  for (const entry of rules.change_types) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof entry.id !== "string" ||
      entry.id.trim().length === 0 ||
      typeof entry.type !== "string" ||
      !VALID_RISK_CHANGE_TYPES.has(entry.type) ||
      typeof entry.reason !== "string"
    ) {
      throw new Error(`Invalid change_types entry in L2 rules: ${sourceLabel}`);
    }
  }
  return rules;
}

export function loadL2RulesFromYaml(filePath: string): L2RuleSet {
  return parseL2RulesYaml(readFileSync(filePath, "utf8"), filePath);
}
