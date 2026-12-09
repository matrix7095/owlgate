import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPolicyOverlayLayer, loadPolicy, REVIEW_SCALAR_KEYS } from "../../adapters/fs/policy.js";
import { applyPolicyPatch, promotePolicyKeys, unsetPolicyKeys } from "../../adapters/fs/policy-writer.js";
import { isSameFsPath, resolveRepoRoot } from "../../adapters/git/index.js";
import { validateOwlGatePolicy, type OwlGatePolicy } from "../../contracts/index.js";
import { DEFAULT_REVIEW_CONFIG, resolveCrossFamilyConfig } from "../../kernel/policy.js";
import {
  emptyPolicySummary,
  policyObjectToSummaryView,
  type PolicyConflictKind,
  type PolicyFieldSource,
  type PolicySavePatch,
  type PolicySummaryView,
} from "./v1-panel-service.js";

export type PolicyScope = "global" | "repo";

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
  const def = loadPolicy(join(tmpdir(), "owlgate-default-only-nonexistent"), {
    ignoreGlobal: true,
    repoPolicyOverride: null,
  });
  const merged: Record<string, unknown> = def.ok
    ? (structuredClone(def.policy) as unknown as Record<string, unknown>)
    : {
        version: 1,
        enforce: true,
        review: { ...DEFAULT_REVIEW_CONFIG },
        roles: { oracle: [], reviewer: [] },
        rules: [{ default: null, then: { action: "review" } }],
      };
  const fieldSources: Record<string, PolicyFieldSource> = {
    enforce: "default",
    "cross_family.reviewer": "default",
    "cross_family.oracle": "default",
    "roles.reviewer": "default",
    "roles.oracle": "default",
    rules: "default",
    ...Object.fromEntries(REVIEW_SCALAR_KEYS.map((k) => [`review.${k}`, "default"])),
  };
  const warnings: string[] = [];
  if (meta.globalExists) applyPolicyOverlayLayer(merged, fieldSources, warnings, globalOverlay, "global");
  if (meta.repoExists) applyPolicyOverlayLayer(merged, fieldSources, warnings, repoOverlay, "repo");
  const source: "repo" | "global" | "default" = meta.repoExists
    ? "repo"
    : meta.globalExists
      ? "global"
      : "default";
  const path =
    meta.repoExists && meta.repoPath
      ? meta.repoPath
      : meta.globalExists
        ? meta.globalPath
        : def.ok
          ? def.path
          : "policy/default.yaml";
  const layers = {
    global: meta.globalExists ? meta.globalPath : null,
    repo: meta.repoExists && meta.repoPath ? meta.repoPath : null,
  };
  return (
    parsePolicyObjectCompat(merged, source, path, { layers, fieldSources, hashes: meta.hashes }) ??
    emptyPolicySummary("error", path, "合并策略配置失败")
  );
}

export function loadLocalScopedPolicy(
  scope: PolicyScope,
  repoPath: string | null,
  opts: { readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform } = {},
): PolicySummaryView {
  let resolvedRepo = join(tmpdir(), "owlgate-global-only-nonexistent");
  if (scope === "repo" && repoPath) {
    try {
      resolvedRepo = resolveRepoRoot(repoPath);
    } catch {
      resolvedRepo = repoPath;
    }
  }
  const loaded = loadPolicy(resolvedRepo, {
    ...(scope === "global" ? { repoPolicyOverride: null } : {}),
    ...(opts.env ? { env: opts.env } : {}),
    ...(opts.platform ? { platform: opts.platform } : {}),
  });
  if (!loaded.ok) return emptyPolicySummary("error", loaded.path, loaded.error);
  return {
    ...policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path),
    layers: { global: loaded.layers.global ?? null, repo: loaded.layers.repo ?? null },
    fieldSources: loaded.fieldSources,
    hashes: loaded.hashes,
  };
}

type LocalMutationResult =
  | { readonly ok: true; readonly path: string; readonly hash?: string }
  | { readonly ok: false; readonly conflict?: boolean; readonly conflictKind?: PolicyConflictKind; readonly error: string };

function mapWriteError(res: { readonly code: string; readonly error: string }) {
  if (res.code !== "POLICY_CONFLICT") return { ok: false as const, error: res.error };
  const isTargetChanged = res.error.startsWith("Policy target changed");
  return {
    ok: false as const,
    conflict: true,
    conflictKind: (isTargetChanged ? "target_path" : "content_hash") as PolicyConflictKind,
    error: isTargetChanged ? "策略目标文件已变更，已重新读取当前有效策略" : "文件已被其他地方修改，已重新读取",
  };
}

function resolveExactGitRepoRoot(
  dirPath: string,
): { readonly ok: true; readonly root: string } | { readonly ok: false; readonly error: string } {
  try {
    const resolved = resolveRepoRoot(dirPath);
    if (!isSameFsPath(dirPath, resolved)) {
      return { ok: false, error: `所选目录 ${dirPath} 位于 Git 仓库 ${resolved} 内部，不是独立的仓库根目录。` };
    }
    return { ok: true, root: resolved };
  } catch {
    return { ok: false, error: `所选目录 ${dirPath} 不是 Git 仓库根目录，无法写入仓库级策略。` };
  }
}

interface ScopedLocalOpts {
  readonly scope: PolicyScope;
  readonly repoRoot: string | null;
  readonly expectHash?: string;
  readonly expectPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
}

function runScopedLocalWrite(
  opts: ScopedLocalOpts,
  write: (base: ScopedLocalOpts) => ReturnType<typeof applyPolicyPatch>,
): LocalMutationResult {
  let repoRoot: string | null = null;
  if (opts.scope === "repo" && opts.repoRoot) {
    const rr = resolveExactGitRepoRoot(opts.repoRoot);
    if (!rr.ok) return rr;
    repoRoot = rr.root;
  }
  const res = write({
    scope: opts.scope,
    repoRoot,
    ...(opts.expectHash !== undefined ? { expectHash: opts.expectHash } : {}),
    ...(opts.scope === "repo" && opts.expectPath !== undefined ? { expectPath: opts.expectPath } : {}),
    ...(opts.env ? { env: opts.env } : {}),
    ...(opts.platform ? { platform: opts.platform } : {}),
  });
  return res.ok ? { ok: true, path: res.path, hash: res.hash } : mapWriteError(res);
}

export const saveLocalScopedPolicyPatch = (
  opts: ScopedLocalOpts & { readonly patch: PolicySavePatch },
): LocalMutationResult =>
  runScopedLocalWrite(opts, (base) => applyPolicyPatch({ ...base, patch: opts.patch as Record<string, unknown> }));

export const unsetLocalPolicyKeys = (
  opts: ScopedLocalOpts & { readonly keys: readonly string[] },
): LocalMutationResult => runScopedLocalWrite(opts, (base) => unsetPolicyKeys({ ...base, keys: opts.keys }));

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
  if (!rr.ok) return rr;
  const res = promotePolicyKeys({ ...opts, repoRoot: rr.root });
  return res.ok ? { ok: true, globalPath: res.globalPath, repoPath: res.repoPath } : mapWriteError(res);
}
