import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { validateOwlGatePolicy, type OwlGatePolicy } from "../../contracts/index.js";
import { applyPolicyOverlayLayer, type PolicyLayerSource, type RubricFieldSources, startPolicyLayers } from "../../kernel/policy-layers.js";
import { detectDelegationRelaxation, detectPolicyRelaxation, hasL2HumanGuardRule } from "../../kernel/risk.js";
import { isSameFsPath } from "../git/index.js";
import { PicomatchGlobMatcher } from "./l2-rules.js";
import { failLoad, formatIssues, type OverlayParseResult, parseOverlayRaw, parsePolicyOverlayFile, parsePolicyYaml, type PolicyFieldIssue, type PolicyLoadError, readPolicyYaml } from "./policy-file.js";
import { EMBEDDED_DEFAULT_POLICY_PATH, getEmbeddedDefaultPolicyRaw, POLICY_REL_PATH, resolveDefaultPolicyPath, resolveEffectiveRepoPolicyRoot, resolveGlobalPolicyPath } from "./policy-paths.js";

export { applyPolicyOverlayLayer, DELEGATION_KEYS, ORACLE_SCALAR_KEYS, type PolicyLayerSource, REVIEW_SCALAR_KEYS, type RubricFieldSources } from "../../kernel/policy-layers.js";
export { parseOverlayRaw, parsePolicyOverlayFile, type PolicyFieldIssue } from "./policy-file.js";
export * from "./policy-paths.js";
export { loadBundledL2Rules, loadTrustedBaselineL2Rules, mergeL2RuleSetsMonotonic } from "./trusted-l2-rules.js";

export interface PolicyLayers { readonly global?: string; readonly repo?: string; }
export interface PolicyLayerRawOverride { readonly raw: string; readonly path: string; }
export interface LoadPolicyOptions { readonly globalPolicyPath?: string | null; readonly ignoreGlobal?: boolean; readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform; readonly defaultPolicyOverride?: PolicyLayerRawOverride; readonly repoPolicyOverride?: PolicyLayerRawOverride | null; }
export interface PolicyGlobalWarning {
  readonly path: string;
  readonly notifyTitle: string;
  readonly notifyBody: string;
  readonly issues: readonly PolicyFieldIssue[];
  readonly layer?: "global" | "primary_repo";
  readonly detail?: string;
}
interface LoadedPolicy {
  readonly source: PolicyLayerSource; readonly path: string; readonly policy: OwlGatePolicy; readonly layers: PolicyLayers;
  readonly fieldSources: Readonly<Record<string, PolicyLayerSource>>; readonly rubricFieldSources: Readonly<Record<string, RubricFieldSources>>;
  readonly globalRelaxations: readonly string[]; readonly inheritedRepoRelaxations?: readonly string[];
}
export type PolicyLoadResult = LoadedPolicy & { readonly ok: true; readonly hashes: { readonly global: string | null; readonly repo: string | null }; readonly warnings: readonly string[] } | PolicyLoadError;
export type HookPolicyResolution =
  | LoadedPolicy & { readonly passThrough: false; readonly globalWarning?: PolicyGlobalWarning; readonly inheritedRepoWarning?: PolicyGlobalWarning }
  | { readonly passThrough: true; readonly path: string; readonly notifyTitle: string; readonly notifyBody: string; readonly errorDetail?: string; readonly issues: readonly PolicyFieldIssue[] };

type DefaultPolicy = { readonly ok: true; readonly path: string; readonly policy: OwlGatePolicy } | PolicyLoadError;
const MAX_CACHED_DEFAULTS = 32, DEFAULTS = new Map<string, { readonly version: string; readonly policy: OwlGatePolicy }>();
const fileVersion = (path: string): string | null => {
  try {
    const { size, mtimeMs } = statSync(path);
    return `${size}:${mtimeMs}`;
  } catch { return null; }
};

function checkDefault(read: ReturnType<typeof readPolicyYaml>, path: string): DefaultPolicy {
  if (!read.ok) return read.err;
  const checked = validateOwlGatePolicy(read.parsed);
  return checked.ok ? { ok: true, path, policy: Object.freeze(checked.value) } : failLoad("default", path, `Invalid policy config in ${path}: ${formatIssues(checked.issues)}`, checked.issues);
}

function loadDefaultPolicy(repoRoot: string | null, override: PolicyLayerRawOverride | undefined): DefaultPolicy {
  if (override) return checkDefault(parsePolicyYaml(override.raw, override.path, "default"), override.path);
  const file = resolveDefaultPolicyPath(repoRoot), embedded = file ? null : getEmbeddedDefaultPolicyRaw(), path = file ?? EMBEDDED_DEFAULT_POLICY_PATH;
  if (!file && embedded === null) {
    return failLoad("default", repoRoot === null ? path : join(repoRoot, "policy", "default.yaml"), "Built-in default policy not found (expected policy/default.yaml).", [{ path: "/", keyword: "missing", message: "default policy file not found" }]);
  }
  const version = file ? fileVersion(file) : "embedded", cached = DEFAULTS.get(path);
  if (version && cached?.version === version) return { ok: true, path, policy: cached.policy };
  const loaded = checkDefault(file ? readPolicyYaml(file, "default") : parsePolicyYaml(embedded!, path, "default"), path);
  if (loaded.ok && version) {
    if (DEFAULTS.size >= MAX_CACHED_DEFAULTS) DEFAULTS.clear();
    DEFAULTS.set(path, { version, policy: loaded.policy });
  }
  return loaded;
}

