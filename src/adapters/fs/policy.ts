import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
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
import { isSameFsPath, resolvePrimaryRepoRoot } from "../git/index.js";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "./l2-rules.js";
import { resolvePackagedAsset } from "./package-asset.js";

declare const __OWLGATE_EMBEDDED_DEFAULT_POLICY__: string | undefined;

export const POLICY_REL_PATH = ".owlgate/policy.yaml";
export const EMBEDDED_DEFAULT_POLICY_PATH = "<embedded:policy/default.yaml>";
export const REVIEW_SCALAR_KEYS = [
  "arbitrate_after",
  "max_rounds",
  "rotate_after_rounds",
  "rotate_after_tokens",
  "timeout_minutes",
] as const;
export const ORACLE_SCALAR_KEYS = ["plan_max_rounds"] as const;

export type PolicyLayerSource = "default" | "global" | "repo";
export interface PolicyLayers { readonly global?: string; readonly repo?: string }
export interface PolicyLayerRawOverride { readonly raw: string; readonly path: string }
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

type LoadErr = Extract<PolicyLoadResult, { ok: false }>;
type OverlayParseResult =
  | { readonly ok: true; readonly overlay: OwlGatePolicyOverlay; readonly sha256: string }
  | { readonly ok: false; readonly err: LoadErr };

const isPlainObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isValidFamily = (v: unknown): v is "prefer_cross" | "require_cross" | "any" =>
  v === "prefer_cross" || v === "require_cross" || v === "any";
const formatIssues = (issues: readonly ContractValidationIssue[]): string =>
  issues.map((i) => `${i.path}: ${i.message}`).join("; ");

export function resolveEffectiveRepoPolicyRoot(repoRoot: string): string {
  if (existsSync(join(repoRoot, POLICY_REL_PATH))) return repoRoot;
  return resolvePrimaryRepoRoot(repoRoot) ?? repoRoot;
}

export const resolveEffectiveRepoPolicyPath = (repoRoot: string): string =>
  join(resolveEffectiveRepoPolicyRoot(repoRoot), POLICY_REL_PATH);

export const getEmbeddedDefaultPolicyRaw = (): string | null =>
  typeof __OWLGATE_EMBEDDED_DEFAULT_POLICY__ === "string" ? __OWLGATE_EMBEDDED_DEFAULT_POLICY__ : null;

export function resolveGlobalPolicyPath(
  env?: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const active = env ?? process.env;
  const override = active["OWLGATE_GLOBAL_POLICY_PATH"]?.trim();
  if (override) return override;
  const isWin = platform === "win32";
  const pathMod = isWin ? win32 : posix;
  const baseEnv = active[isWin ? "APPDATA" : "XDG_CONFIG_HOME"]?.trim();
  if (baseEnv && pathMod.isAbsolute(baseEnv)) return pathMod.join(baseEnv, "owlgate", "policy.yaml");
  const home = active[isWin ? "USERPROFILE" : "HOME"]?.trim() || (env === undefined ? homedir() : "");
  if (!home || !pathMod.isAbsolute(home)) return null;
  return isWin
    ? win32.join(home, "AppData", "Roaming", "owlgate", "policy.yaml")
    : posix.join(home, ".config", "owlgate", "policy.yaml");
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
): LoadErr {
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
): { readonly ok: true; readonly parsed: unknown } | { readonly ok: false; readonly err: LoadErr } {
  try {
    return { ok: true, parsed: parseYaml(raw) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      err: failLoad(source, filePath, `Invalid YAML syntax in ${filePath}: ${msg}`, [
        { path: "/", keyword: "yaml", message: msg },
      ]),
    };
  }
}

function readYaml(
  filePath: string,
  source: PolicyLayerSource,
): { readonly ok: true; readonly parsed: unknown; readonly sha256: string } | { readonly ok: false; readonly err: LoadErr } {
  let buf: Buffer;
  try {
    buf = readFileSync(filePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      err: failLoad(source, filePath, `Failed to read policy file ${filePath}: ${msg}`, [
        { path: "/", keyword: "io", message: msg },
      ]),
    };
  }
  const parsed = parseYamlRaw(buf.toString("utf8"), filePath, source);
  return parsed.ok
    ? { ok: true, parsed: parsed.parsed, sha256: createHash("sha256").update(buf).digest("hex") }
    : parsed;
}

