import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix, resolve, win32 } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  validateOwlGatePolicy,
  validateOwlGatePolicyOverlay,
  type ContractValidationIssue,
  type OwlGatePolicy,
  type OwlGatePolicyOverlay,
} from "../../contracts/index.js";
import { resolveCrossFamilyConfig } from "../../kernel/policy.js";
import { detectPolicyRelaxation, hasL2HumanGuardRule, type L2RuleSet } from "../../kernel/risk.js";
import { resolvePrimaryRepoRoot } from "../git/index.js";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "./l2-rules.js";
import { resolvePackagedAsset } from "./package-asset.js";

declare const __OWLGATE_EMBEDDED_DEFAULT_POLICY__: string | undefined;

export const POLICY_REL_PATH = ".owlgate/policy.yaml";
export const EMBEDDED_DEFAULT_POLICY_PATH = "<embedded:policy/default.yaml>";

function sameFsPath(a: string, b: string): boolean {
  const canon = (p: string): string => {
    try {
      return realpathSync.native(p);
    } catch {
      return resolve(p);
    }
  };
  const ra = canon(a);
  const rb = canon(b);
  return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

/**
 * Resolve the effective checkout root for working-tree repository policy operations:
 * own `<repoRoot>/.owlgate/policy.yaml` always wins; otherwise a linked git worktree
 * with a confirmed primary checkout targets `<primary>` so project Settings and CLI
 * repo-scoped reads/writes share one canonical file.
 */
export function resolveEffectiveRepoPolicyRoot(repoRoot: string): string {
  if (existsSync(join(repoRoot, POLICY_REL_PATH))) return repoRoot;
  const primary = resolvePrimaryRepoRoot(repoRoot);
  if (primary) return primary;
  return repoRoot;
}

export function resolveEffectiveRepoPolicyPath(repoRoot: string): string {
  return join(resolveEffectiveRepoPolicyRoot(repoRoot), POLICY_REL_PATH);
}

export function getEmbeddedDefaultPolicyRaw(): string | null {
  return typeof __OWLGATE_EMBEDDED_DEFAULT_POLICY__ === "string"
    ? __OWLGATE_EMBEDDED_DEFAULT_POLICY__
    : null;
}
export type PolicyLayerSource = "default" | "global" | "repo";
export interface PolicyLayers { readonly global?: string; readonly repo?: string }
export interface PolicyLayerRawOverride {
  readonly raw: string;
  readonly path: string;
}
export interface LoadPolicyOptions {
  readonly globalPolicyPath?: string | null;
  readonly ignoreGlobal?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly defaultPolicyOverride?: PolicyLayerRawOverride;
  readonly repoPolicyOverride?: PolicyLayerRawOverride | null;
}
export interface PolicyFieldIssue { readonly path: string; readonly keyword: string; readonly message: string }
export interface PolicyGlobalWarning {
  readonly path: string;
  readonly notifyTitle: string;
  readonly notifyBody: string;
  readonly issues: readonly PolicyFieldIssue[];
}

export type PolicyLoadResult =
  | {
      readonly ok: true;
      readonly source: PolicyLayerSource;
      readonly path: string;
      readonly policy: OwlGatePolicy;
      readonly layers: PolicyLayers;
      readonly hashes: { readonly global: string | null; readonly repo: string | null };
      readonly fieldSources: Readonly<Record<string, PolicyLayerSource>>;
      readonly warnings: readonly string[];
      readonly globalRelaxations: readonly string[];
      readonly inheritedRepoRelaxations?: readonly string[];
    }
  | {
      readonly ok: false;
      readonly source: PolicyLayerSource;
      readonly path: string;
      readonly error: string;
      readonly issues: readonly PolicyFieldIssue[];
      readonly inheritedFromPrimary?: boolean;
    };

export type HookPolicyResolution =
  | {
      readonly passThrough: false;
      readonly source: PolicyLayerSource;
      readonly path: string;
      readonly policy: OwlGatePolicy;
      readonly layers: PolicyLayers;
      readonly fieldSources: Readonly<Record<string, PolicyLayerSource>>;
      readonly globalRelaxations: readonly string[];
      readonly inheritedRepoRelaxations?: readonly string[];
      readonly globalWarning?: PolicyGlobalWarning;
      readonly inheritedRepoWarning?: PolicyGlobalWarning;
    }
  | {
      readonly passThrough: true;
      readonly path: string;
      readonly notifyTitle: string;
      readonly notifyBody: string;
      readonly issues: readonly PolicyFieldIssue[];
    };

export const REVIEW_SCALAR_KEYS = [
  "arbitrate_after",
  "max_rounds",
  "rotate_after_rounds",
  "rotate_after_tokens",
  "timeout_minutes",
] as const;

export const ORACLE_SCALAR_KEYS = ["plan_max_rounds"] as const;

export function resolveGlobalPolicyPath(
  env?: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const active = env ?? process.env;
  const override = active["OWLGATE_GLOBAL_POLICY_PATH"]?.trim();
  if (override) return override;
  if (platform === "win32") {
    const appData = active["APPDATA"]?.trim();
    if (appData && win32.isAbsolute(appData)) return win32.join(appData, "owlgate", "policy.yaml");
    const home = active["USERPROFILE"]?.trim() || (env === undefined ? homedir() : "");
    if (!home || !win32.isAbsolute(home)) return null;
    return win32.join(home, "AppData", "Roaming", "owlgate", "policy.yaml");
  }
  const xdg = active["XDG_CONFIG_HOME"]?.trim();
  if (xdg && posix.isAbsolute(xdg)) return posix.join(xdg, "owlgate", "policy.yaml");
  const home = active["HOME"]?.trim() || (env === undefined ? homedir() : "");
  if (!home || !posix.isAbsolute(home)) return null;
  return posix.join(home, ".config", "owlgate", "policy.yaml");
}

export function computePolicyFileHash(filePath: string | null): string | null {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    return createHash("sha256").update(readFileSync(filePath)).digest("hex");
  } catch {
    return null;
  }
}

