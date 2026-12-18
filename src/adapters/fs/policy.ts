import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import { parse as parseYaml } from "yaml";
import { validateOwlGatePolicy, validateOwlGatePolicyOverlay, type ContractValidationIssue, type OwlGatePolicy, type OwlGatePolicyOverlay } from "../../contracts/index.js";
import { findForbiddenRepoDelegationKeys, isValidIanaTimezone } from "../../kernel/delegation.js";
import { resolveCrossFamilyConfig } from "../../kernel/policy.js";
import { detectDelegationRelaxation, detectPolicyRelaxation, hasL2HumanGuardRule, type L2RuleSet } from "../../kernel/risk.js";
import { isPlainObject as isPlainObj } from "../../kernel/utils.js";
import { isSameFsPath, resolvePrimaryRepoRoot } from "../git/index.js";
import { cloneL2RuleSet, loadL2RulesFromYaml, parseL2RulesYaml, PicomatchGlobMatcher } from "./l2-rules.js";
import { getEmbeddedPackagedAssets, resolvePackagedAsset } from "./package-asset.js";

export const POLICY_REL_PATH = ".owlgate/policy.yaml";
export const EMBEDDED_DEFAULT_POLICY_PATH = "<embedded:policy/default.yaml>";
export const REVIEW_SCALAR_KEYS = ["arbitrate_after", "max_rounds", "rotate_after_rounds", "rotate_after_tokens", "timeout_minutes", "max_concurrent_per_agent"] as const;
export const ORACLE_SCALAR_KEYS = ["plan_max_rounds", "confirm_plans"] as const;
export const DELEGATION_KEYS = ["enabled", "quiet_window", "script", "default_lease_ttl", "max_decisions_per_lease", "allowed_paths"] as const;

export type PolicyLayerSource = "default" | "global" | "repo";
export interface PolicyLayers { readonly global?: string; readonly repo?: string; }
export interface PolicyLayerRawOverride { readonly raw: string; readonly path: string; }
export interface LoadPolicyOptions { readonly globalPolicyPath?: string | null; readonly ignoreGlobal?: boolean; readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform; readonly defaultPolicyOverride?: PolicyLayerRawOverride; readonly repoPolicyOverride?: PolicyLayerRawOverride | null; }
export interface PolicyFieldIssue { readonly path: string; readonly keyword: string; readonly message: string; }
export interface PolicyGlobalWarning {
  readonly path: string;
  readonly notifyTitle: string;
  readonly notifyBody: string;
  readonly issues: readonly PolicyFieldIssue[];
  readonly layer?: "global" | "primary_repo";
  readonly detail?: string;
}
export type PolicyLoadResult =
  | { readonly ok: true; readonly source: PolicyLayerSource; readonly path: string; readonly policy: OwlGatePolicy; readonly layers: PolicyLayers; readonly hashes: { readonly global: string | null; readonly repo: string | null }; readonly fieldSources: Readonly<Record<string, PolicyLayerSource>>; readonly warnings: readonly string[]; readonly globalRelaxations: readonly string[]; readonly inheritedRepoRelaxations?: readonly string[] }
  | { readonly ok: false; readonly source: PolicyLayerSource; readonly path: string; readonly error: string; readonly issues: readonly PolicyFieldIssue[]; readonly inheritedFromPrimary?: boolean };
export type HookPolicyResolution =
  | { readonly passThrough: false; readonly source: PolicyLayerSource; readonly path: string; readonly policy: OwlGatePolicy; readonly layers: PolicyLayers; readonly fieldSources: Readonly<Record<string, PolicyLayerSource>>; readonly globalRelaxations: readonly string[]; readonly inheritedRepoRelaxations?: readonly string[]; readonly globalWarning?: PolicyGlobalWarning; readonly inheritedRepoWarning?: PolicyGlobalWarning }
  | { readonly passThrough: true; readonly path: string; readonly notifyTitle: string; readonly notifyBody: string; readonly errorDetail?: string; readonly issues: readonly PolicyFieldIssue[] };

