import { DEFAULT_REVIEW_CONFIG } from "../../../kernel/policy.js";
import type { PolicyChange } from "../hosts/client.js";
import { isValidPolicySummary } from "../views/checks.js";
import type { PolicyFieldSource, PolicySummaryView } from "../views/policy.js";
import { parsePolicyObject, repoPolicyPathOf } from "./summary.js";

/** Works out how a policy looks after a change, from the reply of the host, so that it does not have to be read again. */
export interface PolicyEditKeys { readonly kind: "save" | "unset" | "promote"; readonly keys: readonly string[] }
type Sources = Readonly<Record<string, PolicyFieldSource>>;

const orNull = (text: string | null | undefined): string | null => (text?.trim() ? text : null);
const withSources = (before: Sources | undefined, keys: readonly string[], sourceOf: (key: string) => PolicyFieldSource): { readonly fieldSources?: Sources } => {
  const fieldSources = { ...before, ...Object.fromEntries(keys.map((key) => [key, sourceOf(key)])) };
  return Object.keys(fieldSources).length > 0 ? { fieldSources } : {};
};
export const touchesDelegation = ({ keys }: PolicyEditKeys): boolean => keys.some((key) => key === "delegation" || key.startsWith("delegation."));

/** The owner's own policy. */
export function globalAfter(before: PolicySummaryView, { kind, keys }: PolicyEditKeys, reply: PolicyChange): PolicySummaryView | null {
  const hash = orNull(reply.hash === undefined ? before.hashes?.global : reply.hash), path = reply.path ?? before.layers?.global ?? before.path ?? "~/.config/owlgate/policy.yaml";
  return parsePolicyObject(reply.policy, hash ? "global" : "default", path, { layers: { global: hash ? path : null, repo: null }, ...withSources(before.fieldSources, keys, () => (kind === "save" ? "global" : "default")), hashes: { global: hash, repo: null } });
}

/** The policy that counts in a repository. A field that the repository no longer sets comes from the layer below. */
export function repoAfter(before: PolicySummaryView, below: PolicySummaryView | undefined, repoRoot: string, { kind, keys }: PolicyEditKeys, reply: PolicyChange): PolicySummaryView | null {
  const firstKnown = (...hashes: ReadonlyArray<string | null | undefined>) => orNull(hashes.find((hash) => hash !== undefined));
  const globalHash = firstKnown(reply.globalHash, before.hashes?.global ?? below?.hashes?.global), repoHash = firstKnown(reply.repoHash, reply.hash, before.hashes?.repo);
  const globalPath = reply.globalPath ?? before.layers?.global ?? below?.layers?.global ?? null, repoPath = reply.repoPath ?? reply.path ?? before.layers?.repo ?? `${repoRoot}/.owlgate/policy.yaml`;
  const lower = globalPath ? "global" : "default", source = repoHash ? "repo" : lower, sourceOf = (key: string): PolicyFieldSource => (kind === "save" ? "repo" : kind === "promote" ? "global" : below?.fieldSources?.[key] ?? lower);
  return parsePolicyObject(reply.policy, source, repoHash ? repoPath : globalPath ?? repoPath, { layers: { global: globalPath, repo: repoHash ? repoPath : null }, ...withSources(before.fieldSources, keys, sourceOf), hashes: { global: globalHash, repo: repoHash } });
}
/** The file that was changed. */
export const changedFile = (reply: PolicyChange, before: PolicySummaryView | undefined, repoRoot: string): string => reply.repoPath ?? reply.path ?? repoPolicyPathOf(before) ?? `${repoRoot}/.owlgate/policy.yaml`;

const { max_concurrent_per_agent: _agents, generated_paths: _paths, ...REVIEW } = DEFAULT_REVIEW_CONFIG;
type Delegation = NonNullable<PolicySummaryView["delegation"]>;
const DELEGATION: Omit<Delegation, "allowed_paths"> & { readonly allowed_paths: null } = { enabled: true, quiet_window: null, script: null, default_lease_ttl: "8h", max_decisions_per_lease: 5, allowed_paths: null };
/** Takes each field from the layer that sets it. */
class LayerPicker {
  constructor(private readonly own: Sources) {}
  one<T>(key: string, ofRepo: T, ofGlobal: T): T { return this.own[key] === "repo" ? ofRepo : ofGlobal; }
  each<T>(prefix: string, ofRepo: Readonly<Record<string, T>> = {}, ofGlobal: Readonly<Record<string, T>> = {}): Record<string, T> {
    const ids = new Set([...Object.keys(ofGlobal), ...Object.keys(ofRepo)]), values = [...ids].map((id) => [id, this.one(`${prefix}.${id}`, ofRepo[id], ofGlobal[id])] as const);
    return Object.fromEntries(values.filter((entry): entry is [string, NonNullable<T> & T] => Boolean(entry[1])));
  }
  fields<T extends object>(prefix: string, ofRepo: Partial<T> | undefined, ofGlobal: Partial<T> | undefined, defaults: T): T {
    return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [key, this.one(`${prefix}.${key}`, ofRepo?.[key as keyof T], ofGlobal?.[key as keyof T]) ?? fallback])) as T;
  }
}

/** Puts a new global policy under the fields that a repository sets itself. Null when it is not known which fields these are. */
export function mergeGlobalIntoRepoPolicy(repo: PolicySummaryView, global: PolicySummaryView): PolicySummaryView | null {
  const own = repo.fieldSources;
  if (!own || !isValidPolicySummary(repo) || !isValidPolicySummary(global)) return null;
  const pick = new LayerPicker(own), rest = global.hashes?.global ? "global" : "default", { rubrics } = repo, lower = global.rubrics;
  return {
    ...repo, layers: { global: global.layers?.global ?? null, repo: repo.layers?.repo ?? repo.path }, hashes: { global: global.hashes?.global ?? null, repo: repo.hashes?.repo ?? null },
    fieldSources: { ...global.fieldSources, ...Object.fromEntries(Object.entries(own).map(([key, source]) => [key, source === "repo" ? source : global.fieldSources?.[key] ?? rest])) },
    crossFamily: { reviewer: pick.one("cross_family.reviewer", repo.crossFamily.reviewer, global.crossFamily.reviewer), oracle: pick.one("cross_family.oracle", repo.crossFamily.oracle, global.crossFamily.oracle) },
    review: pick.fields<PolicySummaryView["review"]>("review", repo.review, global.review, REVIEW),
    quota: { agents: pick.each("quota.agents", repo.quota?.agents, global.quota?.agents) },
    ...(repo.delegation || global.delegation ? { delegation: pick.fields<Delegation>("delegation", repo.delegation, global.delegation, DELEGATION) } : {}),
    ...(rubrics || lower ? { rubrics: { ...pick.fields<{ readonly max_tokens_per_stage: number }>("rubrics", rubrics, lower, { max_tokens_per_stage: 800 }), items: pick.each("rubrics.items", rubrics?.items, lower?.items) } } : {}),
    oracle: pick.fields<{ readonly confirm_plans: boolean }>("oracle", repo.oracle, global.oracle, { confirm_plans: false }),
    oracleCandidates: pick.one("roles.oracle", repo.oracleCandidates, global.oracleCandidates), reviewerCandidates: pick.one("roles.reviewer", repo.reviewerCandidates, global.reviewerCandidates), rules: pick.one("rules", repo.rules, global.rules),
  };
}