export function isOwlgateDevCheckout(repoRoot: string): boolean {
  const pkgPath = join(repoRoot, "package.json");
  if (!existsSync(pkgPath)) return false;
  try {
    return (JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: unknown }).name === "owlgate";
  } catch {
    return false;
  }
}

export function resolveDefaultPolicyPath(repoRoot: string): string | null {
  if (isOwlgateDevCheckout(repoRoot)) {
    const repoDefault = join(repoRoot, "policy", "default.yaml");
    if (existsSync(repoDefault)) return repoDefault;
  }
  return resolvePackagedAsset("policy", "default.yaml");
}

function failLoad(
  source: PolicyLayerSource,
  path: string,
  error: string,
  issues: readonly ContractValidationIssue[],
): Extract<PolicyLoadResult, { ok: false }> {
  return {
    ok: false,
    source,
    path,
    error,
    issues: issues.map((i) => ({ path: i.path, keyword: i.keyword, message: i.message })),
  };
}

function parseYamlRaw(
  raw: string,
  filePath: string,
  source: PolicyLayerSource,
): { readonly ok: true; readonly parsed: unknown } | { readonly ok: false; readonly err: Extract<PolicyLoadResult, { ok: false }> } {
  try {
    return { ok: true, parsed: parseYaml(raw) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, err: failLoad(source, filePath, `Invalid YAML syntax in ${filePath}: ${msg}`, [{ path: "/", keyword: "yaml", message: msg }]) };
  }
}

function readYaml(
  filePath: string,
  source: PolicyLayerSource,
):
  | { readonly ok: true; readonly parsed: unknown; readonly sha256: string }
  | { readonly ok: false; readonly err: Extract<PolicyLoadResult, { ok: false }> } {
  let buf: Buffer;
  try {
    buf = readFileSync(filePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, err: failLoad(source, filePath, `Failed to read policy file ${filePath}: ${msg}`, [{ path: "/", keyword: "io", message: msg }]) };
  }
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const parsed = parseYamlRaw(buf.toString("utf8"), filePath, source);
  if (!parsed.ok) return parsed;
  return { ok: true, parsed: parsed.parsed, sha256 };
}