function validateParsedOverlay(
  parsed: unknown,
  sha256: string,
  filePath: string,
  source: "global" | "repo",
): OverlayParseResult {
  const checked = validateOwlGatePolicyOverlay(parsed);
  if (!checked.ok) {
    return {
      ok: false,
      err: failLoad(source, filePath, `Invalid policy config in ${filePath}: ${formatIssues(checked.issues)}`, checked.issues),
    };
  }
  return { ok: true, overlay: checked.value, sha256 };
}

export function parsePolicyOverlayRaw(raw: string, filePath: string, source: "global" | "repo"): OverlayParseResult {
  const y = parseYamlRaw(raw, filePath, source);
  return y.ok
    ? validateParsedOverlay(y.parsed, createHash("sha256").update(raw, "utf8").digest("hex"), filePath, source)
    : y;
}

export function parsePolicyOverlayFile(filePath: string, source: "global" | "repo"): OverlayParseResult {
  const y = readYaml(filePath, source);
  return y.ok ? validateParsedOverlay(y.parsed, y.sha256, filePath, source) : y;
}

export function applyPolicyOverlayLayer(
  acc: Record<string, unknown>,
  fieldSources: Record<string, PolicyLayerSource>,
  warnings: string[],
  layer: Record<string, unknown>,
  source: PolicyLayerSource,
  layerPath?: string,
): void {
  if (typeof layer["enforce"] === "boolean") {
    acc["enforce"] = layer["enforce"];
    fieldSources["enforce"] = source;
  }
  const layerCf = isPlainObj(layer["cross_family"]) ? layer["cross_family"] : undefined;
  const layerRev = isPlainObj(layer["review"]) ? layer["review"] : undefined;
  const cf = isPlainObj(acc["cross_family"])
    ? { ...acc["cross_family"] }
    : {
        reviewer:
          isPlainObj(acc["review"]) && isValidFamily(acc["review"]["reviewer_family"])
            ? acc["review"]["reviewer_family"]
            : "prefer_cross",
        oracle: "prefer_cross",
      };
  const newRevFam = isValidFamily(layerCf?.["reviewer"]) ? layerCf!["reviewer"] : undefined;
  const oldRevFam = isValidFamily(layerRev?.["reviewer_family"]) ? layerRev!["reviewer_family"] : undefined;
  if (newRevFam !== undefined && oldRevFam !== undefined && layerPath) {
    warnings.push(
      `策略层 ${source}（${layerPath}）同时设置了 cross_family.reviewer 与旧字段 review.reviewer_family，以 cross_family.reviewer 为准。`,
    );
  }
  const effRevFam = newRevFam ?? oldRevFam;
  if (effRevFam !== undefined) {
    cf["reviewer"] = effRevFam;
    fieldSources["cross_family.reviewer"] = source;
  }
  if (isValidFamily(layerCf?.["oracle"])) {
    cf["oracle"] = layerCf!["oracle"];
    fieldSources["cross_family.oracle"] = source;
  }
  acc["cross_family"] = cf;

  if (layerRev) {
    const rev = isPlainObj(acc["review"]) ? { ...acc["review"] } : {};
    for (const k of REVIEW_SCALAR_KEYS) {
      if (layerRev[k] !== undefined) {
        rev[k] = layerRev[k];
        fieldSources[`review.${k}`] = source;
      }
    }
    delete rev["reviewer_family"];
    acc["review"] = rev;
  }
  if (isPlainObj(layer["oracle"])) {
    const ora = isPlainObj(acc["oracle"]) ? { ...acc["oracle"] } : {};
    for (const k of ORACLE_SCALAR_KEYS) {
      if (layer["oracle"][k] !== undefined) {
        ora[k] = layer["oracle"][k];
        fieldSources[`oracle.${k}`] = source;
      }
    }
    if (Object.keys(ora).length > 0) acc["oracle"] = ora;
  }
  if (isPlainObj(layer["roles"])) {
    const roles = isPlainObj(acc["roles"]) ? { ...acc["roles"] } : {};
    for (const roleKey of ["oracle", "reviewer"] as const) {
      if (Array.isArray(layer["roles"][roleKey])) {
        roles[roleKey] = structuredClone(layer["roles"][roleKey]);
        fieldSources[`roles.${roleKey}`] = source;
      }
    }
    acc["roles"] = roles;
  }
  if (Array.isArray(layer["rules"])) {
    acc["rules"] = structuredClone(layer["rules"]);
    fieldSources["rules"] = source;
  }
}

