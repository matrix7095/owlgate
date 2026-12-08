import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  computePolicyFileHash,
  loadPolicy,
  resolveGlobalPolicyPath,
  REVIEW_SCALAR_KEYS,
} from "../../adapters/fs/policy.js";
import { applyPolicyPatch, promotePolicyKeys, unsetPolicyKeys } from "../../adapters/fs/policy-writer.js";
import { resolveRepoRoot } from "../../adapters/git/index.js";
import { validateOwlGatePolicy, type OwlGatePolicy } from "../../contracts/index.js";
import { DEFAULT_REVIEW_CONFIG, resolveCrossFamilyConfig } from "../../kernel/policy.js";
import {
  emptyPolicySummary,
  policyObjectToSummaryView,
  type PolicyFieldSource,
  type PolicySavePatch,
  type PolicySummaryView,
} from "./v1-panel-service.js";

export type PolicyScope = "global" | "repo";
type FamilyMode = "prefer_cross" | "require_cross" | "any";
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const asFamily = (v: unknown): FamilyMode | undefined => (v === "prefer_cross" || v === "require_cross" || v === "any" ? v : undefined);

export function resolveLocalGlobalPolicyPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  return resolveGlobalPolicyPath(env, platform) ?? join(tmpdir(), "owlgate-policy.yaml");
}

export function computeLocalFileHash(filePath: string): string | null {
  return computePolicyFileHash(filePath);
}

export function parsePolicyObjectCompat(
  raw: unknown,
  source: "repo" | "global" | "default",
  path: string,
  meta: {
    readonly layers?: { readonly global?: string | null; readonly repo?: string | null };
    readonly fieldSources?: Readonly<Record<string, PolicyFieldSource>>;
    readonly hashes?: { readonly global: string | null; readonly repo: string | null };
  } = {},
): PolicySummaryView | null {
  const checked = validateOwlGatePolicy(raw);
  if (!checked.ok) return null;
  const base = policyObjectToSummaryView(checked.value as OwlGatePolicy, source, path);
  const cf = resolveCrossFamilyConfig(checked.value as OwlGatePolicy);
  return {
    ...base,
    reviewerFamily: cf.reviewer,
    crossFamily: cf,
    ...(meta.layers ? { layers: meta.layers } : {}),
    ...(meta.fieldSources ? { fieldSources: meta.fieldSources } : {}),
    ...(meta.hashes ? { hashes: meta.hashes } : {}),
  };
}

