import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { validateOwlGatePolicy, type OwlGatePolicy } from "../../contracts/index.js";
import type { L2RuleSet } from "../../kernel/classify.js";
import { loadL2RulesFromYaml } from "./l2-rules.js";
import { resolvePackagedAsset } from "./package-asset.js";

export const POLICY_REL_PATH = ".owlgate/policy.yaml";

export interface PolicyFieldIssue {
  readonly path: string;
  readonly keyword: string;
  readonly message: string;
}

export type PolicyLoadResult =
  | {
      readonly ok: true;
      readonly source: "repo" | "default";
      readonly path: string;
      readonly policy: OwlGatePolicy;
    }
  | {
      readonly ok: false;
      readonly source: "repo" | "default";
      readonly path: string;
      readonly error: string;
      readonly issues: readonly PolicyFieldIssue[];
    };

export type HookPolicyResolution =
  | {
      readonly passThrough: false;
      readonly source: "repo" | "default";
      readonly path: string;
      readonly policy: OwlGatePolicy;
    }
  | {
      readonly passThrough: true;
      readonly path: string;
      readonly notifyTitle: string;
      readonly notifyBody: string;
      readonly issues: readonly PolicyFieldIssue[];
    };

function parseAndValidatePolicyFile(
  filePath: string,
  source: "repo" | "default",
): PolicyLoadResult {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      source,
      path: filePath,
      error: `Failed to read policy file ${filePath}: ${msg}`,
      issues: [{ path: "/", keyword: "io", message: msg }],
    };
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      source,
      path: filePath,
      error: `Invalid YAML syntax in ${filePath}: ${msg}`,
      issues: [{ path: "/", keyword: "yaml", message: msg }],
    };
  }

  const checked = validateOwlGatePolicy(parsed);
  if (!checked.ok) {
    const issues: PolicyFieldIssue[] = checked.issues.map((issue) => ({
      path: issue.path,
      keyword: issue.keyword,
      message: issue.message,
    }));
    const summary = issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    return {
      ok: false,
      source,
      path: filePath,
      error: `Invalid policy config in ${filePath}: ${summary}`,
      issues,
    };
  }

  return {
    ok: true,
    source,
    path: filePath,
    policy: checked.value,
  };
}

export function loadPolicy(repoRoot: string): PolicyLoadResult {
  const repoPolicyPath = join(repoRoot, ".owlgate", "policy.yaml");
  if (existsSync(repoPolicyPath)) {
    // Never silently fall back to default.yaml when repo policy exists but is malformed.
    return parseAndValidatePolicyFile(repoPolicyPath, "repo");
  }

  const repoDefault = join(repoRoot, "policy", "default.yaml");
  const packagedDefault = resolvePackagedAsset("policy", "default.yaml");
  const defaultPath = existsSync(repoDefault) ? repoDefault : packagedDefault;
  if (!defaultPath) {
    return {
      ok: false,
      source: "default",
      path: repoDefault,
      error: `Built-in default policy not found (expected policy/default.yaml).`,
      issues: [{ path: "/", keyword: "missing", message: "default policy file not found" }],
    };
  }

  return parseAndValidatePolicyFile(defaultPath, "default");
}

export function resolvePolicyForHook(repoRoot: string): HookPolicyResolution {
  const res = loadPolicy(repoRoot);
  if (res.ok) {
    return {
      passThrough: false,
      source: res.source,
      path: res.path,
      policy: res.policy,
    };
  }
  return {
    passThrough: true,
    path: res.path,
    notifyTitle: "owlgate: 策略配置有误（本次放行）",
    notifyBody: `${res.error}。请修复后运行 \`owlgate policy test\` 验证。`,
    issues: res.issues,
  };
}

export function loadBundledL2Rules(repoRoot: string): L2RuleSet {
  const repoRules = join(repoRoot, "policy", "l2-rules.yaml");
  if (existsSync(repoRules)) {
    return loadL2RulesFromYaml(repoRules);
  }
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  if (packaged) {
    return loadL2RulesFromYaml(packaged);
  }
  return { version: 1, path_globs: [], command_patterns: [], change_types: [] };
}