export function loadPolicy(repoRoot: string, options?: LoadPolicyOptions): PolicyLoadResult {
  let defaultPath: string;
  let defYaml: ReturnType<typeof parseYamlRaw>;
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
        return failLoad(
          "default",
          join(repoRoot, "policy", "default.yaml"),
          "Built-in default policy not found (expected policy/default.yaml).",
          [{ path: "/", keyword: "missing", message: "default policy file not found" }],
        );
      }
      defaultPath = EMBEDDED_DEFAULT_POLICY_PATH;
      defYaml = parseYamlRaw(embedded, defaultPath, "default");
    }
  }
  if (!defYaml.ok) return defYaml.err;
  const defChecked = validateOwlGatePolicy(defYaml.parsed);
  if (!defChecked.ok) {
    return failLoad(
      "default",
      defaultPath,
      `Invalid policy config in ${defaultPath}: ${formatIssues(defChecked.issues)}`,
      defChecked.issues,
    );
  }

  const base = defChecked.value;
  const baseCf = resolveCrossFamilyConfig(base);
  const pickScalars = (src: Record<string, unknown> | undefined, keys: readonly string[]) =>
    Object.fromEntries(keys.filter((k) => src?.[k] !== undefined).map((k) => [k, src![k]]));
  const rev = pickScalars(base.review as Record<string, unknown> | undefined, REVIEW_SCALAR_KEYS);
  const ora = pickScalars(base.oracle as Record<string, unknown> | undefined, ORACLE_SCALAR_KEYS);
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
  let policyBeforeRepo: OwlGatePolicy = base;

  const globalPath = options?.ignoreGlobal
    ? null
    : options?.globalPolicyPath !== undefined
      ? options.globalPolicyPath
      : resolveGlobalPolicyPath(options?.env, options?.platform);

  if (globalPath && existsSync(globalPath)) {
    const gParsed = parsePolicyOverlayFile(globalPath, "global");
    if (!gParsed.ok) return gParsed.err;
    globalHash = gParsed.sha256;
    applyPolicyOverlayLayer(acc, fieldSources, warnings, gParsed.overlay as Record<string, unknown>, "global", globalPath);
    const afterGlobal = validateOwlGatePolicy(acc);
    if (!afterGlobal.ok) {
      return failLoad(
        "global",
        globalPath,
        `Invalid merged policy after global layer ${globalPath}: ${formatIssues(afterGlobal.issues)}`,
        afterGlobal.issues,
      );
    }
    if (gParsed.overlay.rules !== undefined && !hasL2HumanGuardRule(afterGlobal.value)) {
      return failLoad(
        "global",
        globalPath,
        `Global policy ${globalPath} cannot remove the L2 human escalation rule (INV-18).`,
        [{ path: "/rules", keyword: "gate_relaxation", message: "global rules must keep { when: { risk: L2 }, then: { action: human } }" }],
      );
    }
    const rel = detectPolicyRelaxation({ previous: base, next: afterGlobal.value }, new PicomatchGlobMatcher());
    if (rel.length > 0) {
      globalRelaxations.push(...rel);
      warnings.push(`全局策略 ${globalPath} 放宽了默认门禁：${rel.join("；")}`);
    }
    policyBeforeRepo = structuredClone(afterGlobal.value);
    layers = { ...layers, global: globalPath };
    topSource = "global";
    topPath = globalPath;
  }

  let inheritedFromPrimary = false;
  let repoParsed: OverlayParseResult | null = null;
  let repoPath = "";
  if (options?.repoPolicyOverride !== undefined) {
    if (options.repoPolicyOverride !== null) {
      repoPath = options.repoPolicyOverride.path;
      repoParsed = parsePolicyOverlayRaw(options.repoPolicyOverride.raw, repoPath, "repo");
    }
  } else {
    const effectiveRepoRoot = resolveEffectiveRepoPolicyRoot(repoRoot);
    repoPath = join(effectiveRepoRoot, POLICY_REL_PATH);
    inheritedFromPrimary = !isSameFsPath(effectiveRepoRoot, repoRoot);
    if (existsSync(repoPath)) repoParsed = parsePolicyOverlayFile(repoPath, "repo");
  }
  if (repoParsed) {
    if (!repoParsed.ok) {
      return { ...repoParsed.err, ...(inheritedFromPrimary ? { inheritedFromPrimary: true } : {}) };
    }
    repoHash = repoParsed.sha256;
    applyPolicyOverlayLayer(acc, fieldSources, warnings, repoParsed.overlay as Record<string, unknown>, "repo", repoPath);
    layers = { ...layers, repo: repoPath };
    topSource = "repo";
    topPath = repoPath;
    if (inheritedFromPrimary) warnings.push(`当前工作树继承了主仓策略文件：${repoPath}`);
  }

  const finalChecked = validateOwlGatePolicy(acc);
  if (!finalChecked.ok) {
    const err = failLoad(
      topSource,
      topPath,
      `Invalid merged policy config in ${topPath}: ${formatIssues(finalChecked.issues)}`,
      finalChecked.issues,
    );
    return topSource === "repo" && inheritedFromPrimary ? { ...err, inheritedFromPrimary: true } : err;
  }
  let inheritedRepoRelaxations: readonly string[] = [];
  if (inheritedFromPrimary && repoParsed) {
    const rel = detectPolicyRelaxation({ previous: policyBeforeRepo, next: finalChecked.value }, new PicomatchGlobMatcher());
    if (rel.length > 0) {
      inheritedRepoRelaxations = rel;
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
  const mkWarning = (err: LoadErr, label: string): PolicyGlobalWarning => ({
    path: err.path,
    notifyTitle: `owlgate: ${label}策略有误（已忽略${label}层并继续拦截）`,
    notifyBody: `${err.error}。请修复 ${err.path} 后运行 \`owlgate config show\` 验证。`,
    issues: err.issues,
  });
  const toOk = (
    r: Extract<PolicyLoadResult, { ok: true }>,
    globalWarning?: PolicyGlobalWarning,
    inheritedRepoWarning?: PolicyGlobalWarning,
  ): Extract<HookPolicyResolution, { passThrough: false }> => ({
    passThrough: false,
    source: r.source,
    path: r.path,
    policy: r.policy,
    layers: r.layers,
    fieldSources: r.fieldSources,
    globalRelaxations: r.globalRelaxations,
    ...(r.inheritedRepoRelaxations ? { inheritedRepoRelaxations: r.inheritedRepoRelaxations } : {}),
    ...(globalWarning ? { globalWarning } : {}),
    ...(inheritedRepoWarning ? { inheritedRepoWarning } : {}),
  });
  const passThrough = (err: LoadErr): HookPolicyResolution => ({
    passThrough: true,
    path: err.path,
    notifyTitle: "owlgate: 策略配置有误（本次放行）",
    notifyBody: `${err.error}。请修复后运行 \`owlgate policy test\` 验证。`,
    issues: err.issues,
  });

  let cur = loadPolicy(repoRoot, options);
  if (cur.ok) return toOk(cur);
  let globalWarning: PolicyGlobalWarning | undefined;
  let inheritedRepoWarning: PolicyGlobalWarning | undefined;
  let opts: LoadPolicyOptions = { ...options };
  for (let i = 0; i < 2 && !cur.ok; i += 1) {
    if (cur.source === "global" && !globalWarning) {
      globalWarning = mkWarning(cur, "全局");
      opts = { ...opts, ignoreGlobal: true };
    } else if (cur.inheritedFromPrimary && !inheritedRepoWarning) {
      inheritedRepoWarning = mkWarning(cur, "主仓");
      opts = { ...opts, repoPolicyOverride: null };
    } else {
      break;
    }
    cur = loadPolicy(repoRoot, opts);
  }
  return cur.ok ? toOk(cur, globalWarning, inheritedRepoWarning) : passThrough(cur);
}

export function loadBundledL2Rules(repoRoot: string): L2RuleSet {
  const repoRules = join(repoRoot, "policy", "l2-rules.yaml");
  const path = existsSync(repoRules) ? repoRules : resolvePackagedAsset("policy", "l2-rules.yaml");
  return path ? loadL2RulesFromYaml(path) : { version: 1, path_globs: [], command_patterns: [], change_types: [] };
}
