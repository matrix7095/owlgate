import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { OwlGatePolicy } from "../../contracts/index.js";
import { resolvePackagedAsset } from "../../adapters/fs/package-asset.js";
import {
  EMBEDDED_DEFAULT_POLICY_PATH, getEmbeddedDefaultPolicyRaw, loadPolicy, POLICY_REL_PATH,
  resolvePolicyForHook, type HookPolicyResolution, type LoadPolicyOptions, type PolicyFieldIssue,
  type PolicyLayerRawOverride, type PolicyLoadResult,
} from "../../adapters/fs/policy.js";
import {
  getMergeBase, parseNumstatZ, resolveCurrentBranch, resolveDefaultBranchAndTarget, runGit, runGitRaw,
} from "../../adapters/git/index.js";
import type { ChangedFileStat } from "../../kernel/policy.js";
import type { PolicyRelaxationInput } from "../../kernel/risk.js";

export interface ResolvedReviewBase { readonly baseSha: string | null; readonly usedRollingParentFallback: boolean; }

export function resolveReviewBaseDetails(repoRoot: string, headSha: string, explicitBase?: string, knownBranch?: string): ResolvedReviewBase {
  const tryBase = (ref: string): string | null => { try { return getMergeBase(repoRoot, ref, headSha); } catch { return null; } };
  if (explicitBase) return { baseSha: tryBase(explicitBase), usedRollingParentFallback: false };
  const currentBranch = knownBranch || resolveCurrentBranch(repoRoot);
  const { defaultBranch, targetRef, fallback } = resolveDefaultBranchAndTarget(repoRoot, currentBranch);
  // On the default branch, every commit the remote does not have yet belongs to the review.
  const compareRef = targetRef !== currentBranch ? targetRef : currentBranch === defaultBranch && !fallback ? `refs/remotes/origin/${defaultBranch}` : null;
  if (compareRef) { const mb = tryBase(compareRef); if (mb && mb !== headSha) return { baseSha: mb, usedRollingParentFallback: false }; }
  if (targetRef === currentBranch || targetRef === defaultBranch) {
    try { return { baseSha: runGit(repoRoot, ["rev-parse", "--verify", "-q", `${headSha}~1`]), usedRollingParentFallback: true }; }
    catch { return { baseSha: null, usedRollingParentFallback: false }; }
  }
  return { baseSha: tryBase(targetRef), usedRollingParentFallback: false };
}

export const collectRangeChangedFiles = (repoRoot: string, baseSha: string, headSha: string): readonly ChangedFileStat[] =>
  parseNumstatZ(runGitRaw(repoRoot, ["--no-optional-locks", "diff", "-z", "--numstat", baseSha, headSha]));

export const collectRangeSurvivingPaths = (repoRoot: string, baseSha: string, headSha: string): readonly string[] =>
  runGitRaw(repoRoot, ["--no-optional-locks", "diff", "-z", "--name-only", "--diff-filter=ACMRT", baseSha, headSha]).split("\0").filter(Boolean);

type GitTreeBlobResult = { readonly status: "found"; readonly blobSha: string } | { readonly status: "absent" } | { readonly status: "broken"; readonly reason: string };
type GitFileAtRefResult = { readonly status: "found"; readonly raw: string; readonly blobSha: string } | { readonly status: "absent" } | { readonly status: "broken"; readonly reason: string };
type LsTreeEntry = { readonly mode: string; readonly kind: string; readonly sha: string };

