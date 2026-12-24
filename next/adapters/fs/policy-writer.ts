import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { validateOwlGatePolicyOverlay, type OwlGatePolicy, type OwlGatePolicyOverlay } from "../../contracts/index.js";
import { deleteNested, normalizeLayer, patchLayer, type PolicyFields, promoteFields, setNested } from "../../kernel/policy-edit.js";
import { hasL2HumanGuardRule } from "../../kernel/risk.js";
import { ensureRepoBackupExcluded, writePolicyFileAtomic } from "./atomic-write.js";
import { withPolicyFileLocks } from "./file-lock.js";
import { resolveWriteTarget } from "./path.js";
import { findScopeProblem, formatIssues, parsePolicyOverlayFile, sha256Of } from "./policy-file.js";
import { POLICY_REL_PATH, resolveEffectiveRepoPolicyRoot, resolveGlobalPolicyPath } from "./policy-paths.js";
import { loadPolicy } from "./policy.js";

export { findRedundantRepoOverrides } from "../../kernel/policy-edit.js";
export { type AtomicWriteIo, writePolicyFileAtomic } from "./atomic-write.js";

export type WritablePolicyScope = "global" | "repo";
export type PolicyWriteErrorCode = "POLICY_CONFLICT" | "POLICY_CONFIG_ERROR" | "INVALID_POLICY_VALUE" | "GATE_RELAXATION_FORBIDDEN" | "KEY_NOT_FOUND" | "IO_ERROR";
interface PolicyWritten { readonly ok: true; readonly path: string; readonly hash: string; readonly layer: OwlGatePolicyOverlay; readonly policy: OwlGatePolicy; readonly warnings: readonly string[] }
interface WriteErr { readonly ok: false; readonly code: PolicyWriteErrorCode; readonly error: string }
export type PolicyWriteResult = PolicyWritten | WriteErr;

interface HostInput { readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform }
interface BaseWriteInput extends HostInput { readonly repoRoot?: string | null; readonly scope: WritablePolicyScope; readonly expectHash?: string; readonly expectPath?: string }

/** The policy file that a write changes. `repoRoot` is the checkout that holds it, for a repository's policy. */
interface Target { readonly ok: true; readonly input: BaseWriteInput; readonly path: string; readonly repoRoot?: string }
interface LoadedLayer { readonly ok: true; readonly hash: string | null; readonly fields: PolicyFields }
interface PreparedLayer { readonly ok: true; readonly overlay: OwlGatePolicyOverlay; readonly yaml: string }

const fail = (code: PolicyWriteErrorCode, error: string): WriteErr => ({ ok: false, code, error });

/** Two spellings of the same file give the same text, also before the file is there. */
function canonicalPath(filePath: string, platform: NodeJS.Platform = process.platform): string {
  let existing = resolve(filePath);
  const missing: string[] = [];
  while (!existsSync(existing) && dirname(existing) !== existing) {
    missing.unshift(basename(existing));
    existing = dirname(existing);
  }
  try { existing = realpathSync.native(existing); } catch {}
  const full = join(existing, ...missing), isWindowsPath = platform === "win32" || /^[A-Za-z]:[\\/]/.test(full) || full.startsWith("\\\\");
  return isWindowsPath ? full.replaceAll("/", "\\").toLowerCase() : full;
}

function resolveTarget(input: BaseWriteInput): Target | WriteErr {
  if (input.scope === "global") {
    const path = resolveGlobalPolicyPath(input.env, input.platform);
    return path ? { ok: true, input, path } : fail("POLICY_CONFIG_ERROR", "Unable to resolve global policy path (no HOME, XDG_CONFIG_HOME, APPDATA, or OWLGATE_GLOBAL_POLICY_PATH set).");
  }
  if (!input.repoRoot) return fail("POLICY_CONFIG_ERROR", "repoRoot is required for repo policy scope.");
  const repoRoot = resolveEffectiveRepoPolicyRoot(input.repoRoot);
  return { ok: true, input, path: join(repoRoot, POLICY_REL_PATH), repoRoot };
}

/** What is wrong when the file is not the one that the caller has seen. `actual` is null when there is no file. */
function findConflict({ input: { expectHash }, path }: Target, actual: string | null): WriteErr | null {
  if (expectHash === undefined || expectHash === (actual ?? "absent")) return null;
  return fail("POLICY_CONFLICT", actual === null
    ? `Expected hash ${expectHash} for ${path}, but file does not exist (use --expect-hash absent).`
    : `Policy file ${path} changed concurrently (expected ${expectHash}, actual ${actual}).`);
}