type LoadErr = Extract<PolicyLoadResult, { ok: false }>;
type OverlayParseResult = { readonly ok: true; readonly overlay: OwlGatePolicyOverlay; readonly sha256: string } | { readonly ok: false; readonly err: LoadErr };

const isValidFamily = (v: unknown): v is "prefer_cross" | "require_cross" | "any" => v === "prefer_cross" || v === "require_cross" || v === "any";
const formatIssues = (issues: readonly ContractValidationIssue[]): string => issues.map((i) => `${i.path}: ${i.message}`).join("; ");
const formatPolicyValidationError = (prefix: string, filePath: string, issues: readonly ContractValidationIssue[]): string =>
  `${prefix} ${filePath}: ${formatIssues(issues)}`;
export const resolveEffectiveRepoPolicyRoot = (repoRoot: string): string => existsSync(join(repoRoot, POLICY_REL_PATH)) ? repoRoot : (resolvePrimaryRepoRoot(repoRoot) ?? repoRoot);
export const resolveEffectiveRepoPolicyPath = (repoRoot: string): string => join(resolveEffectiveRepoPolicyRoot(repoRoot), POLICY_REL_PATH);
export const getEmbeddedDefaultPolicyRaw = (): string | null => getEmbeddedPackagedAssets()["policy/default.yaml"] ?? null;

export function resolveGlobalPolicyPath(env?: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string | null {
  const active = env ?? process.env, override = active["OWLGATE_GLOBAL_POLICY_PATH"]?.trim();
  if (override) return override;
  const isWin = platform === "win32", pathMod = isWin ? win32 : posix, baseEnv = active[isWin ? "APPDATA" : "XDG_CONFIG_HOME"]?.trim();
  if (baseEnv && pathMod.isAbsolute(baseEnv)) return pathMod.join(baseEnv, "owlgate", "policy.yaml");
  const home = active[isWin ? "USERPROFILE" : "HOME"]?.trim() || (env === undefined ? homedir() : "");
  if (!home || !pathMod.isAbsolute(home)) return null;
  return isWin ? win32.join(home, "AppData", "Roaming", "owlgate", "policy.yaml") : posix.join(home, ".config", "owlgate", "policy.yaml");
}

export function computePolicyFileHash(filePath: string | null): string | null {
  if (!filePath || !existsSync(filePath)) return null;
  try { return createHash("sha256").update(readFileSync(filePath)).digest("hex"); } catch { return null; }
}

export function isOwlgateDevCheckout(repoRoot: string): boolean {
  const pkgPath = join(repoRoot, "package.json");
  if (!existsSync(pkgPath)) return false;
  try { return (JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: unknown }).name === "owlgate"; } catch { return false; }
}

export function resolveDefaultPolicyPath(repoRoot: string): string | null {
  if (isOwlgateDevCheckout(repoRoot)) { const p = join(repoRoot, "policy", "default.yaml"); if (existsSync(p)) return p; }
  return resolvePackagedAsset("policy", "default.yaml");
}

const failLoad = (source: PolicyLayerSource, path: string, error: string, issues: readonly ContractValidationIssue[]): LoadErr =>
  ({ ok: false, source, path, error, issues: issues.map((i) => ({ path: i.path, keyword: i.keyword, message: i.message })) });

function parseYamlRaw(raw: string, filePath: string, source: PolicyLayerSource): { readonly ok: true; readonly parsed: unknown } | { readonly ok: false; readonly err: LoadErr } {
  try { return { ok: true, parsed: parseYaml(raw) }; }
  catch (err) { const msg = err instanceof Error ? err.message : String(err); return { ok: false, err: failLoad(source, filePath, `Invalid YAML syntax in ${filePath}: ${msg}`, [{ path: "/", keyword: "yaml", message: msg }]) }; }
}