function resolveGitTreeBlob(repoRoot: string, ref: string, relPath: string): GitTreeBlobResult {
  const parts = relPath.replace(/^\/+/, "").split("/").filter(Boolean).map((seg) => ({ seg, fromSymlink: false }));
  const prefix: string[] = [];
  let hops = 0;
  while (parts.length > 0) {
    const { seg, fromSymlink } = parts.shift()!;
    const fail = (reason: string): GitTreeBlobResult => (fromSymlink ? { status: "broken", reason } : { status: "absent" });
    if (seg === ".") continue;
    if (seg === "..") { if (prefix.length === 0) return { status: "broken", reason: `Symlink escapes repository at ${relPath}` }; prefix.pop(); continue; }
    const cand = [...prefix, seg].join("/");
    let line = "";
    try { line = runGitRaw(repoRoot, ["ls-tree", ref, "--", cand]).trim(); } catch { return fail(`Broken symlink target ${cand}`); }
    if (!line) return fail(`Broken symlink target ${cand}`);
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t/.exec(line);
    if (!m) return { status: "broken", reason: `Unreadable tree entry at ${cand}` };
    const [, mode, kind, sha] = m;
    if (mode === "120000") {
      if (++hops > 8) return { status: "broken", reason: `Symlink loop at ${relPath}` };
      let linkTarget = "";
      try { linkTarget = runGitRaw(repoRoot, ["cat-file", "blob", sha!]).trim(); } catch { return { status: "broken", reason: `Unreadable symlink at ${cand}` }; }
      if (!linkTarget || linkTarget.startsWith("/")) return { status: "broken", reason: `Absolute or empty symlink at ${cand}` };
      parts.unshift(...linkTarget.split("/").filter(Boolean).map((s) => ({ seg: s, fromSymlink: true })));
      continue;
    }
    if (parts.length > 0) { if (kind !== "tree") return fail(`Expected directory at ${cand}`); prefix.push(seg); }
    else return kind !== "blob" ? fail(`Expected blob at ${cand}`) : { status: "found", blobSha: sha! };
  }
  return { status: "broken", reason: `Empty path at ${relPath}` };
}

export function readGitFileAtRef(repoRoot: string, ref: string, relPath: string): GitFileAtRefResult {
  const res = resolveGitTreeBlob(repoRoot, ref, relPath);
  if (res.status !== "found") return res;
  try { return { status: "found", raw: runGitRaw(repoRoot, ["cat-file", "blob", res.blobSha]), blobSha: res.blobSha }; }
  catch { return { status: "broken", reason: `Unable to read blob ${res.blobSha}` }; }
}

function readPackagedDefaultOverride(): PolicyLayerRawOverride | null {
  const packaged = resolvePackagedAsset("policy", "default.yaml");
  if (packaged && existsSync(packaged)) return { raw: readFileSync(packaged, "utf8"), path: packaged };
  const embedded = getEmbeddedDefaultPolicyRaw();
  return embedded !== null ? { raw: embedded, path: EMBEDDED_DEFAULT_POLICY_PATH } : null;
}

function isOwlgateDevCheckoutAtRef(repoRoot: string, ref: string): boolean {
  const pkg = readGitFileAtRef(repoRoot, ref, "package.json");
  if (pkg.status !== "found") return false;
  try { return (JSON.parse(pkg.raw) as { name?: unknown }).name === "owlgate"; } catch { return false; }
}

function readBatchedGitFileAtRef(
  repoRoot: string, ref: string, relPath: string, entries: ReadonlyMap<string, LsTreeEntry> | null,
): GitFileAtRefResult {
  if (entries) {
    const dirE = relPath.includes("/") ? entries.get(relPath.split("/")[0]!) : undefined, e = entries.get(relPath);
    if (dirE?.mode !== "120000") {
      if (!e) return { status: "absent" };
      if (e.mode !== "120000") {
        if (e.kind !== "blob") return { status: "absent" };
        try { return { status: "found", raw: runGitRaw(repoRoot, ["cat-file", "blob", e.sha]), blobSha: e.sha }; }
        catch { return { status: "broken", reason: `Unable to read blob ${e.sha}` }; }
      }
    }
  }
  return readGitFileAtRef(repoRoot, ref, relPath);
}

function parseLsTreeEntries(repoRoot: string, ref: string, paths: readonly string[]): ReadonlyMap<string, LsTreeEntry> | null {
  try {
    const out = runGitRaw(repoRoot, ["ls-tree", ref, "--", ...paths]).trim();
    const entries = new Map<string, LsTreeEntry>();
    for (const line of out.split(/\r?\n/)) {
      const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t(.+)$/.exec(line);
      if (m) entries.set(m[4]!, { mode: m[1]!, kind: m[2]!, sha: m[3]! });
    }
    return entries;
  } catch { return null; }
}

