import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolvePackagedAsset } from "../../adapters/fs/package-asset.js";
import {
  EMBEDDED_DEFAULT_POLICY_PATH, getEmbeddedDefaultPolicyRaw, loadPolicy, POLICY_REL_PATH, resolvePolicyForHook,
  type HookPolicyResolution, type LoadPolicyOptions, type PolicyFieldIssue, type PolicyLayerRawOverride, type PolicyLoadResult,
} from "../../adapters/fs/policy.js";
import { getMergeBase, openTree, readGitFileAtRef, resolveDefaultBranchAndTarget, runGit, runGitRaw, type TreeFiles } from "../../adapters/git/index.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import type { PolicyRelaxationInput } from "../../kernel/risk.js";

/** The policy as a commit has it. A review is judged by the rules of its base, so that a change cannot relax the rules that judge it. */
const DEFAULT_POLICY = "policy/default.yaml", L2_RULES = "policy/l2-rules.yaml";
const openPolicyTree = (repoRoot: string, ref: string): TreeFiles => openTree(repoRoot, ref, [".owlgate", POLICY_REL_PATH, "policy", DEFAULT_POLICY, L2_RULES, "package.json"]);

type LayerOverrides = Pick<LoadPolicyOptions, "repoPolicyOverride" | "defaultPolicyOverride">;
type LayersAtRef = { readonly ok: true; readonly overrides: LayerOverrides } | { readonly ok: false; readonly path: string; readonly error: string };

function readPackagedDefault(): PolicyLayerRawOverride | null {
  const path = resolvePackagedAsset("policy", "default.yaml");
  if (path && existsSync(path)) return { raw: readFileSync(path, "utf8"), path };
  const raw = getEmbeddedDefaultPolicyRaw();
  return raw === null ? null : { raw, path: EMBEDDED_DEFAULT_POLICY_PATH };
}

/** OwlGate's own repository brings its default policy with each commit. Any other `policy/default.yaml` is somebody else's file. */
function isOwlgateSource(tree: TreeFiles): boolean {
  const manifest = tree.read("package.json");
  if (manifest.status !== "found") return false;
  try { return (JSON.parse(manifest.raw) as { name?: unknown }).name === "owlgate"; } catch { return false; }
}

function readLayersAt(repoRoot: string, ref: string | null): LayersAtRef {
  if (!ref) {
    const packaged = readPackagedDefault();
    return { ok: true, overrides: { repoPolicyOverride: null, ...(packaged ? { defaultPolicyOverride: packaged } : {}) } };
  }
  const short = ref.slice(0, 7), tree = openPolicyTree(repoRoot, ref), own = tree.read(POLICY_REL_PATH), isSource = tree.find(DEFAULT_POLICY).status !== "absent" && isOwlgateSource(tree);
  const shipped = isSource ? tree.read(DEFAULT_POLICY) : null;
  for (const [path, file] of [[POLICY_REL_PATH, own], [DEFAULT_POLICY, shipped]] as const) {
    if (file?.status === "broken") return { ok: false, path: `${short}:${path}`, error: `Invalid policy at ${short}: ${file.reason}` };
  }
  const defaults = shipped?.status === "found" ? { raw: shipped.raw, path: `${short}:${DEFAULT_POLICY}` } : readPackagedDefault();
  if (!defaults) return { ok: false, path: DEFAULT_POLICY, error: `Unable to load default policy for commit ${short}` };
  return { ok: true, overrides: { repoPolicyOverride: own.status === "found" ? { raw: own.raw, path: `${short}:${POLICY_REL_PATH}` } : null, defaultPolicyOverride: defaults } };
}

export function loadPolicyForRef(repoRoot: string, ref: string | null, options?: LoadPolicyOptions): PolicyLoadResult {
  const layers = readLayersAt(repoRoot, ref);
  return layers.ok ? loadPolicy(repoRoot, { ...options, ...layers.overrides }) : { ok: false, source: "repo", path: layers.path, error: layers.error, issues: [] };
}

export type PolicyAtRef =
  | { readonly ok: true; readonly policy: OwlGatePolicy; readonly hook: Extract<HookPolicyResolution, { passThrough: false }> }
  | { readonly ok: false; readonly error: string; readonly path?: string; readonly issues?: readonly PolicyFieldIssue[] };

