import { existsSync } from "node:fs";
import {
  computePolicyFileHash, evaluateGlobalLayer, loadPolicy, parsePolicyOverlayFile, resolveEffectiveRepoPolicyPath, resolveGlobalPolicyPath, type PolicyLoadResult,
} from "../adapters/fs/policy.js";
import { formatRubricCatalogViews, loadRubricCatalog } from "../adapters/fs/rubrics.js";
import { detectRedundantRepoKeys } from "./setup.js";

/** Reads the policy, as one layer or as all layers together. */
type Env = NodeJS.ProcessEnv | undefined;

export function describePolicy(loaded: PolicyLoadResult) {
  if (!loaded.ok) return { ok: false, source: loaded.source, path: loaded.path, error: loaded.error } as const;
  const { source, path, layers, fieldSources, rubricFieldSources, hashes, warnings, policy } = loaded;
  return { ok: true, source, path, layers, fieldSources, rubricFieldSources, hashes, ...(warnings.length > 0 ? { warnings } : {}), policy } as const;
}

/** `repoRoot` null means the owner's own layer. Returns null when this machine has no place for it. */
export const resolvePolicyPath = (repoRoot: string | null, env: Env): string | null => repoRoot ? resolveEffectiveRepoPolicyPath(repoRoot) : resolveGlobalPolicyPath(env);

export function readPolicyLayer(path: string, scope: "global" | "repo", repoRoot: string | null, env: Env) {
  const exists = existsSync(path), parsed = exists ? parsePolicyOverlayFile(path, scope) : null;
  const hash = parsed?.ok ? parsed.sha256 : exists ? computePolicyFileHash(path) : null;
  const hashes = scope === "global" ? { global: hash, repo: computePolicyFileHash(repoRoot && resolvePolicyPath(repoRoot, env)) } : { global: computePolicyFileHash(resolvePolicyPath(null, env)), repo: hash };
  if (parsed && !parsed.ok) return { ok: false, scope, path, exists, hashes, error: parsed.err.error } as const;
  const raw = { scope, path, exists, hash, hashes, layer: parsed?.overlay ?? {} };
  if (scope === "repo") return raw;
  const effective = describePolicy(evaluateGlobalLayer(parsed && { path, parsed }));
  // Older paired readers only see ok and error beside the raw layer.
  return { ...raw, effective, ok: effective.ok, ...(!effective.ok ? { error: effective.error } : {}) };
}

/** `repoRoot` null leaves the repository's layer out. */
export function readEffectivePolicy(cwd: string, repoRoot: string | null, env: Env) {
  const envOpt = env ? { env } : {}, loaded: PolicyLoadResult = loadPolicy(repoRoot ?? cwd, repoRoot ? envOpt : { ...envOpt, repoPolicyOverride: null });
  if (!loaded.ok) return { error: loaded.error, path: loaded.path };
  const catalog = loadRubricCatalog({ repoRoot, repoMode: repoRoot ? "worktree" : "none", ...envOpt }), redundantRepoKeys = repoRoot ? detectRedundantRepoKeys(repoRoot, loaded.layers, env) : [];
  const advice = redundantRepoKeys.length > 0 ? [`Repo policy keys duplicate lower layers and can be removed to inherit: owlgate config unset --scope repo ${redundantRepoKeys.join(" ")}`] : [];
  return { loaded, redundantRepoKeys, rubricsCatalog: formatRubricCatalogViews(catalog.docs), warnings: [...loaded.warnings, ...catalog.warnings, ...advice] };
}