export function mergeScopedPolicyOverlays(
  globalOverlay: Record<string, unknown>,
  repoOverlay: Record<string, unknown>,
  meta: {
    readonly globalPath: string;
    readonly repoPath: string | null;
    readonly globalExists: boolean;
    readonly repoExists: boolean;
    readonly hashes: { readonly global: string | null; readonly repo: string | null };
  },
): PolicySummaryView {
  const def = loadPolicy(join(tmpdir(), "owlgate-default-only-nonexistent"), { ignoreGlobal: true, repoPolicyOverride: null });
  const merged: Record<string, unknown> = def.ok
    ? (structuredClone(def.policy) as unknown as Record<string, unknown>)
    : { version: 1, enforce: true, review: { ...DEFAULT_REVIEW_CONFIG }, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] };
  const fieldSources: Record<string, PolicyFieldSource> = {
    enforce: "default",
    "cross_family.reviewer": "default",
    "cross_family.oracle": "default",
    "roles.reviewer": "default",
    "roles.oracle": "default",
    rules: "default",
  };
  for (const k of REVIEW_SCALAR_KEYS) fieldSources[`review.${k}`] = "default";

  const applyLayer = (ov: Record<string, unknown>, src: "global" | "repo") => {
    if (typeof ov["enforce"] === "boolean") { merged["enforce"] = ov["enforce"]; fieldSources["enforce"] = src; }
    const review = isObj(merged["review"]) ? { ...merged["review"] } : {};
    if (isObj(ov["review"])) {
      for (const k of REVIEW_SCALAR_KEYS) if (ov["review"][k] !== undefined) { review[k] = ov["review"][k]; fieldSources[`review.${k}`] = src; }
      const legacyF = asFamily(ov["review"]["reviewer_family"]);
      if (legacyF) { review["reviewer_family"] = legacyF; fieldSources["cross_family.reviewer"] = src; }
    }
    merged["review"] = review;
    const cf = isObj(merged["cross_family"]) ? { ...merged["cross_family"] } : { reviewer: asFamily(review["reviewer_family"]) ?? "prefer_cross", oracle: "prefer_cross" };
    const rawCf = isObj(ov["cross_family"]) ? ov["cross_family"] : undefined;
    const revF = asFamily(rawCf?.["reviewer"]) ?? (isObj(ov["review"]) ? asFamily(ov["review"]["reviewer_family"]) : undefined);
    const oraF = asFamily(rawCf?.["oracle"]);
    if (revF) { cf["reviewer"] = revF; delete review["reviewer_family"]; fieldSources["cross_family.reviewer"] = src; }
    if (oraF) { cf["oracle"] = oraF; fieldSources["cross_family.oracle"] = src; }
    merged["cross_family"] = cf;
    const roles = isObj(merged["roles"]) ? { ...merged["roles"] } : {};
    if (isObj(ov["roles"])) {
      if (Array.isArray(ov["roles"]["reviewer"])) { roles["reviewer"] = ov["roles"]["reviewer"]; fieldSources["roles.reviewer"] = src; }
      if (Array.isArray(ov["roles"]["oracle"])) { roles["oracle"] = ov["roles"]["oracle"]; fieldSources["roles.oracle"] = src; }
    }
    merged["roles"] = roles;
    if (Array.isArray(ov["rules"])) { merged["rules"] = ov["rules"]; fieldSources["rules"] = src; }
  };

  if (meta.globalExists) applyLayer(globalOverlay, "global");
  if (meta.repoExists) applyLayer(repoOverlay, "repo");
  const source: "repo" | "global" | "default" = meta.repoExists ? "repo" : meta.globalExists ? "global" : "default";
  const path = meta.repoExists && meta.repoPath ? meta.repoPath : meta.globalExists ? meta.globalPath : (def.ok ? def.path : "policy/default.yaml");
  const layers = { global: meta.globalExists ? meta.globalPath : null, repo: meta.repoExists && meta.repoPath ? meta.repoPath : null };
  return parsePolicyObjectCompat(merged, source, path, { layers, fieldSources, hashes: meta.hashes }) ?? emptyPolicySummary("error", path, "合并策略配置失败");
}

export function loadLocalScopedPolicy(
  scope: PolicyScope,
  repoPath: string | null,
  opts: { readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform } = {},
): PolicySummaryView {
  let resolvedRepo = join(tmpdir(), "owlgate-global-only-nonexistent");
  if (scope === "repo" && repoPath) {
    try { resolvedRepo = resolveRepoRoot(repoPath); } catch { resolvedRepo = repoPath; }
  }
  const loaded = loadPolicy(resolvedRepo, {
    ...(scope === "global" ? { repoPolicyOverride: null } : {}),
    ...(opts.env ? { env: opts.env } : {}),
    ...(opts.platform ? { platform: opts.platform } : {}),
  });
  if (!loaded.ok) {
    return emptyPolicySummary("error", loaded.path, loaded.error);
  }
  const base = policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path);
  return {
    ...base,
    layers: { global: loaded.layers.global ?? null, repo: loaded.layers.repo ?? null },
    fieldSources: loaded.fieldSources,
    hashes: loaded.hashes,
  };
}

type LocalMutationResult =
  | { readonly ok: true; readonly path: string; readonly hash?: string }
  | { readonly ok: false; readonly conflict?: boolean; readonly error: string };

const CONFLICT_MESSAGE = "文件已被其他地方修改，已重新读取";
const TARGET_CONFLICT_MESSAGE = "策略目标文件已变更，已重新读取当前有效策略";

function mapWriteResult(res: ReturnType<typeof applyPolicyPatch>): LocalMutationResult {
  if (res.ok) return { ok: true, path: res.path, hash: res.hash };
  return res.code === "POLICY_CONFLICT"
    ? {
        ok: false,
        conflict: true,
        error: res.error.startsWith("Policy target changed") ? TARGET_CONFLICT_MESSAGE : CONFLICT_MESSAGE,
      }
    : { ok: false, error: res.error };
}