function readYaml(filePath: string, source: PolicyLayerSource): { readonly ok: true; readonly parsed: unknown; readonly sha256: string } | { readonly ok: false; readonly err: LoadErr } {
  let buf: Buffer;
  try { buf = readFileSync(filePath); }
  catch (err) { const msg = err instanceof Error ? err.message : String(err); return { ok: false, err: failLoad(source, filePath, `Failed to read policy file ${filePath}: ${msg}`, [{ path: "/", keyword: "io", message: msg }]) }; }
  const parsed = parseYamlRaw(buf.toString("utf8"), filePath, source);
  return parsed.ok ? { ok: true, parsed: parsed.parsed, sha256: createHash("sha256").update(buf).digest("hex") } : parsed;
}

const validateParsedOverlay = (parsed: unknown, sha256: string, filePath: string, source: "global" | "repo"): OverlayParseResult => {
  const checked = validateOwlGatePolicyOverlay(parsed);
  if (!checked.ok) return { ok: false, err: failLoad(source, filePath, formatPolicyValidationError("Invalid policy config in", filePath, checked.issues), checked.issues) };
  if (source === "global" && checked.value.oracle?.require_plan_for) {
    const message = "oracle.require_plan_for is a repository-only rule";
    return { ok: false, err: failLoad(source, filePath, message, [{ path: "/oracle/require_plan_for", keyword: "scope", message }]) };
  }
  if (source === "repo") {
    const forbidden = findForbiddenRepoDelegationKeys(checked.value);
    if (forbidden.length > 0) {
      const issues: PolicyFieldIssue[] = forbidden.map((k) => ({ path: `/${k.replace(/\./g, "/")}`, keyword: "scope", message: `${k} is global-only and cannot be configured in repo policy` }));
      return { ok: false, err: failLoad(source, filePath, `Invalid repo policy ${filePath}: personal delegation keys (${forbidden.join(", ")}) must be configured in global policy only.`, issues) };
    }
  }
  const qw = checked.value.delegation?.quiet_window;
  if (qw && !isValidIanaTimezone(qw.timezone)) {
    const issues: PolicyFieldIssue[] = [{ path: "/delegation/quiet_window/timezone", keyword: "timezone", message: `invalid IANA timezone "${qw.timezone}"` }];
    return { ok: false, err: failLoad(source, filePath, `Invalid policy config in ${filePath}: invalid IANA timezone "${qw.timezone}".`, issues) };
  }
  return { ok: true, overlay: checked.value, sha256 };
};

export const parseOverlayRaw = (raw: string, filePath: string, source: "global" | "repo"): OverlayParseResult => {
  const y = parseYamlRaw(raw, filePath, source);
  return y.ok ? validateParsedOverlay(y.parsed, createHash("sha256").update(raw, "utf8").digest("hex"), filePath, source) : y;
};
export function parsePolicyOverlayFile(filePath: string, source: "global" | "repo"): OverlayParseResult {
  const y = readYaml(filePath, source);
  return y.ok ? validateParsedOverlay(y.parsed, y.sha256, filePath, source) : y;
}