export function parsePolicyOverlayRaw(
  raw: string,
  filePath: string,
  source: "global" | "repo",
):
  | { readonly ok: true; readonly overlay: OwlGatePolicyOverlay; readonly sha256: string }
  | { readonly ok: false; readonly err: Extract<PolicyLoadResult, { ok: false }> } {
  const sha256 = createHash("sha256").update(raw, "utf8").digest("hex");
  const y = parseYamlRaw(raw, filePath, source);
  if (!y.ok) return y;
  const checked = validateOwlGatePolicyOverlay(y.parsed);
  if (!checked.ok) {
    const summary = checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    return { ok: false, err: failLoad(source, filePath, `Invalid policy config in ${filePath}: ${summary}`, checked.issues) };
  }
  return { ok: true, overlay: checked.value, sha256 };
}

export function parsePolicyOverlayFile(
  filePath: string,
  source: "global" | "repo",
):
  | { readonly ok: true; readonly overlay: OwlGatePolicyOverlay; readonly sha256: string }
  | { readonly ok: false; readonly err: Extract<PolicyLoadResult, { ok: false }> } {
  const y = readYaml(filePath, source);
  if (!y.ok) return y;
  const checked = validateOwlGatePolicyOverlay(y.parsed);
  if (!checked.ok) {
    const summary = checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    return { ok: false, err: failLoad(source, filePath, `Invalid policy config in ${filePath}: ${summary}`, checked.issues) };
  }
  return { ok: true, overlay: checked.value, sha256: y.sha256 };
}

function applyLayer(
  acc: Record<string, unknown>,
  fieldSources: Record<string, PolicyLayerSource>,
  warnings: string[],
  layer: OwlGatePolicyOverlay,
  source: PolicyLayerSource,
  layerPath: string,
): void {
  if (layer.enforce !== undefined) {
    acc["enforce"] = layer.enforce;
    fieldSources["enforce"] = source;
  }
  const cf = { ...(acc["cross_family"] as Record<string, unknown>) };
  const hasNew = layer.cross_family?.reviewer !== undefined;
  const hasOld = layer.review?.reviewer_family !== undefined;
  if (hasNew && hasOld) {
    warnings.push(`策略层 ${source}（${layerPath}）同时设置了 cross_family.reviewer 与旧字段 review.reviewer_family，以 cross_family.reviewer 为准。`);
  }
  if (hasNew) {
    cf["reviewer"] = layer.cross_family!.reviewer;
    fieldSources["cross_family.reviewer"] = source;
  } else if (hasOld) {
    cf["reviewer"] = layer.review!.reviewer_family;
    fieldSources["cross_family.reviewer"] = source;
  }
  if (layer.cross_family?.oracle !== undefined) {
    cf["oracle"] = layer.cross_family.oracle;
    fieldSources["cross_family.oracle"] = source;
  }
  acc["cross_family"] = cf;

  if (layer.review) {
    const rev = { ...(acc["review"] as Record<string, unknown>) };
    for (const k of REVIEW_SCALAR_KEYS) {
      if (layer.review[k] !== undefined) {
        rev[k] = layer.review[k];
        fieldSources[`review.${k}`] = source;
      }
    }
    delete rev["reviewer_family"];
    acc["review"] = rev;
  }
  if (layer.oracle) {
    const ora = { ...(acc["oracle"] as Record<string, unknown> | undefined) };
    for (const k of ORACLE_SCALAR_KEYS) {
      if (layer.oracle[k] !== undefined) {
        ora[k] = layer.oracle[k];
        fieldSources[`oracle.${k}`] = source;
      }
    }
    if (Object.keys(ora).length > 0) acc["oracle"] = ora;
  }
  if (layer.roles) {
    const roles = { ...(acc["roles"] as Record<string, unknown>) };
    if (layer.roles.oracle !== undefined) {
      roles["oracle"] = structuredClone(layer.roles.oracle);
      fieldSources["roles.oracle"] = source;
    }
    if (layer.roles.reviewer !== undefined) {
      roles["reviewer"] = structuredClone(layer.roles.reviewer);
      fieldSources["roles.reviewer"] = source;
    }
    acc["roles"] = roles;
  }
  if (layer.rules !== undefined) {
    acc["rules"] = structuredClone(layer.rules);
    fieldSources["rules"] = source;
  }
}