function loadLayer(target: Target): LoadedLayer | WriteErr {
  const { input: { expectPath, platform, scope }, path } = target;
  if (expectPath?.trim() && canonicalPath(path, platform) !== canonicalPath(expectPath, platform)) return fail("POLICY_CONFLICT", `Policy target changed (expected ${expectPath}, actual ${path}).`);
  if (!existsSync(path)) return findConflict(target, null) ?? { ok: true, hash: null, fields: {} };
  const parsed = parsePolicyOverlayFile(path, scope);
  if (parsed.ok) return findConflict(target, parsed.sha256) ?? { ok: true, hash: parsed.sha256, fields: structuredClone(parsed.overlay) as PolicyFields };
  return (target.input.expectHash === undefined ? null : findConflict(target, sha256Of(readFileSync(path)))) ?? fail("POLICY_CONFIG_ERROR", parsed.err.error);
}

function prepareLayer({ input: { scope }, path }: Target, fields: PolicyFields): PreparedLayer | WriteErr {
  const checked = validateOwlGatePolicyOverlay(normalizeLayer(fields));
  if (!checked.ok) return fail("INVALID_POLICY_VALUE", `Invalid policy overlay for ${path}: ${formatIssues(checked.issues)}`);
  const overlay = checked.value, problem = findScopeProblem(overlay, scope);
  if (problem) {
    return fail("INVALID_POLICY_VALUE", {
      delegation: `Repo policy ${path} cannot set global-only delegation keys: ${problem.names}.`,
      timezone: `Invalid IANA timezone "${problem.names}" in ${path}.`,
      plan_rule: "oracle.require_plan_for is a repository-only rule.",
    }[problem.kind]);
  }
  if (scope === "global" && overlay.rules !== undefined && !hasL2HumanGuardRule({ version: 1, roles: { oracle: [], reviewer: [] }, rules: overlay.rules })) {
    return fail("GATE_RELAXATION_FORBIDDEN", `Global policy ${path} cannot remove { when: { risk: L2 }, then: { action: human } } (INV-18).`);
  }
  return { ok: true, overlay, yaml: stringifyYaml(overlay) };
}

/** The merged policy with this layer in it. With `yaml`, as it would be once that is the content of the repository's file. */
function loadMerged({ input: { env, platform, repoRoot, scope }, path }: Target, yaml?: string) {
  return loadPolicy(repoRoot ?? dirname(path), {
    ...(env ? { env } : {}), ...(platform ? { platform } : {}),
    ...(scope === "global" ? { repoPolicyOverride: null } : yaml !== undefined ? { repoPolicyOverride: { raw: yaml, path } } : {}),
  });
}

function reportLayer(target: Target, hash: string, layer: OwlGatePolicyOverlay): PolicyWriteResult {
  const merged = loadMerged(target);
  return merged.ok ? { ok: true, path: target.path, hash, layer, policy: merged.policy, warnings: merged.warnings } : fail("POLICY_CONFIG_ERROR", merged.error);
}