export function applyPolicyOverlayLayer(acc: Record<string, unknown>, fieldSources: Record<string, PolicyLayerSource>, layer: Record<string, unknown>, source: PolicyLayerSource): void {
  const layerCf = isPlainObj(layer["cross_family"]) ? layer["cross_family"] : undefined;
  const cf = isPlainObj(acc["cross_family"]) ? { ...acc["cross_family"] } : { reviewer: "prefer_cross", oracle: "prefer_cross" };
  for (const k of ["reviewer", "oracle"] as const) if (isValidFamily(layerCf?.[k])) { cf[k] = layerCf![k]; fieldSources[`cross_family.${k}`] = source; }
  acc["cross_family"] = cf;
  for (const [section, keys, keepEmpty] of [["review", REVIEW_SCALAR_KEYS, true], ["oracle", ORACLE_SCALAR_KEYS, false]] as const) {
    if (!isPlainObj(layer[section])) continue;
    const dst = isPlainObj(acc[section]) ? { ...acc[section] } : {};
    for (const k of keys) if (layer[section][k] !== undefined) { dst[k] = layer[section][k]; fieldSources[`${section}.${k}`] = source; }
    const pathsKey = section === "review" ? "generated_paths" : "require_plan_for";
    if (Array.isArray(layer[section][pathsKey])) {
      dst[pathsKey] = structuredClone(layer[section][pathsKey]);
      fieldSources[`${section}.${pathsKey}`] = source;
    }
    if (keepEmpty || Object.keys(dst).length > 0) acc[section] = dst;
  }
  if (isPlainObj(layer["roles"])) {
    const roles = isPlainObj(acc["roles"]) ? { ...acc["roles"] } : {};
    for (const rk of ["oracle", "reviewer"] as const) if (Array.isArray(layer["roles"][rk])) { roles[rk] = structuredClone(layer["roles"][rk]); fieldSources[`roles.${rk}`] = source; }
    acc["roles"] = roles;
  }
  if (isPlainObj(layer["quota"]) && isPlainObj(layer["quota"]["agents"])) {
    const prevQuota = isPlainObj(acc["quota"]) ? { ...acc["quota"] } : {};
    const prevAgents = isPlainObj(prevQuota["agents"]) ? { ...prevQuota["agents"] } : {};
    for (const [rawAgent, rawRule] of Object.entries(layer["quota"]["agents"])) {
      if (!isPlainObj(rawRule)) continue;
      const agentKey = rawAgent.trim().toLowerCase();
      if (!agentKey) continue;
      const nextRule: Record<string, number> = {};
      if (typeof rawRule["session"] === "number") nextRule["session"] = rawRule["session"];
      if (typeof rawRule["weekly"] === "number") nextRule["weekly"] = rawRule["weekly"];
      prevAgents[agentKey] = nextRule;
      fieldSources[`quota.agents.${agentKey}`] = source;
    }
    if (Object.keys(prevAgents).length > 0) acc["quota"] = { agents: prevAgents };
  }
  if (isPlainObj(layer["delegation"])) {
    const prevDel = isPlainObj(acc["delegation"]) ? { ...acc["delegation"] } : {};
    for (const k of DELEGATION_KEYS) {
      if (layer["delegation"][k] === undefined) continue;
      if (layer["delegation"][k] === null) delete prevDel[k];
      else prevDel[k] = structuredClone(layer["delegation"][k]);
      fieldSources[`delegation.${k}`] = source;
    }
    if (Object.keys(prevDel).length > 0) acc["delegation"] = prevDel;
    else delete acc["delegation"];
  }
  if (isPlainObj(layer["rubrics"])) {
    const prevRub = isPlainObj(acc["rubrics"]) ? { ...acc["rubrics"] } : {};
    if (typeof layer["rubrics"]["max_tokens_per_stage"] === "number") {
      prevRub["max_tokens_per_stage"] = layer["rubrics"]["max_tokens_per_stage"];
      fieldSources["rubrics.max_tokens_per_stage"] = source;
    }
    if (isPlainObj(layer["rubrics"]["items"])) {
      const prevItems = isPlainObj(prevRub["items"]) ? { ...prevRub["items"] } : {};
      for (const [id, rawEntry] of Object.entries(layer["rubrics"]["items"])) {
        if (!isPlainObj(rawEntry)) continue;
        const cur = isPlainObj(prevItems[id]) ? { ...prevItems[id] } : {};
        if (typeof rawEntry["enforcement"] === "string") cur["enforcement"] = rawEntry["enforcement"];
        if (Array.isArray(rawEntry["paths"])) cur["paths"] = structuredClone(rawEntry["paths"]);
        prevItems[id] = cur;
        fieldSources[`rubrics.items.${id}`] = source;
      }
      if (Object.keys(prevItems).length > 0) prevRub["items"] = prevItems;
    }
    if (Object.keys(prevRub).length > 0) acc["rubrics"] = prevRub;
  }
  if (Array.isArray(layer["rules"])) { acc["rules"] = structuredClone(layer["rules"]); fieldSources["rules"] = source; }
}

const DEFAULT_POLICY_CACHE = new Map<string, { readonly size: number; readonly mtimeMs: number; readonly policy: OwlGatePolicy }>();
let cachedEmbeddedDefaultPolicy: OwlGatePolicy | null = null, cachedBaselineL2: L2RuleSet | null = null;

