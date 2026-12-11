import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPolicyOverlayLayer, loadPolicy, REVIEW_SCALAR_KEYS } from "../../adapters/fs/policy.js";
import { applyPolicyPatch, promotePolicyKeys, unsetPolicyKeys } from "../../adapters/fs/policy-writer.js";
import { isSameFsPath, resolveRepoRoot } from "../../adapters/git/index.js";
import { validateOwlGatePolicy, type OwlGatePolicy } from "../../contracts/index.js";
import { DEFAULT_REVIEW_CONFIG, resolveCrossFamilyConfig } from "../../kernel/policy.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";
import { emptyPolicySummary, policyObjectToSummaryView, type PolicyConflictKind, type PolicyFieldSource, type PolicySavePatch, type PolicySummaryView } from "./v1-panel-service.js";

export type PolicyScope = "global" | "repo";

export function sanitizePolicyFieldSources(
  fieldSources: Readonly<Record<string, PolicyFieldSource>> | undefined,
): Readonly<Record<string, PolicyFieldSource>> | undefined {
  if (!fieldSources) return undefined;
  const entries = Object.entries(fieldSources).filter(
    ([k, v]) => k !== "enforce" && (v === "default" || v === "global" || v === "repo"),
  );
  return entries.length > 0 ? (Object.fromEntries(entries) as Record<string, PolicyFieldSource>) : undefined;
}

export function sanitizePolicySummaryView(pol: PolicySummaryView): PolicySummaryView {
  const rawObj = pol as unknown as Record<string, unknown>;
  const hasLegacyEnforce = "enforce" in rawObj;
  const hasLegacyFieldSource = Boolean(pol.fieldSources && "enforce" in pol.fieldSources);
  if (!hasLegacyEnforce && !hasLegacyFieldSource) return pol;
  const cleanFieldSources = sanitizePolicyFieldSources(pol.fieldSources);
  const next: Record<string, unknown> = { ...rawObj };
  delete next["enforce"];
  if (cleanFieldSources) next["fieldSources"] = cleanFieldSources;
  else delete next["fieldSources"];
  return next as unknown as PolicySummaryView;
}

function stripLegacyRemoteEnforce(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const rec = raw as Record<string, unknown>;
  if (typeof rec["enforce"] !== "boolean") return raw;
  const clone: Record<string, unknown> = { ...rec };
  delete clone["enforce"];
  return clone;
}

export function parsePolicyObject(
  raw: unknown,
  source: "repo" | "global" | "default",
  path: string,
  meta: { readonly layers?: { readonly global?: string | null; readonly repo?: string | null }; readonly fieldSources?: Readonly<Record<string, PolicyFieldSource>>; readonly hashes?: { readonly global: string | null; readonly repo: string | null }; readonly locale?: SupportedLocale } = {},
): PolicySummaryView | null {
  const checked = validateOwlGatePolicy(stripLegacyRemoteEnforce(raw));
  if (!checked.ok) return null;
  const pol = checked.value as OwlGatePolicy;
  const cleanFieldSources = sanitizePolicyFieldSources(meta.fieldSources);
  return {
    ...policyObjectToSummaryView(pol, source, path, meta.locale), crossFamily: resolveCrossFamilyConfig(pol),
    ...(meta.layers ? { layers: meta.layers } : {}), ...(cleanFieldSources ? { fieldSources: cleanFieldSources } : {}), ...(meta.hashes ? { hashes: meta.hashes } : {}),
  };
}

export function mergeScopedPolicyOverlays(
  globalOverlay: Record<string, unknown>,
  repoOverlay: Record<string, unknown>,
  meta: { readonly globalPath: string; readonly repoPath: string | null; readonly globalExists: boolean; readonly repoExists: boolean; readonly hashes: { readonly global: string | null; readonly repo: string | null }; readonly locale?: SupportedLocale },
): PolicySummaryView {
  const def = loadPolicy(join(tmpdir(), "owlgate-default-only-nonexistent"), { ignoreGlobal: true, repoPolicyOverride: null });
  const merged: Record<string, unknown> = def.ok
    ? (structuredClone(def.policy) as unknown as Record<string, unknown>)
    : { version: 1, review: { ...DEFAULT_REVIEW_CONFIG }, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" } }] };
  const fieldSources: Record<string, PolicyFieldSource> = {
    "cross_family.reviewer": "default", "cross_family.oracle": "default", "roles.reviewer": "default", "roles.oracle": "default", rules: "default",
    ...Object.fromEntries(REVIEW_SCALAR_KEYS.map((k) => [`review.${k}`, "default"])),
  };
  if (meta.globalExists) applyPolicyOverlayLayer(merged, fieldSources, globalOverlay, "global");
  if (meta.repoExists) applyPolicyOverlayLayer(merged, fieldSources, repoOverlay, "repo");
  const source: "repo" | "global" | "default" = meta.repoExists ? "repo" : meta.globalExists ? "global" : "default";
  const path = meta.repoExists && meta.repoPath ? meta.repoPath : meta.globalExists ? meta.globalPath : def.ok ? def.path : "policy/default.yaml";
  const layers = { global: meta.globalExists ? meta.globalPath : null, repo: meta.repoExists && meta.repoPath ? meta.repoPath : null };
  return parsePolicyObject(merged, source, path, { layers, fieldSources, hashes: meta.hashes, ...(meta.locale ? { locale: meta.locale } : {}) }) ?? emptyPolicySummary("error", path, "Failed to merge policy config");
}

export function loadLocalScopedPolicy(scope: PolicyScope, repoPath: string | null, opts: { readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform; readonly locale?: SupportedLocale } = {}): PolicySummaryView {
  let resolvedRepo = join(tmpdir(), "owlgate-global-only-nonexistent");
  if (scope === "repo" && repoPath) { try { resolvedRepo = resolveRepoRoot(repoPath); } catch { resolvedRepo = repoPath; } }
  const loaded = loadPolicy(resolvedRepo, { ...(scope === "global" ? { repoPolicyOverride: null } : {}), ...(opts.env ? { env: opts.env } : {}), ...(opts.platform ? { platform: opts.platform } : {}) });
  if (!loaded.ok) return emptyPolicySummary("error", loaded.path, loaded.error);
  return {
    ...policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path, opts.locale),
    layers: { global: loaded.layers.global ?? null, repo: loaded.layers.repo ?? null }, fieldSources: loaded.fieldSources, hashes: loaded.hashes,
  };
}