type Layers = ReturnType<typeof startPolicyLayers>;
export type GlobalInput = { readonly path: string; readonly parsed: OverlayParseResult };
type GlobalLayer = { readonly ok: true; readonly path: string; readonly sha256: string; readonly policy: OwlGatePolicy; readonly relaxations: readonly string[] };

function applyGlobalLayer({ merged, fieldSources, rubricFieldSources }: Layers, base: OwlGatePolicy, { path, parsed }: GlobalInput): GlobalLayer | PolicyLoadError {
  if (!parsed.ok) return parsed.err;
  applyPolicyOverlayLayer(merged, fieldSources, parsed.overlay as Record<string, unknown>, "global", rubricFieldSources);
  const checked = validateOwlGatePolicy(merged);
  if (!checked.ok) return failLoad("global", path, `Invalid merged policy after global layer ${path}: ${formatIssues(checked.issues)}`, checked.issues);
  if (parsed.overlay.rules !== undefined && !hasL2HumanGuardRule(checked.value)) {
    return failLoad("global", path, `Global policy ${path} cannot remove the L2 human escalation rule (INV-18).`, [{ path: "/rules", keyword: "gate_relaxation", message: "global rules must keep { when: { risk: L2 }, then: { action: human } }" }]);
  }
  return { ok: true, path, sha256: parsed.sha256, policy: structuredClone(checked.value), relaxations: detectPolicyRelaxation({ previous: base, next: checked.value }, new PicomatchGlobMatcher()) };
}

/** The repository's own policy, or null when it has none. `inherited` is true for a worktree that uses the policy of the primary checkout. */
function findRepoLayer(repoRoot: string, override: PolicyLayerRawOverride | null | undefined): { readonly path: string; readonly inherited: boolean; readonly parsed: OverlayParseResult } | null {
  if (override === null) return null;
  if (override) return { path: override.path, inherited: false, parsed: parseOverlayRaw(override.raw, override.path, "repo") };
  const root = resolveEffectiveRepoPolicyRoot(repoRoot), path = join(root, POLICY_REL_PATH);
  return existsSync(path) ? { path, inherited: !isSameFsPath(root, repoRoot), parsed: parsePolicyOverlayFile(path, "repo") } : null;
}

function checkMerged({ merged }: Layers, source: PolicyLayerSource, path: string, below: OwlGatePolicy): { readonly ok: true; readonly policy: OwlGatePolicy } | PolicyLoadError {
  const checked = validateOwlGatePolicy(merged);
  if (!checked.ok) return failLoad(source, path, `Invalid merged policy config in ${path}: ${formatIssues(checked.issues)}`, checked.issues);
  const relaxed = source === "repo" ? detectDelegationRelaxation(below, checked.value, new PicomatchGlobMatcher()).join("; ") : "";
  if (!relaxed) return { ok: true, policy: checked.value };
  return failLoad("repo", path, `Repo policy ${path} cannot relax global delegation boundary: ${relaxed}`, [{ path: "/delegation", keyword: "gate_relaxation", message: relaxed }]);
}

function readGlobalLayer({ ignoreGlobal, globalPolicyPath, env, platform }: LoadPolicyOptions): GlobalInput | null {
  const path = ignoreGlobal ? null : globalPolicyPath !== undefined ? globalPolicyPath : resolveGlobalPolicyPath(env, platform);
  return path && existsSync(path) ? { path, parsed: parsePolicyOverlayFile(path, "global") } : null;
}

type RepoLayer = NonNullable<ReturnType<typeof findRepoLayer>>;
interface Relaxations { readonly globalRelaxations: readonly string[]; readonly inheritedRepoRelaxations?: readonly string[] }

function findRelaxations(global: GlobalLayer | null, repo: RepoLayer | null, below: OwlGatePolicy, policy: OwlGatePolicy): Relaxations {
  const inherited = repo?.inherited ? detectPolicyRelaxation({ previous: below, next: policy }, new PicomatchGlobMatcher()) : [];
  return { globalRelaxations: global?.relaxations ?? [], ...(inherited.length > 0 ? { inheritedRepoRelaxations: inherited } : {}) };
}

function describeRelaxations({ globalRelaxations, inheritedRepoRelaxations }: Relaxations, global: GlobalLayer | null, repo: RepoLayer | null): readonly string[] {
  return [
    ...(globalRelaxations.length > 0 ? [`Global policy ${global!.path} relaxed default gates: ${globalRelaxations.join("; ")}`] : []),
    ...(repo?.inherited ? [`Current worktree inherited primary repo policy: ${repo.path}`] : []),
    ...(inheritedRepoRelaxations ? [`Primary repo policy ${repo!.path} relaxed default gates: ${inheritedRepoRelaxations.join("; ")}`] : []),
  ];
}