export function loadPolicy(repoRoot: string, options?: LoadPolicyOptions): PolicyLoadResult {
  let defaultPath: string, base: OwlGatePolicy | null = null, defYaml: ReturnType<typeof parseYamlRaw> | null = null, cacheSt: { size: number; mtimeMs: number } | null = null;
  if (options?.defaultPolicyOverride) {
    defaultPath = options.defaultPolicyOverride.path; defYaml = parseYamlRaw(options.defaultPolicyOverride.raw, defaultPath, "default");
  } else {
    const resolvedDefault = resolveDefaultPolicyPath(repoRoot);
    if (resolvedDefault) {
      defaultPath = resolvedDefault;
      try { cacheSt = statSync(defaultPath); } catch {}
      const hit = cacheSt ? DEFAULT_POLICY_CACHE.get(defaultPath) : undefined;
      if (cacheSt && hit && hit.size === cacheSt.size && hit.mtimeMs === cacheSt.mtimeMs) base = hit.policy;
      else defYaml = readYaml(defaultPath, "default");
    } else {
      const embedded = getEmbeddedDefaultPolicyRaw();
      if (embedded === null) return failLoad("default", join(repoRoot, "policy", "default.yaml"), "Built-in default policy not found (expected policy/default.yaml).", [{ path: "/", keyword: "missing", message: "default policy file not found" }]);
      defaultPath = EMBEDDED_DEFAULT_POLICY_PATH;
      if (cachedEmbeddedDefaultPolicy) base = cachedEmbeddedDefaultPolicy;
      else defYaml = parseYamlRaw(embedded, defaultPath, "default");
    }
  }
  if (!base) {
    if (!defYaml!.ok) return defYaml!.err;
    const defChecked = validateOwlGatePolicy(defYaml!.parsed);
    if (!defChecked.ok) return failLoad("default", defaultPath, formatPolicyValidationError("Invalid policy config in", defaultPath, defChecked.issues), defChecked.issues);
    base = Object.freeze(defChecked.value);
    if (defaultPath === EMBEDDED_DEFAULT_POLICY_PATH) cachedEmbeddedDefaultPolicy = base;
    else if (cacheSt) { if (DEFAULT_POLICY_CACHE.size >= 32) DEFAULT_POLICY_CACHE.clear(); DEFAULT_POLICY_CACHE.set(defaultPath, { size: cacheSt.size, mtimeMs: cacheSt.mtimeMs, policy: base }); }
  }
  const baseCf = resolveCrossFamilyConfig(base);
  const pickScalars = (src: Record<string, unknown> | undefined, keys: readonly string[]) => Object.fromEntries(keys.filter((k) => src?.[k] !== undefined).map((k) => [k, src![k]]));
  const rev: Record<string, unknown> = pickScalars(base.review as Record<string, unknown> | undefined, REVIEW_SCALAR_KEYS);
  if (Array.isArray(base.review?.generated_paths)) rev["generated_paths"] = structuredClone(base.review.generated_paths);
  const ora = pickScalars(base.oracle as Record<string, unknown> | undefined, ORACLE_SCALAR_KEYS);
  if (base.oracle?.require_plan_for) ora["require_plan_for"] = structuredClone(base.oracle.require_plan_for);
  const baseDelegation = base.delegation
    ? Object.fromEntries(Object.entries(structuredClone(base.delegation)).filter(([k]) => k !== "script"))
    : undefined;
  const acc: Record<string, unknown> = {
    version: 1, cross_family: { reviewer: baseCf.reviewer, oracle: baseCf.oracle },
    roles: { oracle: structuredClone(base.roles.oracle), reviewer: structuredClone(base.roles.reviewer) },
    ...(Object.keys(rev).length > 0 ? { review: rev } : {}), ...(Object.keys(ora).length > 0 ? { oracle: ora } : {}),
    ...(base.quota?.agents && Object.keys(base.quota.agents).length > 0 ? { quota: structuredClone(base.quota) } : {}),
    ...(baseDelegation && Object.keys(baseDelegation).length > 0 ? { delegation: baseDelegation } : {}),
    ...(base.rubrics && (base.rubrics.max_tokens_per_stage !== undefined || (base.rubrics.items && Object.keys(base.rubrics.items).length > 0)) ? { rubrics: structuredClone(base.rubrics) } : {}),
    rules: structuredClone(base.rules),
  };
  const fieldSources: Record<string, PolicyLayerSource> = {
    "cross_family.reviewer": "default", "cross_family.oracle": "default", "roles.oracle": "default", "roles.reviewer": "default", rules: "default",
    ...Object.fromEntries(REVIEW_SCALAR_KEYS.map((k) => [`review.${k}`, "default"])),
    ...(Array.isArray(base.review?.generated_paths) ? { "review.generated_paths": "default" as const } : {}),
    ...(base.oracle?.require_plan_for ? { "oracle.require_plan_for": "default" as const } : {}),
    ...Object.fromEntries(ORACLE_SCALAR_KEYS.map((k) => [`oracle.${k}`, "default"])),
    ...Object.fromEntries(Object.keys(base.quota?.agents ?? {}).map((k) => [`quota.agents.${k.toLowerCase()}`, "default"])),
    ...Object.fromEntries(DELEGATION_KEYS.map((k) => [`delegation.${k}`, "default"])),
    ...(base.rubrics?.max_tokens_per_stage !== undefined ? { "rubrics.max_tokens_per_stage": "default" } : {}),
    ...Object.fromEntries(Object.keys(base.rubrics?.items ?? {}).map((k) => [`rubrics.items.${k}`, "default"])),
  };
  const warnings: string[] = [], globalRelaxations: string[] = [];
  let layers: PolicyLayers = {}, globalHash: string | null = null, repoHash: string | null = null, topSource: PolicyLayerSource = "default", topPath = defaultPath, policyBeforeRepo: OwlGatePolicy = base;
  const globalPath = options?.ignoreGlobal ? null : options?.globalPolicyPath !== undefined ? options.globalPolicyPath : resolveGlobalPolicyPath(options?.env, options?.platform);
  if (globalPath && existsSync(globalPath)) {
    const gParsed = parsePolicyOverlayFile(globalPath, "global"); if (!gParsed.ok) return gParsed.err;
    globalHash = gParsed.sha256; applyPolicyOverlayLayer(acc, fieldSources, gParsed.overlay as Record<string, unknown>, "global");
    const afterGlobal = validateOwlGatePolicy(acc);
    if (!afterGlobal.ok) return failLoad("global", globalPath, `Invalid merged policy after global layer ${globalPath}: ${formatIssues(afterGlobal.issues)}`, afterGlobal.issues);
    if (gParsed.overlay.rules !== undefined && !hasL2HumanGuardRule(afterGlobal.value)) {
      return failLoad("global", globalPath, `Global policy ${globalPath} cannot remove the L2 human escalation rule (INV-18).`, [{ path: "/rules", keyword: "gate_relaxation", message: "global rules must keep { when: { risk: L2 }, then: { action: human } }" }]);
    }
    const rel = detectPolicyRelaxation({ previous: base, next: afterGlobal.value }, new PicomatchGlobMatcher());
    if (rel.length > 0) { globalRelaxations.push(...rel); warnings.push(`Global policy ${globalPath} relaxed default gates: ${rel.join("; ")}`); }
    policyBeforeRepo = structuredClone(afterGlobal.value); layers = { ...layers, global: globalPath }; topSource = "global"; topPath = globalPath;
  }
  let inheritedFromPrimary = false, repoParsed: OverlayParseResult | null = null, repoPath = "";
  if (options?.repoPolicyOverride !== undefined) {
    if (options.repoPolicyOverride !== null) { repoPath = options.repoPolicyOverride.path; repoParsed = parseOverlayRaw(options.repoPolicyOverride.raw, repoPath, "repo"); }
  } else {
    const effRoot = resolveEffectiveRepoPolicyRoot(repoRoot); repoPath = join(effRoot, POLICY_REL_PATH); inheritedFromPrimary = !isSameFsPath(effRoot, repoRoot);
    if (existsSync(repoPath)) repoParsed = parsePolicyOverlayFile(repoPath, "repo");
  }
  if (repoParsed) {
    if (!repoParsed.ok) return { ...repoParsed.err, ...(inheritedFromPrimary ? { inheritedFromPrimary: true } : {}) };
    repoHash = repoParsed.sha256; applyPolicyOverlayLayer(acc, fieldSources, repoParsed.overlay as Record<string, unknown>, "repo");
    layers = { ...layers, repo: repoPath }; topSource = "repo"; topPath = repoPath;
    if (inheritedFromPrimary) warnings.push(`Current worktree inherited primary repo policy: ${repoPath}`);
  }
  const finalChecked = validateOwlGatePolicy(acc);
  if (!finalChecked.ok) {
    const err = failLoad(topSource, topPath, `Invalid merged policy config in ${topPath}: ${formatIssues(finalChecked.issues)}`, finalChecked.issues);
    return topSource === "repo" && inheritedFromPrimary ? { ...err, inheritedFromPrimary: true } : err;
  }
  if (repoParsed) {
    const delRelax = detectDelegationRelaxation(policyBeforeRepo, finalChecked.value, new PicomatchGlobMatcher());
    if (delRelax.length > 0) {
      const err = failLoad(
        "repo",
        topPath,
        `Repo policy ${topPath} cannot relax global delegation boundary: ${delRelax.join("; ")}`,
        [{ path: "/delegation", keyword: "gate_relaxation", message: delRelax.join("; ") }],
      );
      return inheritedFromPrimary ? { ...err, inheritedFromPrimary: true } : err;
    }
  }
  let inheritedRepoRelaxations: readonly string[] = [];
  if (inheritedFromPrimary && repoParsed) {
    const rel = detectPolicyRelaxation({ previous: policyBeforeRepo, next: finalChecked.value }, new PicomatchGlobMatcher());
    if (rel.length > 0) { inheritedRepoRelaxations = rel; warnings.push(`Primary repo policy ${topPath} relaxed default gates: ${rel.join("; ")}`); }
  }
  return {
    ok: true, source: topSource, path: topPath, policy: finalChecked.value, layers, hashes: { global: globalHash, repo: repoHash },
    fieldSources, warnings, globalRelaxations, ...(inheritedRepoRelaxations.length > 0 ? { inheritedRepoRelaxations } : {}),
  };
}

