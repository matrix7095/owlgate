import { readFileSync, statSync } from "node:fs";
import picomatch from "picomatch";
import { parse as parseYaml } from "yaml";
import type { GlobMatcher, L2RuleSet } from "../../kernel/risk.js";

const MAX_COMPILED_GLOBS = 2048, MAX_L2_FILE_CACHE = 64;
const COMPILED_GLOB_CACHE = new Map<string, (path: string) => boolean>();
const L2_FILE_CACHE = new Map<string, { readonly size: number; readonly mtimeMs: number; readonly rules: L2RuleSet }>();

function compileGlob(pattern: string): (path: string) => boolean {
  let fn = COMPILED_GLOB_CACHE.get(pattern);
  if (!fn) {
    fn = picomatch(pattern, { dot: true, posixSlashes: true });
    if (COMPILED_GLOB_CACHE.size >= MAX_COMPILED_GLOBS) COMPILED_GLOB_CACHE.delete(COMPILED_GLOB_CACHE.keys().next().value!);
    COMPILED_GLOB_CACHE.set(pattern, fn);
  }
  return fn;
}

export class PicomatchGlobMatcher implements GlobMatcher {
  match(pattern: string, path: string): boolean { return compileGlob(pattern)(path); }
}
export const cloneL2RuleSet = (r: L2RuleSet): L2RuleSet => ({
  version: 1,
  path_globs: r.path_globs.map((g) => Object.freeze({
    ...g,
    ...(g.exclude ? { exclude: Object.freeze([...g.exclude]) } : {}),
  })),
  command_patterns: [...r.command_patterns],
  change_types: [...r.change_types],
});

const VALID_TYPES = new Set(["schema_change", "data_deletion", "external_send", "secret_file", "gate_relaxation", "regular"]);
const VALID_REVIEW_MODES = new Set(["block", "warn"]);
const nonEmptyStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export function parseL2RulesYaml(raw: string, sourceLabel: string): L2RuleSet {
  const parsed = parseYaml(raw) as unknown;
  if (typeof parsed !== "object" || parsed === null || (parsed as { version?: unknown }).version !== 1) {
    throw new Error(`Invalid L2 rules file (expected version: 1): ${sourceLabel}`);
  }
  const rules = parsed as L2RuleSet;
  if (!Array.isArray(rules.path_globs) || !Array.isArray(rules.command_patterns) || !Array.isArray(rules.change_types)) {
    throw new Error(`L2 rules file missing required sections: ${sourceLabel}`);
  }
  const check = (
    section: string, entries: readonly unknown[], key: string, extra: (val: string, entry: Record<string, unknown>) => void,
  ): void => {
    for (const rawEntry of entries) {
      const e = rawEntry as Record<string, unknown> | null;
      if (!e || typeof e !== "object" || !nonEmptyStr(e["id"]) || !nonEmptyStr(e[key]) || typeof e["reason"] !== "string") {
        throw new Error(`Invalid ${section} entry in L2 rules: ${sourceLabel}`);
      }
      extra(e[key], e);
      Object.freeze(e);
    }
  };
  check("path_globs", rules.path_globs, "pattern", (p, e) => {
    compileGlob(p);
    if (e["review_mode"] !== undefined && (typeof e["review_mode"] !== "string" || !VALID_REVIEW_MODES.has(e["review_mode"]))) {
      throw new Error(`Invalid path_globs review_mode in L2 rules (expected "block" or "warn"): ${sourceLabel}`);
    }
    if (e["exclude"] !== undefined) {
      if (!Array.isArray(e["exclude"]) || !e["exclude"].every(nonEmptyStr)) {
        throw new Error(`Invalid path_globs exclude in L2 rules (expected non-empty string array): ${sourceLabel}`);
      }
      for (const ex of e["exclude"]) compileGlob(ex);
      Object.freeze(e["exclude"]);
    }
  });
  check("command_patterns", rules.command_patterns, "regex", (r) => new RegExp(r, "i"));
  check("change_types", rules.change_types, "type", (t) => {
    if (!VALID_TYPES.has(t)) throw new Error(`Invalid change_types entry in L2 rules: ${sourceLabel}`);
  });
  return cloneL2RuleSet(rules);
}

export function loadL2RulesFromYaml(filePath: string): L2RuleSet {
  const st = statSync(filePath);
  const cached = L2_FILE_CACHE.get(filePath);
  if (cached && cached.size === st.size && cached.mtimeMs === st.mtimeMs) return cloneL2RuleSet(cached.rules);
  const rules = parseL2RulesYaml(readFileSync(filePath, "utf8"), filePath);
  if (L2_FILE_CACHE.size >= MAX_L2_FILE_CACHE) L2_FILE_CACHE.delete(L2_FILE_CACHE.keys().next().value!);
  L2_FILE_CACHE.set(filePath, { size: st.size, mtimeMs: st.mtimeMs, rules });
  return cloneL2RuleSet(rules);
}