function applyRepoLayer({ merged, fieldSources, rubricFieldSources }: Layers, { parsed, inherited }: RepoLayer): { readonly ok: true; readonly sha256: string } | PolicyLoadError {
  if (!parsed.ok) return { ...parsed.err, ...(inherited ? { inheritedFromPrimary: true } : {}) };
  applyPolicyOverlayLayer(merged, fieldSources, parsed.overlay as Record<string, unknown>, "repo", rubricFieldSources);
  return parsed;
}

export const loadPolicy = (repoRoot: string, options: LoadPolicyOptions = {}): PolicyLoadResult => loadLayers(repoRoot, options);
export const loadGlobalPolicy = (options: LoadPolicyOptions = {}): PolicyLoadResult => loadLayers(null, options);

/** Use the inspected overlay and hash together. The path may belong to another host. */
export const evaluateGlobalLayer = (input: GlobalInput | null): PolicyLoadResult => loadLayers(null, {}, input);

/** Reapplying a global layer to its own effective policy must preserve the values and their origins. */
export function reapplyGlobalLayer(input: GlobalInput | null, policy: unknown): Layers | null {
  const base = validateOwlGatePolicy(policy);
  if (!base.ok) return null;
  const layers = startPolicyLayers(base.value);
  if (input && !applyGlobalLayer(layers, base.value, input).ok) return null;
  return layers;
}

/** Check each layer before reading the next one. */
function loadLayers(repoRoot: string | null, options: LoadPolicyOptions, inspected?: GlobalInput | null): PolicyLoadResult {
  const base = loadDefaultPolicy(repoRoot, options.defaultPolicyOverride);
  if (!base.ok) return base;
  const layers = startPolicyLayers(base.policy), input = inspected === undefined ? readGlobalLayer(options) : inspected;
  const global = input && applyGlobalLayer(layers, base.policy, input);
  if (global && !global.ok) return global;
  const repo = repoRoot === null ? null : findRepoLayer(repoRoot, options.repoPolicyOverride), own = repo && applyRepoLayer(layers, repo);
  if (own && !own.ok) return own;
  const { source, path } = repo ? { source: "repo", path: repo.path } as const : global ? { source: "global", path: global.path } as const : { source: "default", path: base.path } as const;
  const below = global?.policy ?? base.policy, checked = checkMerged(layers, source, path, below);
  if (!checked.ok) return { ...checked, ...(repo?.inherited ? { inheritedFromPrimary: true } : {}) };
  const relaxations = findRelaxations(global, repo, below, checked.policy);
  return {
    ok: true, source, path, policy: checked.policy, layers: { ...(global ? { global: global.path } : {}), ...(repo ? { repo: repo.path } : {}) },
    hashes: { global: global?.sha256 ?? null, repo: own?.sha256 ?? null }, fieldSources: layers.fieldSources, rubricFieldSources: layers.rubricFieldSources, warnings: describeRelaxations(relaxations, global, repo), ...relaxations,
  };
}

const ignoredLayer = ({ path, error, issues }: PolicyLoadError, label: string, layer: "global" | "primary_repo"): PolicyGlobalWarning => ({
  path, layer, detail: error, issues,
  notifyTitle: `owlgate: invalid ${label} policy (ignored ${label} layer; gating active)`, notifyBody: `${error}. Fix ${path} and run \`owlgate config show\` to verify.`,
});

/** A hook keeps its gate when a layer that the repository does not control is broken. With a broken policy of its own it lets the command through. */
export function resolvePolicyForHook(repoRoot: string, options: LoadPolicyOptions = {}): HookPolicyResolution {
  let loaded = loadPolicy(repoRoot, options), without = options, globalWarning: PolicyGlobalWarning | undefined, inheritedRepoWarning: PolicyGlobalWarning | undefined;
  while (!loaded.ok) {
    if (loaded.source === "global" && !globalWarning) {
      globalWarning = ignoredLayer(loaded, "global", "global");
      without = { ...without, ignoreGlobal: true };
    } else if (loaded.inheritedFromPrimary && !inheritedRepoWarning) {
      inheritedRepoWarning = ignoredLayer(loaded, "primary repo", "primary_repo");
      without = { ...without, repoPolicyOverride: null };
    } else {
      const { path, error, issues } = loaded;
      return { passThrough: true, path, errorDetail: error, notifyTitle: "owlgate: invalid policy config (allowed through)", notifyBody: `${error}. Fix it and run \`owlgate policy test\` to verify.`, issues };
    }
    loaded = loadPolicy(repoRoot, without);
  }
  const { ok: _ok, hashes: _hashes, warnings: _warnings, ...policy } = loaded;
  return { passThrough: false, ...policy, ...(globalWarning ? { globalWarning } : {}), ...(inheritedRepoWarning ? { inheritedRepoWarning } : {}) };
}

export const isDelegationRelaxationOnlyError = (issues: readonly PolicyFieldIssue[]): boolean =>
  issues.length > 0 && issues.every((i) => i.path === "/delegation" && i.keyword === "gate_relaxation");