type LocalMutationResult =
  | { readonly ok: true; readonly path: string; readonly hash?: string }
  | { readonly ok: false; readonly conflict?: boolean; readonly conflictKind?: PolicyConflictKind; readonly error: string };
interface ScopedLocalOpts {
  readonly scope: PolicyScope; readonly repoRoot: string | null; readonly expectHash?: string;
  readonly expectPath?: string; readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform; readonly locale?: SupportedLocale;
}

function mapWriteError(res: { readonly code: string; readonly error: string }, locale: SupportedLocale = DEFAULT_LOCALE) {
  if (res.code !== "POLICY_CONFLICT") return { ok: false as const, error: res.error };
  const target = res.error.startsWith("Policy target changed");
  return {
    ok: false as const, conflict: true, conflictKind: (target ? "target_path" : "content_hash") as PolicyConflictKind,
    error: target ? m.worker_target_conflict({}, { locale }) : m.notice_conflict_reloaded({}, { locale }),
  };
}

function resolveExactGitRepoRoot(dirPath: string): { readonly ok: true; readonly root: string } | { readonly ok: false; readonly error: string } {
  try {
    const root = resolveRepoRoot(dirPath);
    return isSameFsPath(dirPath, root) ? { ok: true, root } : { ok: false, error: `Selected directory ${dirPath} is inside Git repo ${root}, not a standalone repository root.` };
  } catch {
    return { ok: false, error: `Selected directory ${dirPath} is not a Git repository root; cannot write repo policy.` };
  }
}

function runScopedLocalWrite(opts: ScopedLocalOpts, write: (base: ScopedLocalOpts) => ReturnType<typeof applyPolicyPatch>): LocalMutationResult {
  let repoRoot: string | null = null;
  if (opts.scope === "repo" && opts.repoRoot) {
    const rr = resolveExactGitRepoRoot(opts.repoRoot);
    if (!rr.ok) return rr;
    repoRoot = rr.root;
  }
  const res = write({
    scope: opts.scope, repoRoot,
    ...(opts.expectHash !== undefined ? { expectHash: opts.expectHash } : {}),
    ...(opts.scope === "repo" && opts.expectPath !== undefined ? { expectPath: opts.expectPath } : {}),
    ...(opts.env ? { env: opts.env } : {}), ...(opts.platform ? { platform: opts.platform } : {}),
  });
  return res.ok ? { ok: true, path: res.path, hash: res.hash } : mapWriteError(res, opts.locale);
}

export const saveLocalScopedPolicyPatch = (opts: ScopedLocalOpts & { readonly patch: PolicySavePatch }): LocalMutationResult =>
  runScopedLocalWrite(opts, (base) => applyPolicyPatch({ ...base, patch: opts.patch as Record<string, unknown> }));
export const unsetLocalPolicyKeys = (opts: ScopedLocalOpts & { readonly keys: readonly string[] }): LocalMutationResult =>
  runScopedLocalWrite(opts, (base) => unsetPolicyKeys({ ...base, keys: opts.keys }));

export function promoteLocalPolicyKeys(opts: {
  readonly repoRoot: string; readonly keys: readonly string[]; readonly expectRepoHash?: string; readonly expectGlobalHash?: string;
  readonly expectRepoPath?: string; readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform; readonly locale?: SupportedLocale;
}): { readonly ok: true; readonly globalPath: string; readonly repoPath: string } | { readonly ok: false; readonly conflict?: boolean; readonly error: string } {
  const rr = resolveExactGitRepoRoot(opts.repoRoot);
  if (!rr.ok) return rr;
  const res = promotePolicyKeys({ ...opts, repoRoot: rr.root });
  return res.ok ? { ok: true, globalPath: res.globalPath, repoPath: res.repoPath } : mapWriteError(res, opts.locale);
}
