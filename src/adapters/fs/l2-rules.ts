import { readFileSync } from "node:fs";
import picomatch from "picomatch";
import { parse as parseYaml } from "yaml";
import type { GlobMatcher, L2RuleSet } from "../../kernel/risk.js";

export class PicomatchGlobMatcher implements GlobMatcher {
  match(pattern: string, path: string): boolean {
    return picomatch(pattern, { dot: true, posixSlashes: true })(path);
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
const nonEmptyStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export function parseL2RulesYaml(raw: string, sourceLabel: string): L2RuleSet {
  const parsed = parseYaml(raw) as unknown;
  if (typeof parsed !== "object" || parsed === null || (parsed as { version?: unknown }).version !== 1) {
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
  const check = (
    section: string,
    entries: readonly unknown[],
    key: string,
    extra: (val: string) => void,
  ): void => {
    for (const rawEntry of entries) {
      const e = rawEntry as Record<string, unknown> | null;
      if (
        !e ||
        typeof e !== "object" ||
        !nonEmptyStr(e["id"]) ||
        !nonEmptyStr(e[key]) ||
        typeof e["reason"] !== "string"
      ) {
        throw new Error(`Invalid ${section} entry in L2 rules: ${sourceLabel}`);
      }
      extra(e[key]);
    }
  };
  check("path_globs", rules.path_globs, "pattern", (p) => picomatch(p, { dot: true, posixSlashes: true }));
  check("command_patterns", rules.command_patterns, "regex", (r) => new RegExp(r, "i"));
  check("change_types", rules.change_types, "type", (t) => {
    if (!VALID_RISK_CHANGE_TYPES.has(t)) throw new Error(`Invalid change_types entry in L2 rules: ${sourceLabel}`);
  });
  return rules;
}

export const loadL2RulesFromYaml = (filePath: string): L2RuleSet =>
  parseL2RulesYaml(readFileSync(filePath, "utf8"), filePath);
