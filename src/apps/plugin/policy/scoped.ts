import { statSync } from "node:fs";
import { applyPolicyPatch, type PolicyWriteResult, promotePolicyKeys, unsetPolicyKeys } from "../../../adapters/fs/policy-writer.js";
import { loadGlobalPolicy, loadPolicy, type LoadPolicyOptions, type PolicyLoadResult, resolveDefaultPolicyPath, resolveGlobalPolicyPath } from "../../../adapters/fs/policy.js";
import { isSameFsPath, resolveRepoRoot } from "../../../adapters/git/index.js";
import { compact } from "../../../kernel/compact.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import type { PolicyConflictKind, PolicySavePatch, PolicySummaryView } from "../views/policy.js";
import { emptyPolicySummary, policyObjectToSummaryView } from "./summary.js";

/** Reads and changes the policy files of this machine: the owner's own file (`global`) or the one of a repository. */
export type PolicyScope = "global" | "repo";
interface Machine { readonly env?: NodeJS.ProcessEnv | undefined; readonly platform?: NodeJS.Platform | undefined; readonly locale?: SupportedLocale | undefined }

/** Without a repository, only the owner's own file and the built-in policy count. */
export function loadPolicyFor(repoPath: string | null, options: LoadPolicyOptions = {}): PolicyLoadResult {
  return repoPath ? loadPolicy(rootOrSelf(repoPath), options) : loadGlobalPolicy(options);
}
export function rootOrSelf(path: string): string { try { return resolveRepoRoot(path); } catch { return path; } }

export const summarizeLoadedPolicy = (loaded: PolicyLoadResult, locale?: SupportedLocale): PolicySummaryView => (loaded.ok ? {
  ...policyObjectToSummaryView(loaded.policy, loaded.source, loaded.path, locale), layers: { global: loaded.layers.global ?? null, repo: loaded.layers.repo ?? null }, fieldSources: loaded.fieldSources, rubricFieldSources: loaded.rubricFieldSources, hashes: loaded.hashes,
} : emptyPolicySummary("error", loaded.path, loaded.error));

export function loadLocalScopedPolicy(scope: PolicyScope, repoPath: string | null, { env, platform, locale }: Machine = {}): PolicySummaryView {
  const loaded = loadPolicyFor(scope === "global" ? null : repoPath, compact({ env, platform }));
  return summarizeLoadedPolicy(loaded, locale);
}

let cachedGlobal: { readonly stamp: string; readonly policy: PolicySummaryView } | null = null;
function stampOf(path: string | null): string {
  const info = path ? statSync(path, { throwIfNoEntry: false }) : null;
  return info ? `${path}:${info.size}:${info.mtimeMs}` : `${path}:absent`;
}
/** Every snapshot needs it, and it changes seldom. */
export function loadCachedGlobalScopedPolicy({ locale = DEFAULT_LOCALE }: { readonly locale?: SupportedLocale } = {}): PolicySummaryView {
  const stamp = [locale, stampOf(resolveGlobalPolicyPath()), stampOf(resolveDefaultPolicyPath(null))].join("\0");
  if (cachedGlobal?.stamp !== stamp) cachedGlobal = { stamp, policy: loadLocalScopedPolicy("global", null, { locale }) };
  return cachedGlobal.policy;
}

interface Refused { readonly ok: false; readonly conflict?: boolean; readonly conflictKind?: PolicyConflictKind; readonly error: string }
interface WriteTarget extends Machine { readonly scope: PolicyScope; readonly repoRoot: string | null; readonly expectHash?: string | undefined; readonly expectPath?: string | undefined }

/** Somebody else changed the file, or the repository now uses another one. Either way the panel must read it again first. */
function refuse({ code, error }: Extract<PolicyWriteResult, { readonly ok: false }>, locale: SupportedLocale = DEFAULT_LOCALE): Refused {
  if (code !== "POLICY_CONFLICT") return { ok: false, error };
  return error.startsWith("Policy target changed")
    ? { ok: false, conflict: true, conflictKind: "target_path", error: m.worker_target_conflict({}, { locale }) } : { ok: false, conflict: true, conflictKind: "content_hash", error: m.notice_conflict_reloaded({}, { locale }) };
}

/** Only the root itself: a policy in a folder inside a repository would never be read. */
function findExactRoot(dir: string): { readonly ok: true; readonly root: string } | Refused {
  try {
    const root = resolveRepoRoot(dir);
    return isSameFsPath(dir, root) ? { ok: true, root } : { ok: false, error: `Selected directory ${dir} is inside Git repo ${root}, not a standalone repository root.` };
  } catch { return { ok: false, error: `Selected directory ${dir} is not a Git repository root; cannot write repo policy.` }; }
}

type WriterInput = Omit<Parameters<typeof applyPolicyPatch>[0], "patch">;
function write({ scope, repoRoot, expectHash, expectPath, env, platform, locale }: WriteTarget, change: (target: WriterInput) => PolicyWriteResult): { readonly ok: true; readonly path: string; readonly hash?: string } | Refused {
  const exact = scope === "repo" && repoRoot ? findExactRoot(repoRoot) : null;
  if (exact && !exact.ok) return exact;
  const res = change({ scope, repoRoot: exact?.root ?? null, ...compact({ expectHash, env, platform, expectPath: scope === "repo" ? expectPath : undefined }) });
  return res.ok ? { ok: true, path: res.path, hash: res.hash } : refuse(res, locale);
}
export const saveLocalScopedPolicyPatch = ({ patch, ...target }: WriteTarget & { readonly patch: PolicySavePatch }) => write(target, (to) => applyPolicyPatch({ ...to, patch: { ...patch } }));
export const unsetLocalPolicyKeys = ({ keys, ...target }: WriteTarget & { readonly keys: readonly string[] }) => write(target, (to) => unsetPolicyKeys({ ...to, keys }));

/** Moves fields from the file of a repository to the owner's own file. */
export function promoteLocalPolicyKeys({ repoRoot, keys, expectRepoHash, expectGlobalHash, expectRepoPath, env, platform, locale }: Machine & {
  readonly repoRoot: string; readonly keys: readonly string[]; readonly expectRepoHash?: string | undefined; readonly expectGlobalHash?: string | undefined; readonly expectRepoPath?: string | undefined;
}): { readonly ok: true; readonly globalPath: string; readonly repoPath: string } | Refused {
  const exact = findExactRoot(repoRoot);
  if (!exact.ok) return exact;
  const res = promotePolicyKeys({ repoRoot: exact.root, keys, ...compact({ expectRepoHash, expectGlobalHash, expectRepoPath, env, platform }) });
  return res.ok ? { ok: true, globalPath: res.globalPath, repoPath: res.repoPath } : refuse(res, locale);
}