function resolveRefPolicyOverrides(repoRoot: string, ref: string | null):
  | { readonly ok: true; readonly loadOverrides: Pick<LoadPolicyOptions, "repoPolicyOverride" | "defaultPolicyOverride"> }
  | { readonly ok: false; readonly path: string; readonly error: string } {
  let repoPolicyOverride: PolicyLayerRawOverride | null = null, defaultPolicyOverride: PolicyLayerRawOverride | undefined;
  if (ref) {
    const short = ref.slice(0, 7);
    const entries = parseLsTreeEntries(repoRoot, ref, [".owlgate", POLICY_REL_PATH, "policy", "policy/default.yaml", "package.json"]);
    const repoEntry = readBatchedGitFileAtRef(repoRoot, ref, POLICY_REL_PATH, entries);
    if (repoEntry.status === "broken") return { ok: false, path: `${short}:${POLICY_REL_PATH}`, error: `Invalid policy at ${short}: ${repoEntry.reason}` };
    if (repoEntry.status === "found") repoPolicyOverride = { raw: repoEntry.raw, path: `${short}:${POLICY_REL_PATH}` };
    const defEntry = readBatchedGitFileAtRef(repoRoot, ref, "policy/default.yaml", entries);
    const isDevCheckout = defEntry.status !== "absent" && (() => {
      const pkg = readBatchedGitFileAtRef(repoRoot, ref, "package.json", entries);
      if (pkg.status !== "found") return false;
      try { return (JSON.parse(pkg.raw) as { name?: unknown }).name === "owlgate"; } catch { return false; }
    })();
    if (isDevCheckout) {
      if (defEntry.status === "broken") return { ok: false, path: `${short}:policy/default.yaml`, error: `Invalid policy at ${short}: ${defEntry.reason}` };
      defaultPolicyOverride = { raw: defEntry.raw, path: `${short}:policy/default.yaml` };
    } else {
      const packaged = readPackagedDefaultOverride();
      if (!packaged) return { ok: false, path: "policy/default.yaml", error: `Unable to load default policy for commit ${short}` };
      defaultPolicyOverride = packaged;
    }
  } else defaultPolicyOverride = readPackagedDefaultOverride() ?? undefined;
  return { ok: true, loadOverrides: { repoPolicyOverride, ...(defaultPolicyOverride ? { defaultPolicyOverride } : {}) } };
}

export function loadPolicyForRef(repoRoot: string, ref: string | null, options?: LoadPolicyOptions): PolicyLoadResult {
  const res = resolveRefPolicyOverrides(repoRoot, ref);
  return res.ok ? loadPolicy(repoRoot, { ...options, ...res.loadOverrides }) : { ok: false, source: "repo", path: res.path, error: res.error, issues: [] };
}

type ActiveHookPolicy = Extract<HookPolicyResolution, { passThrough: false }>;
export function resolvePolicyForRef(repoRoot: string, ref: string | null, options?: LoadPolicyOptions):
  | { readonly ok: true; readonly policy: OwlGatePolicy; readonly hook: ActiveHookPolicy }
  | { readonly ok: false; readonly error: string; readonly path?: string; readonly issues?: readonly PolicyFieldIssue[] } {
  const res = resolveRefPolicyOverrides(repoRoot, ref);
  if (!res.ok) return { ok: false, error: res.error, path: res.path };
  const hook = resolvePolicyForHook(repoRoot, { ...options, ...res.loadOverrides });
  return hook.passThrough ? { ok: false, error: hook.notifyBody, path: hook.path, issues: hook.issues } : { ok: true, policy: hook.policy, hook };
}

function readL2RulesRawAtRef(repoRoot: string, ref: string | null): string | null {
  if (ref) {
    const res = readGitFileAtRef(repoRoot, ref, "policy/l2-rules.yaml");
    if (res.status === "found") return res.raw;
    if (res.status === "broken") return `__BROKEN__:${res.reason}`;
  }
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  return packaged && existsSync(packaged) ? readFileSync(packaged, "utf8") : null;
}