export function loadPolicy(repoRoot: string, options?: LoadPolicyOptions): PolicyLoadResult {
  let defaultPath: string;
  let defYaml: { readonly ok: true; readonly parsed: unknown } | { readonly ok: false; readonly err: Extract<PolicyLoadResult, { ok: false }> };
  if (options?.defaultPolicyOverride) {
    defaultPath = options.defaultPolicyOverride.path;
    defYaml = parseYamlRaw(options.defaultPolicyOverride.raw, defaultPath, "default");
  } else {
    const resolvedDefault = resolveDefaultPolicyPath(repoRoot);
    if (resolvedDefault) {
      defaultPath = resolvedDefault;
      defYaml = readYaml(defaultPath, "default");
    } else {
      const embedded = getEmbeddedDefaultPolicyRaw();
      if (embedded === null) {
        return failLoad("default", join(repoRoot, "policy", "default.yaml"), "Built-in default policy not found (expected policy/default.yaml).", [{ path: "/", keyword: "missing", message: "default policy file not found" }]);
      }
      defaultPath = EMBEDDED_DEFAULT_POLICY_PATH;
      defYaml = parseYamlRaw(embedded, defaultPath, "default");
    }
  }
  if (!defYaml.ok) return defYaml.err;
  const defChecked = validateOwlGatePolicy(defYaml.parsed);
  if (!defChecked.ok) {
    const summary = defChecked.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    return failLoad("default", defaultPath, `Invalid policy config in ${defaultPath}: ${summary}`, defChecked.issues);
  }

  const base = defChecked.value;
  const baseCf = resolveCrossFamilyConfig(base);
  const rev: Record<string, unknown> = {};
  for (const k of REVIEW_SCALAR_KEYS) {
    if (base.review?.[k] !== undefined) rev[k] = base.review[k];
  }
  const ora: Record<string, unknown> = {};
  for (const k of ORACLE_SCALAR_KEYS) {
    if (base.oracle?.[k] !== undefined) ora[k] = base.oracle[k];
  }
  const acc: Record<string, unknown> = {
    version: 1,
    enforce: base.enforce ?? true,
    cross_family: { reviewer: baseCf.reviewer, oracle: baseCf.oracle },
    roles: { oracle: structuredClone(base.roles.oracle), reviewer: structuredClone(base.roles.reviewer) },
    ...(Object.keys(rev).length > 0 ? { review: rev } : {}),
    ...(Object.keys(ora).length > 0 ? { oracle: ora } : {}),
    rules: structuredClone(base.rules),
  };
  const fieldSources: Record<string, PolicyLayerSource> = {
    enforce: "default",
    "cross_family.reviewer": "default",
    "cross_family.oracle": "default",
    "roles.oracle": "default",
    "roles.reviewer": "default",
    rules: "default",
    ...Object.fromEntries(REVIEW_SCALAR_KEYS.map((k) => [`review.${k}`, "default"])),
    ...Object.fromEntries(ORACLE_SCALAR_KEYS.map((k) => [`oracle.${k}`, "default"])),
  };
  const warnings: string[] = [];
  const globalRelaxations: string[] = [];
  let layers: PolicyLayers = {};
  let globalHash: string | null = null;
  let repoHash: string | null = null;
  let topSource: PolicyLayerSource = "default";
  let topPath = defaultPath;

  const globalPath = options?.ignoreGlobal
    ? null
    : options?.globalPolicyPath !== undefined
      ? options.globalPolicyPath
      : resolveGlobalPolicyPath(options?.env, options?.platform);

  if (globalPath && existsSync(globalPath)) {
    const gParsed = parsePolicyOverlayFile(globalPath, "global");
    if (!gParsed.ok) return gParsed.err;
    globalHash = gParsed.sha256;
    applyLayer(acc, fieldSources, warnings, gParsed.overlay, "global", globalPath);
    const afterGlobal = validateOwlGatePolicy(acc);
    if (!afterGlobal.ok) {
      const summary = afterGlobal.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
      return failLoad("global", globalPath, `Invalid merged policy after global layer ${globalPath}: ${summary}`, afterGlobal.issues);
    }
    if (gParsed.overlay.rules !== undefined && !hasL2HumanGuardRule(afterGlobal.value)) {
      return failLoad("global", globalPath, `Global policy ${globalPath} cannot remove the L2 human escalation rule (INV-18).`, [{ path: "/rules", keyword: "gate_relaxation", message: "global rules must keep { when: { risk: L2 }, then: { action: human } }" }]);
    }
    const rel = detectPolicyRelaxation(
      { previous: base, next: afterGlobal.value },
      new PicomatchGlobMatcher(),
    );
    if (rel.length > 0) {
      globalRelaxations.push(...rel);
      warnings.push(`全局策略 ${globalPath} 放宽了默认门禁：${rel.join("；")}`);
    }
    layers = { ...layers, global: globalPath };
    topSource = "global";
    topPath = globalPath;
  }

  let inheritedRepoRelaxations: string[] = [];
  let policyBeforeRepo: OwlGatePolicy = base;
  if (topSource === "global") {
    const checkedBeforeRepo = validateOwlGatePolicy(acc);
    if (checkedBeforeRepo.ok) policyBeforeRepo = structuredClone(checkedBeforeRepo.value);
  }

  let inheritedFromPrimary = false;
  if (options?.repoPolicyOverride !== undefined) {
    if (options.repoPolicyOverride !== null) {
      const rParsed = parsePolicyOverlayRaw(
        options.repoPolicyOverride.raw,
        options.repoPolicyOverride.path,
        "repo",
      );
      if (!rParsed.ok) return rParsed.err;
      repoHash = rParsed.sha256;
      applyLayer(acc, fieldSources, warnings, rParsed.overlay, "repo", options.repoPolicyOverride.path);
      layers = { ...layers, repo: options.repoPolicyOverride.path };
      topSource = "repo";
      topPath = options.repoPolicyOverride.path;
    }
  } else {
    const effectiveRepoRoot = resolveEffectiveRepoPolicyRoot(repoRoot);
    const repoPolicyPath = join(effectiveRepoRoot, POLICY_REL_PATH);
    const isInheritedPrimary = !sameFsPath(effectiveRepoRoot, repoRoot);
    if (existsSync(repoPolicyPath)) {
      const rParsed = parsePolicyOverlayFile(repoPolicyPath, "repo");
      if (!rParsed.ok) {
        return { ...rParsed.err, ...(isInheritedPrimary ? { inheritedFromPrimary: true } : {}) };
      }
      repoHash = rParsed.sha256;
      applyLayer(acc, fieldSources, warnings, rParsed.overlay, "repo", repoPolicyPath);
      layers = { ...layers, repo: repoPolicyPath };
      topSource = "repo";
      topPath = repoPolicyPath;
      if (isInheritedPrimary) {
        inheritedFromPrimary = true;
        warnings.push(`当前工作树继承了主仓策略文件：${repoPolicyPath}`);
      }
    }
  }

  const finalChecked = validateOwlGatePolicy(acc);
  if (!finalChecked.ok) {
    const summary = finalChecked.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    const err = failLoad(topSource, topPath, `Invalid merged policy config in ${topPath}: ${summary}`, finalChecked.issues);
    return topSource === "repo" && inheritedFromPrimary ? { ...err, inheritedFromPrimary: true } : err;
  }
  if (inheritedFromPrimary) {
    const rel = detectPolicyRelaxation(
      { previous: policyBeforeRepo, next: finalChecked.value },
      new PicomatchGlobMatcher(),
    );
    if (rel.length > 0) {
      inheritedRepoRelaxations = [...rel];
      warnings.push(`主仓策略 ${topPath} 放宽了默认门禁：${rel.join("；")}`);
    }
  }
  return {
    ok: true,
    source: topSource,
    path: topPath,
    policy: finalChecked.value,
    layers,
    hashes: { global: globalHash, repo: repoHash },
    fieldSources,
    warnings,
    globalRelaxations,
    ...(inheritedRepoRelaxations.length > 0 ? { inheritedRepoRelaxations } : {}),
  };
}