export function resolvePolicyForHook(repoRoot: string, options?: LoadPolicyOptions): HookPolicyResolution {
  const mkWarn = (err: LoadErr, label: string, layer: "global" | "primary_repo"): PolicyGlobalWarning => ({
    path: err.path,
    layer,
    detail: err.error,
    notifyTitle: `owlgate: invalid ${label} policy (ignored ${label} layer; gating active)`,
    notifyBody: `${err.error}. Fix ${err.path} and run \`owlgate config show\` to verify.`,
    issues: err.issues,
  });
  const toOk = (r: Extract<PolicyLoadResult, { ok: true }>, gw?: PolicyGlobalWarning, irw?: PolicyGlobalWarning): Extract<HookPolicyResolution, { passThrough: false }> => ({
    passThrough: false, source: r.source, path: r.path, policy: r.policy, layers: r.layers, fieldSources: r.fieldSources, globalRelaxations: r.globalRelaxations,
    ...(r.inheritedRepoRelaxations ? { inheritedRepoRelaxations: r.inheritedRepoRelaxations } : {}), ...(gw ? { globalWarning: gw } : {}), ...(irw ? { inheritedRepoWarning: irw } : {}),
  });
  let cur = loadPolicy(repoRoot, options);
  if (cur.ok) return toOk(cur);
  let gw: PolicyGlobalWarning | undefined, irw: PolicyGlobalWarning | undefined, opts: LoadPolicyOptions = { ...options };
  for (let i = 0; i < 2 && !cur.ok; i += 1) {
    if (cur.source === "global" && !gw) { gw = mkWarn(cur, "global", "global"); opts = { ...opts, ignoreGlobal: true }; }
    else if (cur.inheritedFromPrimary && !irw) { irw = mkWarn(cur, "primary repo", "primary_repo"); opts = { ...opts, repoPolicyOverride: null }; }
    else break;
    cur = loadPolicy(repoRoot, opts);
  }
  return cur.ok ? toOk(cur, gw, irw) : { passThrough: true, path: cur.path, errorDetail: cur.error, notifyTitle: "owlgate: invalid policy config (allowed through)", notifyBody: `${cur.error}. Fix it and run \`owlgate policy test\` to verify.`, issues: cur.issues };
}

