import { parseL2RulesYaml } from "../../adapters/fs/l2-rules.js";
import {
  isDelegationRelaxationOnlyError, loadBundledL2Rules, loadTrustedBaselineL2Rules, mergeL2RuleSetsMonotonic, resolvePolicyForHook, type HookPolicyResolution, type PolicyFieldIssue,
} from "../../adapters/fs/policy.js";
import { readGitFileAtRef } from "../../adapters/git/index.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import type { L2RuleSet } from "../../kernel/risk.js";
import { resolvePolicyForRef } from "../evidence/policy-at-ref.js";
import type { Notice } from "./notices.js";

/** The policy that a pushed commit is checked with. A broken one must not lock the owner out, and must not quietly weaken the check either. */
export interface GatePolicy { readonly kind: "policy"; readonly policy: OwlGatePolicy; readonly notices: readonly Notice[]; /** Some rule is weaker than it should be, so no skip rule is trusted. */ readonly isRelaxed: boolean }
/** `denied` holds keys that OwlGate no longer accepts. `allowed` is any other mistake in the repository's own policy. `conflict` leaves no usable policy at all. */
export interface BrokenPolicy { readonly kind: "denied" | "allowed" | "conflict"; readonly error: string; readonly notice: Notice }

type Usable = Extract<HookPolicyResolution, { passThrough: false }>;
interface Mistake { readonly issues: readonly PolicyFieldIssue[]; readonly title: string; readonly body: string; readonly error: string; readonly hasTestHint: boolean }

const isRetiredKey = ({ keyword, path, message }: PolicyFieldIssue): boolean => keyword === "additionalProperties" && ((path === "/" && message.includes('"enforce"')) || (path === "/review" && message.includes('"reviewer_family"')));

/** `ref` is the pushed commit, or null for the working copy. */
export function readGatePolicy(repoRoot: string, ref: string | null, env: NodeJS.ProcessEnv | undefined, isPlanRequired: boolean): GatePolicy | BrokenPolicy {
  const options = env ? { env } : {}, read = ref ? readAtRef(repoRoot, ref, options) : readWorkingCopy(repoRoot, options);
  if ("policy" in read) return { kind: "policy", policy: read.policy, notices: describeLayers(read), isRelaxed: read.inheritedRepoWarning !== undefined && isDelegationRelaxationOnlyError(read.inheritedRepoWarning.issues) };
  const { issues, title, body, error, hasTestHint } = read;
  if (isPlanRequired || issues.some(isRetiredKey)) return { kind: "denied", error, notice: { title: "owlgate: Invalid policy config", body, item: { kind: "invalid_policy_allow", error } } };
  if (!isDelegationRelaxationOnlyError(issues)) return { kind: "allowed", error, notice: { title, body, item: { kind: "invalid_policy_allow", error, includeTestHint: hasTestHint } } };
  // The repository asks for more delegation than the owner allows. The owner's bounds stay in force.
  const conflict = (blocking: boolean, outcome: string): Notice => ({ title: `owlgate: Repo delegation override conflicts with global policy (${outcome})`, body, item: { kind: "delegation_conflict", blocking, error } });
  const fallback = resolvePolicyForHook(repoRoot, { ...options, repoPolicyOverride: null });
  if (fallback.passThrough) return { kind: "conflict", error, notice: conflict(true, "review still expected") };
  return { kind: "policy", policy: fallback.policy, isRelaxed: true, notices: [conflict(false, "enforcing global bounds"), ...describeLayers(fallback)] };
}

function readAtRef(repoRoot: string, ref: string, options: { readonly env?: NodeJS.ProcessEnv }): Usable | Mistake {
  const at = resolvePolicyForRef(repoRoot, ref, options);
  return at.ok ? at.hook : { issues: at.issues ?? [], title: "owlgate: Invalid policy config (allowed through)", body: at.error, error: at.error, hasTestHint: false };
}

function readWorkingCopy(repoRoot: string, options: { readonly env?: NodeJS.ProcessEnv }): Usable | Mistake {
  const read = resolvePolicyForHook(repoRoot, options);
  return read.passThrough ? { issues: read.issues, title: read.notifyTitle, body: read.notifyBody, error: read.errorDetail ?? read.notifyBody, hasTestHint: Boolean(read.errorDetail) } : read;
}

function describeLayers({ globalWarning, inheritedRepoWarning, globalRelaxations, inheritedRepoRelaxations = [], layers }: Usable): readonly Notice[] {
  const ignored = [["global", globalWarning], ["primary_repo", inheritedRepoWarning]] as const, notices: Notice[] = [];
  for (const [layer, w] of ignored) if (w) notices.push({ title: w.notifyTitle, body: w.notifyBody, item: { kind: "invalid_layer", layer, path: w.path, error: w.detail ?? w.notifyBody } });
  const relax = (layer: "global" | "primary_repo", path: string, title: string, what: string, relaxations: readonly string[]) => {
    if (relaxations.length > 0) notices.push({ title: `owlgate: ${title} relaxed default gates`, body: `${what} ${path} includes relaxations: ${relaxations.join("; ")}`, item: { kind: "relaxed_layer", layer, path, relaxations } });
  };
  relax("global", layers.global ?? "global policy.yaml", "Global policy", "Global policy", globalRelaxations);
  relax("primary_repo", layers.repo ?? "primary .owlgate/policy.yaml", "Primary repo policy", "Inherited primary repo policy", inheritedRepoRelaxations);
  return notices;
}

const NO_RULES: L2RuleSet = { version: 1, path_globs: [], command_patterns: [], change_types: [] };

/** The high-risk rules. When those of the repository cannot be read, the built-in ones apply and the check counts as weakened. */
export function readGateRules(repoRoot: string, ref: string | null): { readonly rules: L2RuleSet; readonly isBroken: boolean } {
  let baseline = NO_RULES;
  try {
    baseline = loadTrustedBaselineL2Rules();
    if (!ref) return { rules: loadBundledL2Rules(repoRoot), isBroken: false };
    const own = readGitFileAtRef(repoRoot, ref, "policy/l2-rules.yaml");
    if (own.status !== "found") return { rules: baseline, isBroken: own.status === "broken" };
    return { rules: mergeL2RuleSetsMonotonic(baseline, parseL2RulesYaml(own.raw, `${ref.slice(0, 7)}:policy/l2-rules.yaml`)), isBroken: false };
  } catch { return { rules: baseline, isBroken: true }; }
}