export function resolvePolicyForHook(repoRoot: string, options?: LoadPolicyOptions): HookPolicyResolution {
  const mkGlobalWarning = (err: Extract<PolicyLoadResult, { ok: false }>): PolicyGlobalWarning => ({
    path: err.path,
    notifyTitle: "owlgate: 全局策略有误（已忽略全局层并继续拦截）",
    notifyBody: `${err.error}。请修复 ${err.path} 后运行 \`owlgate config show\` 验证。`,
    issues: err.issues,
  });
  const mkInheritedRepoWarning = (err: Extract<PolicyLoadResult, { ok: false }>): PolicyGlobalWarning => ({
    path: err.path,
    notifyTitle: "owlgate: 主仓策略有误（已忽略主仓层并继续拦截）",
    notifyBody: `${err.error}。请修复 ${err.path} 后运行 \`owlgate config show\` 验证。`,
    issues: err.issues,
  });
  const toHookOk = (
    okRes: Extract<PolicyLoadResult, { ok: true }>,
    extra: { readonly globalWarning?: PolicyGlobalWarning; readonly inheritedRepoWarning?: PolicyGlobalWarning } = {},
  ): Extract<HookPolicyResolution, { passThrough: false }> => ({
    passThrough: false,
    source: okRes.source,
    path: okRes.path,
    policy: okRes.policy,
    layers: okRes.layers,
    fieldSources: okRes.fieldSources,
    globalRelaxations: okRes.globalRelaxations,
    ...(okRes.inheritedRepoRelaxations ? { inheritedRepoRelaxations: okRes.inheritedRepoRelaxations } : {}),
    ...(extra.globalWarning ? { globalWarning: extra.globalWarning } : {}),
    ...(extra.inheritedRepoWarning ? { inheritedRepoWarning: extra.inheritedRepoWarning } : {}),
  });

  const res = loadPolicy(repoRoot, options);
  if (res.ok) return toHookOk(res);

  if (res.source === "global") {
    const globalWarning = mkGlobalWarning(res);
    const fb = loadPolicy(repoRoot, { ...options, ignoreGlobal: true });
    if (fb.ok) return toHookOk(fb, { globalWarning });
    if (fb.inheritedFromPrimary) {
      const inheritedRepoWarning = mkInheritedRepoWarning(fb);
      const defOnly = loadPolicy(repoRoot, { ...options, ignoreGlobal: true, repoPolicyOverride: null });
      if (defOnly.ok) return toHookOk(defOnly, { globalWarning, inheritedRepoWarning });
    }
    return {
      passThrough: true,
      path: fb.path,
      notifyTitle: "owlgate: 策略配置有误（本次放行）",
      notifyBody: `${fb.error}。请修复后运行 \`owlgate policy test\` 验证。`,
      issues: fb.issues,
    };
  }

  if (res.inheritedFromPrimary) {
    const inheritedRepoWarning = mkInheritedRepoWarning(res);
    const fb = loadPolicy(repoRoot, { ...options, repoPolicyOverride: null });
    if (fb.ok) return toHookOk(fb, { inheritedRepoWarning });
    if (fb.source === "global") {
      const globalWarning = mkGlobalWarning(fb);
      const defOnly = loadPolicy(repoRoot, { ...options, ignoreGlobal: true, repoPolicyOverride: null });
      if (defOnly.ok) return toHookOk(defOnly, { globalWarning, inheritedRepoWarning });
    }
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
  if (existsSync(repoRules)) return loadL2RulesFromYaml(repoRules);
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  return packaged ? loadL2RulesFromYaml(packaged) : { version: 1, path_globs: [], command_patterns: [], change_types: [] };
}