function resolveRefPolicyAndL2Keys(repoRoot: string, ref: string): { readonly policyKey: string; readonly l2Key: string } | null {
  const entries = parseLsTreeEntries(repoRoot, ref, [".owlgate", "policy", POLICY_REL_PATH, "policy/default.yaml", "policy/l2-rules.yaml"]);
  if (!entries) return null;
  const keyFor = (rel: string): string | null => {
    const dirE = entries.get(rel.split("/")[0]!), e = entries.get(rel);
    if (dirE?.mode !== "120000") {
      if (!e) return null;
      if (e.mode !== "120000" && e.kind === "blob") return e.sha;
    }
    const r = resolveGitTreeBlob(repoRoot, ref, rel);
    return r.status === "found" ? r.blobSha : r.status === "broken" ? `broken:${rel}` : null;
  };
  const rawDefaultKey = keyFor("policy/default.yaml");
  const isDev = rawDefaultKey !== null && isOwlgateDevCheckoutAtRef(repoRoot, ref);
  return { policyKey: `${keyFor(POLICY_REL_PATH) ?? "none"}|${isDev ? rawDefaultKey : "packaged:policy"}`, l2Key: keyFor("policy/l2-rules.yaml") ?? "packaged:l2" };
}

export function resolvePolicyDiffForRange(
  repoRoot: string, baseSha: string | null, targetRef: string | null, workingCopyPolicy?: OwlGatePolicy, options?: LoadPolicyOptions,
): PolicyRelaxationInput | undefined {
  if (baseSha && targetRef !== null) {
    const prevK = resolveRefPolicyAndL2Keys(repoRoot, baseSha), nextK = resolveRefPolicyAndL2Keys(repoRoot, targetRef);
    if (prevK && nextK && prevK.policyKey === nextK.policyKey && prevK.l2Key === nextK.l2Key) return undefined;
  }
  const prevRes = resolvePolicyForRef(repoRoot, baseSha, options), prevL2 = readL2RulesRawAtRef(repoRoot, baseSha);
  if (targetRef !== null) {
    const nextRes = resolvePolicyForRef(repoRoot, targetRef, options);
    if (!nextRes.ok) return undefined;
    if (!prevRes.ok) return { previous: nextRes.policy, next: nextRes.policy, l2RulesRemovedOrWeakened: true };
    return { previous: prevRes.policy, next: nextRes.policy, ...(prevL2 !== readL2RulesRawAtRef(repoRoot, targetRef) ? { l2RulesRemovedOrWeakened: true } : {}) };
  }
  if (!workingCopyPolicy) return undefined;
  if (!prevRes.ok) return { previous: workingCopyPolicy, next: workingCopyPolicy, l2RulesRemovedOrWeakened: true };
  const workingL2Path = join(repoRoot, "policy", "l2-rules.yaml");
  const nextL2 = existsSync(workingL2Path) ? readFileSync(workingL2Path, "utf8") : readL2RulesRawAtRef(repoRoot, null);
  const norm = (s: string | null) => (s === null ? null : s.replace(/\r\n/g, "\n"));
  return { previous: prevRes.policy, next: workingCopyPolicy, ...(norm(prevL2) !== norm(nextL2) ? { l2RulesRemovedOrWeakened: true } : {}) };
}

export function resolvePreviewPolicyDiff(repoRoot: string, workingCopyPolicy: OwlGatePolicy, options?: LoadPolicyOptions): PolicyRelaxationInput | undefined {
  try {
    if (runGitRaw(repoRoot, ["--no-optional-locks", "status", "--porcelain"]).trim().length > 0) {
      let headRef: string | null = "HEAD";
      try { runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]); } catch { headRef = null; }
      return resolvePolicyDiffForRange(repoRoot, headRef, null, workingCopyPolicy, options);
    }
    const { targetRef } = resolveDefaultBranchAndTarget(repoRoot);
    return resolvePolicyDiffForRange(repoRoot, getMergeBase(repoRoot, targetRef, "HEAD"), "HEAD", undefined, options);
  } catch { return undefined; }
}