export function resolvePolicyForRef(repoRoot: string, ref: string | null, options?: LoadPolicyOptions): PolicyAtRef {
  const layers = readLayersAt(repoRoot, ref);
  if (!layers.ok) return { ok: false, error: layers.error, path: layers.path };
  const hook = resolvePolicyForHook(repoRoot, { ...options, ...layers.overrides });
  return hook.passThrough ? { ok: false, error: hook.notifyBody, path: hook.path, issues: hook.issues } : { ok: true, policy: hook.policy, hook };
}

function readL2RulesAt(repoRoot: string, ref: string | null): string | null {
  const own = ref ? readGitFileAtRef(repoRoot, ref, L2_RULES) : null;
  if (own?.status === "found") return own.raw;
  if (own?.status === "broken") return `__BROKEN__:${own.reason}`;
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  return packaged && existsSync(packaged) ? readFileSync(packaged, "utf8") : null;
}

/** Equal for two commits only when their rules are the same files. Null when Git could not list the commit. */
function rulesKeyAt(repoRoot: string, ref: string): string | null {
  const tree = openPolicyTree(repoRoot, ref);
  if (!tree.isListed) return null;
  const keyOf = (path: string): string | null => {
    const blob = tree.find(path);
    return blob.status === "found" ? blob.blobSha : blob.status === "broken" ? `broken:${path}` : null;
  };
  const defaults = keyOf(DEFAULT_POLICY);
  return JSON.stringify([keyOf(POLICY_REL_PATH) ?? "none", defaults && isOwlgateSource(tree) ? defaults : "packaged", keyOf(L2_RULES) ?? "packaged"]);
}

/**
 * The policy before and after a change, for the check that it relaxes nothing. `targetRef` null stands for the working copy, whose policy is given.
 * Undefined when nothing changed. A base that cannot be read counts as weakened rules.
 */
export function resolvePolicyDiffForRange(
  repoRoot: string, baseSha: string | null, targetRef: string | null, workingCopyPolicy?: OwlGatePolicy, options?: LoadPolicyOptions,
): PolicyRelaxationInput | undefined {
  if (baseSha && targetRef !== null) {
    const before = rulesKeyAt(repoRoot, baseSha);
    if (before !== null && before === rulesKeyAt(repoRoot, targetRef)) return undefined;
  }
  const next = targetRef === null ? workingCopyPolicy : policyOrUndefined(resolvePolicyForRef(repoRoot, targetRef, options));
  if (!next) return undefined;
  const previous = policyOrUndefined(resolvePolicyForRef(repoRoot, baseSha, options));
  if (!previous) return { previous: next, next, l2RulesRemovedOrWeakened: true };
  const l2Before = readL2RulesAt(repoRoot, baseSha), hasSameL2 = targetRef === null
    ? unixLines(l2Before) === unixLines(readWorkingL2Rules(repoRoot)) : l2Before === readL2RulesAt(repoRoot, targetRef);
  return { previous, next, ...(hasSameL2 ? {} : { l2RulesRemovedOrWeakened: true }) };
}

const policyOrUndefined = (at: PolicyAtRef): OwlGatePolicy | undefined => (at.ok ? at.policy : undefined);
const unixLines = (text: string | null): string | null => text?.replace(/\r\n/g, "\n") ?? null;
function readWorkingL2Rules(repoRoot: string): string | null {
  const path = join(repoRoot, L2_RULES);
  return existsSync(path) ? readFileSync(path, "utf8") : readL2RulesAt(repoRoot, null);
}

/** What a review of the current state would compare: local edits with `HEAD`, or the branch with its base. */
export function resolvePreviewPolicyDiff(repoRoot: string, workingCopyPolicy: OwlGatePolicy, options?: LoadPolicyOptions): PolicyRelaxationInput | undefined {
  try {
    if (runGitRaw(repoRoot, ["--no-optional-locks", "status", "--porcelain"]).trim()) return resolvePolicyDiffForRange(repoRoot, hasHead(repoRoot) ? "HEAD" : null, null, workingCopyPolicy, options);
    return resolvePolicyDiffForRange(repoRoot, getMergeBase(repoRoot, resolveDefaultBranchAndTarget(repoRoot).targetRef, "HEAD"), "HEAD", undefined, options);
  } catch { return undefined; }
}

function hasHead(repoRoot: string): boolean {
  try { runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]); return true; } catch { return false; }
}