export function mergeL2RuleSetsMonotonic(baseline: L2RuleSet, extra: L2RuleSet): L2RuleSet {
  const dedupe = <T,>(base: readonly T[], add: readonly T[], keyFn: (x: T) => string): readonly T[] => {
    const seen = new Set(base.map(keyFn));
    const out = [...base];
    for (const item of add) {
      const k = keyFn(item);
      if (!seen.has(k)) { seen.add(k); out.push(item); }
    }
    return out;
  };
  const pathKey = (r: L2RuleSet["path_globs"][number]) => `${r.id}\0${r.pattern}`;
  const freezePath = (r: L2RuleSet["path_globs"][number]) => Object.freeze({ ...r, ...(r.exclude ? { exclude: Object.freeze([...r.exclude]) } : {}) });
  const mergedPaths = baseline.path_globs.map(freezePath);
  const indexByKey = new Map<string, number>(mergedPaths.map((r, i) => [pathKey(r), i]));
  for (const item of extra.path_globs) {
    const k = pathKey(item);
    const existingIdx = indexByKey.get(k);
    if (existingIdx === undefined) {
      indexByKey.set(k, mergedPaths.length);
      mergedPaths.push(freezePath(item));
      continue;
    }
    // Monotonic merge: never weaken review_mode ("block" -> "warn") or widen baseline exclude;
    // allow repo overlays to tighten a baseline "warn" rule up to "block".
    const cur = mergedPaths[existingIdx]!;
    if ((cur.review_mode ?? "block") === "warn" && (item.review_mode ?? "block") === "block") {
      mergedPaths[existingIdx] = freezePath({ ...cur, review_mode: "block" });
    }
  }
  return {
    version: 1,
    path_globs: mergedPaths,
    command_patterns: dedupe(baseline.command_patterns, extra.command_patterns, (r) => `${r.id}\0${r.regex}`),
    change_types: dedupe(baseline.change_types, extra.change_types, (r) => `${r.id}\0${r.type}`),
  };
}

export function loadTrustedBaselineL2Rules(): L2RuleSet {
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  if (packaged) return loadL2RulesFromYaml(packaged);
  if (cachedBaselineL2) return cloneL2RuleSet(cachedBaselineL2);
  const embedded = getEmbeddedPackagedAssets()["policy/l2-rules.yaml"];
  if (embedded) return cloneL2RuleSet((cachedBaselineL2 = parseL2RulesYaml(embedded, "<embedded:policy/l2-rules.yaml>")));
  throw new Error("Trusted baseline policy/l2-rules.yaml is missing from both package and embedded assets.");
}

export const isDelegationRelaxationOnlyError = (issues: readonly PolicyFieldIssue[]): boolean =>
  issues.length > 0 && issues.every((i) => i.path === "/delegation" && i.keyword === "gate_relaxation");

export function loadBundledL2Rules(repoRoot?: string): L2RuleSet {
  const baseline = loadTrustedBaselineL2Rules();
  if (!repoRoot) return baseline;
  const repoRules = join(repoRoot, "policy", "l2-rules.yaml");
  if (!existsSync(repoRules)) return baseline;
  return mergeL2RuleSetsMonotonic(baseline, loadL2RulesFromYaml(repoRules));
}
