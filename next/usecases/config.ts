import { existsSync } from "node:fs";
import {
  computePolicyFileHash, loadPolicy, parsePolicyOverlayFile, resolveEffectiveRepoPolicyPath, resolveGlobalPolicyPath, type PolicyLoadResult,
} from "../adapters/fs/policy.js";
import { formatRubricCatalogViews, loadRubricCatalog } from "../adapters/fs/rubrics.js";
import type { OwlGatePolicyOverlay } from "../contracts/index.js";
import { detectRedundantRepoKeys } from "./setup.js";

/** Reads the policy, as one layer or as all layers together. */
type Env = NodeJS.ProcessEnv | undefined;
export interface PolicyLayer { readonly path: string; readonly exists: boolean; readonly hash: string | null; readonly hashes: { readonly global: string | null; readonly repo: string | null }; readonly layer: OwlGatePolicyOverlay }
export interface UnreadablePolicy { readonly error: string; readonly path: string; readonly hashes: PolicyLayer["hashes"] }

/** `repoRoot` null means the owner's own layer. Returns null when this machine has no place for it. */
export const resolvePolicyPath = (repoRoot: string | null, env: Env): string | null => repoRoot ? resolveEffectiveRepoPolicyPath(repoRoot) : resolveGlobalPolicyPath(env);

export function readPolicyLayer(path: string, scope: "global" | "repo", repoRoot: string | null, env: Env): PolicyLayer | UnreadablePolicy {
  const exists = existsSync(path), parsed = exists ? parsePolicyOverlayFile(path, scope) : null, hash = parsed?.ok ? parsed.sha256 : computePolicyFileHash(path), hashAt = (other: string | null) => computePolicyFileHash(other);
  const hashes = scope === "global" ? { global: hash, repo: hashAt(repoRoot && resolvePolicyPath(repoRoot, env)) } : { global: hashAt(resolvePolicyPath(null, env)), repo: hash };
  if (parsed && !parsed.ok) return { error: parsed.err.error, path: parsed.err.path, hashes };
  return { path, exists, hash, hashes, layer: parsed?.ok ? parsed.overlay : {} };
}

/** `repoRoot` null leaves the repository's layer out. */
export function readEffectivePolicy(cwd: string, repoRoot: string | null, env: Env) {
  const envOpt = env ? { env } : {}, loaded: PolicyLoadResult = loadPolicy(repoRoot ?? cwd, repoRoot ? envOpt : { ...envOpt, repoPolicyOverride: null });
  if (!loaded.ok) return { error: loaded.error, path: loaded.path };
  const catalog = loadRubricCatalog({ repoRoot, repoMode: repoRoot ? "worktree" : "none", ...envOpt }), redundantRepoKeys = repoRoot ? detectRedundantRepoKeys(repoRoot, loaded.layers, env) : [];
  const advice = redundantRepoKeys.length > 0 ? [`Repo policy keys duplicate lower layers and can be removed to inherit: owlgate config unset --scope repo ${redundantRepoKeys.join(" ")}`] : [];
  return { loaded, redundantRepoKeys, rubricsCatalog: formatRubricCatalogViews(catalog.docs), warnings: [...loaded.warnings, ...catalog.warnings, ...advice] };
}