function resolveExactGitRepoRoot(dirPath: string): { readonly ok: true; readonly root: string } | { readonly ok: false; readonly error: string } {
  try {
    const resolved = resolveRepoRoot(dirPath);
    let realHint = dirPath;
    let realResolved = resolved;
    try {
      realHint = realpathSync.native(dirPath);
      realResolved = realpathSync.native(resolved);
    } catch {
    }
    const same =
      process.platform === "win32"
        ? realHint.replace(/\//g, "\\").toLowerCase() === realResolved.replace(/\//g, "\\").toLowerCase()
        : realHint === realResolved;
    if (!same) {
      return { ok: false, error: `所选目录 ${dirPath} 位于 Git 仓库 ${resolved} 内部，不是独立的仓库根目录。` };
    }
    return { ok: true, root: resolved };
  } catch {
    return { ok: false, error: `所选目录 ${dirPath} 不是 Git 仓库根目录，无法写入仓库级策略。` };
  }
}

export function saveLocalScopedPolicyPatch(opts: {
  readonly scope: PolicyScope;
  readonly repoRoot: string | null;
  readonly patch: PolicySavePatch;
  readonly expectHash?: string;
  readonly expectPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
}): LocalMutationResult {
  let repoRoot: string | null = null;
  if (opts.scope === "repo" && opts.repoRoot) {
    const rr = resolveExactGitRepoRoot(opts.repoRoot);
    if (!rr.ok) return { ok: false, error: rr.error };
    repoRoot = rr.root;
  }
  return mapWriteResult(
    applyPolicyPatch({
      scope: opts.scope,
      repoRoot,
      patch: opts.patch as Record<string, unknown>,
      ...(opts.expectHash !== undefined ? { expectHash: opts.expectHash } : {}),
      ...(opts.scope === "repo" && opts.expectPath !== undefined ? { expectPath: opts.expectPath } : {}),
      ...(opts.env ? { env: opts.env } : {}),
      ...(opts.platform ? { platform: opts.platform } : {}),
    }),
  );
}

export function unsetLocalPolicyKeys(opts: {
  readonly scope: PolicyScope;
  readonly repoRoot: string | null;
  readonly keys: readonly string[];
  readonly expectHash?: string;
  readonly expectPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
}): LocalMutationResult {
  let repoRoot: string | null = null;
  if (opts.scope === "repo" && opts.repoRoot) {
    const rr = resolveExactGitRepoRoot(opts.repoRoot);
    if (!rr.ok) return { ok: false, error: rr.error };
    repoRoot = rr.root;
  }
  return mapWriteResult(
    unsetPolicyKeys({
      scope: opts.scope,
      repoRoot,
      keys: opts.keys,
      ...(opts.expectHash !== undefined ? { expectHash: opts.expectHash } : {}),
      ...(opts.scope === "repo" && opts.expectPath !== undefined ? { expectPath: opts.expectPath } : {}),
      ...(opts.env ? { env: opts.env } : {}),
      ...(opts.platform ? { platform: opts.platform } : {}),
    }),
  );
}

export function promoteLocalPolicyKeys(opts: {
  readonly repoRoot: string;
  readonly keys: readonly string[];
  readonly expectRepoHash?: string;
  readonly expectGlobalHash?: string;
  readonly expectRepoPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
}):
  | { readonly ok: true; readonly globalPath: string; readonly repoPath: string }
  | { readonly ok: false; readonly conflict?: boolean; readonly error: string } {
  const rr = resolveExactGitRepoRoot(opts.repoRoot);
  if (!rr.ok) return { ok: false, error: rr.error };
  const res = promotePolicyKeys({
    repoRoot: rr.root,
    keys: opts.keys,
    ...(opts.expectRepoHash !== undefined ? { expectRepoHash: opts.expectRepoHash } : {}),
    ...(opts.expectGlobalHash !== undefined ? { expectGlobalHash: opts.expectGlobalHash } : {}),
    ...(opts.expectRepoPath !== undefined ? { expectRepoPath: opts.expectRepoPath } : {}),
    ...(opts.env ? { env: opts.env } : {}),
    ...(opts.platform ? { platform: opts.platform } : {}),
  });
  if (res.ok) {
    return { ok: true, globalPath: res.globalPath, repoPath: res.repoPath };
  }
  return res.code === "POLICY_CONFLICT"
    ? {
        ok: false,
        conflict: true,
        error: res.error.startsWith("Policy target changed") ? TARGET_CONFLICT_MESSAGE : CONFLICT_MESSAGE,
      }
    : { ok: false, error: res.error };
}