function commitLayer(target: Target, { overlay, yaml }: PreparedLayer): PolicyWriteResult {
  const { path, repoRoot } = target, isRepo = target.input.scope === "repo", trial = isRepo ? loadMerged(target, yaml) : null;
  if (trial && !trial.ok) return fail(trial.issues.some((i) => i.keyword === "gate_relaxation") ? "GATE_RELAXATION_FORBIDDEN" : "POLICY_CONFIG_ERROR", trial.error);
  // A global policy kept in a dotfiles repo stays a symlink. A repo policy symlink is never followed: a checkout could point it anywhere.
  try { writePolicyFileAtomic(isRepo ? path : resolveWriteTarget(path), yaml, repoRoot); } catch (err) {
    return fail("IO_ERROR", `Failed to write ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return reportLayer(target, sha256Of(yaml), overlay);
}

function withLocks<T>(targets: readonly Target[], run: () => T | WriteErr): T | WriteErr {
  const repo = targets.find((t) => t.repoRoot), locked = withPolicyFileLocks(targets.map((t) => t.path), repo ? (path) => { if (path === resolve(repo.path)) ensureRepoBackupExcluded(repo.repoRoot!); } : undefined, run);
  return locked.ok ? locked.value : locked;
}

/** Changes one policy file under its lock. `edit` changes the fields, or returns the result when there is nothing to write. */
function editLayer(input: BaseWriteInput, edit: (fields: PolicyFields, target: Target, loaded: LoadedLayer) => PolicyWriteResult | null): PolicyWriteResult {
  const target = resolveTarget(input);
  if (!target.ok) return target;
  return withLocks([target], () => {
    const loaded = loadLayer(target);
    if (!loaded.ok) return loaded;
    const fields = structuredClone(loaded.fields), early = edit(fields, target, loaded);
    if (early) return early;
    const prepared = prepareLayer(target, fields);
    return prepared.ok ? commitLayer(target, prepared) : prepared;
  });
}

export function applyPolicyPatch(input: BaseWriteInput & { readonly patch: PolicyFields }): PolicyWriteResult {
  const checked = validateOwlGatePolicyOverlay(input.patch);
  if (!checked.ok) return fail("INVALID_POLICY_VALUE", `Invalid policy patch: ${formatIssues(checked.issues)}`);
  return editLayer(input, (fields) => {
    patchLayer(fields, input.patch);
    return null;
  });
}

export const setPolicyKey = (input: BaseWriteInput & { readonly key: string; readonly value: unknown }): PolicyWriteResult =>
  editLayer(input, (fields) => (setNested(fields, input.key, input.value) ? null : fail("INVALID_POLICY_VALUE", `Invalid policy key "${input.key}".`)));

export const unsetPolicyKeys = (input: BaseWriteInput & { readonly keys: readonly string[] }): PolicyWriteResult =>
  editLayer(input, (fields, target, loaded) => (input.keys.filter((key) => deleteNested(fields, key)).length > 0 ? null : reportLayer(target, loaded.hash ?? "", loaded.fields as OwlGatePolicyOverlay)));

export interface PolicyPromoted {
  readonly ok: true; readonly promotedKeys: readonly string[]; readonly globalPath: string; readonly repoPath: string; readonly globalHash: string; readonly repoHash: string;
  readonly policy: OwlGatePolicy; readonly warnings: readonly string[];
}

/** Moves fields to the user's own policy. Both files are checked before the first one is written. */
export function promotePolicyKeys(input: HostInput & {
  readonly repoRoot: string; readonly keys: readonly string[]; readonly expectRepoHash?: string; readonly expectGlobalHash?: string; readonly expectRepoPath?: string;
}): PolicyPromoted | WriteErr {
  const { repoRoot, keys, expectRepoHash, expectGlobalHash, expectRepoPath, ...host } = input;
  const repo = resolveTarget({ ...host, repoRoot, scope: "repo", ...(expectRepoHash !== undefined ? { expectHash: expectRepoHash } : {}), ...(expectRepoPath !== undefined ? { expectPath: expectRepoPath } : {}) });
  if (!repo.ok) return repo;
  const global = resolveTarget({ ...host, repoRoot, scope: "global", ...(expectGlobalHash !== undefined ? { expectHash: expectGlobalHash } : {}) });
  if (!global.ok) return global;
  return withLocks<PolicyPromoted>([repo, global], () => {
    const repoLayer = loadLayer(repo);
    if (!repoLayer.ok) return repoLayer;
    const globalLayer = loadLayer(global);
    if (!globalLayer.ok) return globalLayer;
    const next = promoteFields(repoLayer.fields, globalLayer.fields, keys);
    if ("error" in next) return fail("INVALID_POLICY_VALUE", next.error);
    if (next.promoted.length === 0) return fail("KEY_NOT_FOUND", `None of the requested keys exist in ${repo.path}: ${keys.join(", ")}`);
    const nextGlobal = prepareLayer(global, next.global);
    if (!nextGlobal.ok) return nextGlobal;
    const nextRepo = prepareLayer(repo, next.repo);
    if (!nextRepo.ok) return nextRepo;
    const inGlobal = commitLayer(global, nextGlobal);
    if (!inGlobal.ok) return inGlobal;
    const inRepo = commitLayer(repo, nextRepo);
    if (!inRepo.ok) return inRepo;
    return {
      ok: true, promotedKeys: next.promoted, globalPath: inGlobal.path, repoPath: inRepo.path, globalHash: inGlobal.hash, repoHash: inRepo.hash, policy: inRepo.policy,
      warnings: [...inRepo.warnings, `Promoted ${next.promoted.join(", ")} to global policy ${inGlobal.path}: merged result for this repo is unchanged, and defaults for other repos on this host are updated.`],
    };
  });
}
