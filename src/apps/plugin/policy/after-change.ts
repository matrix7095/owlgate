import { DEFAULT_REVIEW_CONFIG } from "../../../kernel/policy.js";
import type { PolicyChange } from "../hosts/client.js";
import { isValidPolicySummary } from "../views/checks.js";
import type { PolicyFieldSource, PolicyRubricFieldSources, PolicyRubricItemView, PolicySavePatch, PolicySummaryView } from "../views/policy.js";
import type { ExpectedPolicyVersion } from "./known.js";
import { parsePolicyObject, repoPolicyPathOf } from "./summary.js";

/** Works out how a policy looks after a change, from the reply of the host, so that it does not have to be read again. */
export interface PolicyEditKeys { readonly kind: "save" | "unset" | "promote"; readonly keys: readonly string[]; readonly patch?: PolicySavePatch; readonly expected?: ExpectedPolicyVersion }
type Sources = Readonly<Record<string, PolicyFieldSource>>;
type RubricSources = Readonly<Record<string, PolicyRubricFieldSources>>;
type RubricItems = Readonly<Record<string, PolicyRubricItemView>>;
const RUBRIC_ITEM_PREFIX = "rubrics.items.";
const RUBRIC_SUBKEY_RE = /^rubrics\.items\.(.+)\.(enforcement|paths)$/;

const orNull = (text: string | null | undefined): string | null => (text?.trim() ? text : null);
const withSources = (before: Sources | undefined, keys: readonly string[], sourceOf: (key: string) => PolicyFieldSource): { readonly fieldSources?: Sources } => {
  const fieldSources = { ...before, ...Object.fromEntries(keys.filter((key) => !RUBRIC_SUBKEY_RE.test(key)).map((key) => [key, sourceOf(key)])) };
  return Object.keys(fieldSources).length > 0 ? { fieldSources } : {};
};
export const touchesDelegation = ({ keys }: PolicyEditKeys): boolean => keys.some((key) => key === "delegation" || key.startsWith("delegation."));

function fallbackRubricSource(id: string, items: RubricItems | undefined, lower: PolicyFieldSource): PolicyRubricFieldSources | undefined {
  const item = items?.[id];
  if (!item) return undefined;
  const next: PolicyRubricFieldSources = { ...(item.enforcement !== undefined ? { enforcement: lower } : {}), ...(item.paths !== undefined ? { paths: lower } : {}) };
  return next.enforcement || next.paths ? next : undefined;
}
function inheritedRubricSource(id: string, scope: "global" | "repo", below: RubricSources | undefined, items: RubricItems | undefined, lower: PolicyFieldSource): PolicyRubricFieldSources | undefined {
  return scope === "repo" ? (below ? below[id] : fallbackRubricSource(id, items, lower)) : undefined;
}
function rubricSourcesAfterSave(before: RubricSources, edit: PolicyEditKeys, scope: "global" | "repo", below: RubricSources | undefined, items: RubricItems | undefined, lower: PolicyFieldSource): RubricSources | undefined {
  if (!edit.patch && edit.keys.some((key) => key.startsWith(RUBRIC_ITEM_PREFIX))) return undefined;
  const next: Record<string, PolicyRubricFieldSources> = { ...before };
  for (const [id, entry] of Object.entries(edit.patch?.rubrics?.items ?? {})) {
    const updated = entry === null ? inheritedRubricSource(id, scope, below, items, lower) : { ...next[id], ...(entry.enforcement !== undefined ? { enforcement: scope } : {}), ...(entry.paths !== undefined ? { paths: scope } : {}) };
    if (updated && (updated.enforcement || updated.paths)) next[id] = updated;
    else delete next[id];
  }
  return next;
}
function unsetRubricKey(next: Record<string, PolicyRubricFieldSources>, key: string, scope: "global" | "repo", below: RubricSources | undefined, items: RubricItems | undefined, lower: PolicyFieldSource): void {
  if (key === "rubrics" || key === "rubrics.items") {
    for (const id of Object.keys(next)) delete next[id];
    if (scope === "repo") for (const id of new Set([...Object.keys(below ?? {}), ...Object.keys(items ?? {})])) {
      const inherited = inheritedRubricSource(id, scope, below, items, lower);
      if (inherited) next[id] = inherited;
    }
    return;
  }
  if (!key.startsWith(RUBRIC_ITEM_PREFIX)) return;
  const rest = key.slice(RUBRIC_ITEM_PREFIX.length), sub = /^(.*)\.(enforcement|paths)$/.exec(rest);
  if (sub) {
    const id = sub[1]!, field = sub[2] as "enforcement" | "paths", other = field === "enforcement" ? "paths" : "enforcement";
    const kept = next[id]?.[other], inherited = inheritedRubricSource(id, scope, below, items, lower)?.[field];
    const updated: PolicyRubricFieldSources = { ...(kept ? { [other]: kept } : {}), ...(inherited ? { [field]: inherited } : {}) };
    if (updated.enforcement || updated.paths) next[id] = updated; else delete next[id];
    return;
  }
  const inherited = inheritedRubricSource(rest, scope, below, items, lower);
  if (inherited) next[rest] = inherited; else delete next[rest];
}
function promoteRubricKey(next: Record<string, PolicyRubricFieldSources>, key: string): void {
  if (!key.startsWith(RUBRIC_ITEM_PREFIX)) return;
  const rest = key.slice(RUBRIC_ITEM_PREFIX.length), sub = /^(.*)\.(enforcement|paths)$/.exec(rest);
  if (sub) {
    const id = sub[1]!, field = sub[2] as "enforcement" | "paths", cur = next[id];
    if (cur?.[field] === "repo") next[id] = { ...cur, [field]: "global" };
    return;
  }
  const cur = next[rest];
  if (cur) next[rest] = { ...(cur.enforcement ? { enforcement: cur.enforcement === "repo" ? "global" : cur.enforcement } : {}), ...(cur.paths ? { paths: cur.paths === "repo" ? "global" : cur.paths } : {}) };
}
function nextRubricSources(before: RubricSources | undefined, below: RubricSources | undefined, edit: PolicyEditKeys, scope: "global" | "repo", lower: PolicyFieldSource, items: RubricItems | undefined): RubricSources | undefined {
  if (!before) return undefined;
  if (edit.kind === "save") return rubricSourcesAfterSave(before, edit, scope, below, items, lower);
  const next: Record<string, PolicyRubricFieldSources> = { ...before };
  for (const key of edit.keys) if (edit.kind === "unset") unsetRubricKey(next, key, scope, below, items, lower); else promoteRubricKey(next, key);
  return next;
}

function rubricEntrySource(sub: PolicyRubricFieldSources | undefined, fallback: PolicyFieldSource): PolicyFieldSource {
  if (sub?.enforcement === "repo" || sub?.paths === "repo") return "repo";
  if (sub?.enforcement === "global" || sub?.paths === "global") return "global";
  return fallback;
}
function syncRubricSubkeyFieldSources(parsed: PolicySummaryView, edit: PolicyEditKeys, rubricFieldSources: RubricSources | undefined, lower: PolicyFieldSource): PolicySummaryView {
  const subIds = [...new Set(edit.keys.map((key) => RUBRIC_SUBKEY_RE.exec(key)?.[1]).filter((id): id is string => Boolean(id)))];
  if (subIds.length === 0 || !rubricFieldSources) return rubricFieldSources ? { ...parsed, rubricFieldSources } : parsed;
  const fieldSources: Record<string, PolicyFieldSource> = { ...parsed.fieldSources };
  for (const id of subIds) fieldSources[`${RUBRIC_ITEM_PREFIX}${id}`] = rubricEntrySource(rubricFieldSources[id], lower);
  return { ...parsed, fieldSources, rubricFieldSources };
}
function withRubricSources(parsed: PolicySummaryView | null, before: RubricSources | undefined, below: RubricSources | undefined, edit: PolicyEditKeys, scope: "global" | "repo", lower: PolicyFieldSource): PolicySummaryView | null {
  if (!parsed) return null;
  const rubricFieldSources = nextRubricSources(before, below, edit, scope, lower, parsed.rubrics?.items);
  return syncRubricSubkeyFieldSources(parsed, edit, rubricFieldSources, lower);
}

/** The owner's own policy. */
export function globalAfter(before: PolicySummaryView, edit: PolicyEditKeys, reply: PolicyChange): PolicySummaryView | null {
  const { kind, keys } = edit, hash = orNull(reply.hash === undefined ? before.hashes?.global : reply.hash), path = reply.path ?? before.layers?.global ?? before.path ?? "~/.config/owlgate/policy.yaml";
  const parsed = parsePolicyObject(reply.policy, hash ? "global" : "default", path, { layers: { global: hash ? path : null, repo: null }, ...withSources(before.fieldSources, keys, () => (kind === "save" ? "global" : "default")), hashes: { global: hash, repo: null } });
  return withRubricSources(parsed, before.rubricFieldSources, undefined, edit, "global", "default");
}

const firstHash = (...hashes: ReadonlyArray<string | null | undefined>) => orNull(hashes.find((hash) => hash !== undefined));

/** The policy that counts in a repository. A field that the repository no longer sets comes from the layer below. */
export function repoAfter(before: PolicySummaryView, below: PolicySummaryView | undefined, repoRoot: string, edit: PolicyEditKeys, reply: PolicyChange): PolicySummaryView | null {
  const { kind, keys } = edit, globalHash = firstHash(reply.globalHash, before.hashes?.global, below?.hashes?.global), repoHash = firstHash(reply.repoHash, reply.hash, before.hashes?.repo);
  const globalPath = reply.globalPath ?? before.layers?.global ?? below?.layers?.global ?? null, repoPath = reply.repoPath ?? reply.path ?? before.layers?.repo ?? `${repoRoot}/.owlgate/policy.yaml`;
  const lower: PolicyFieldSource = globalPath ? "global" : "default", source: PolicyFieldSource = repoHash ? "repo" : lower;
  const sourceOf = (key: string): PolicyFieldSource => (kind === "save" ? "repo" : kind === "promote" ? "global" : below?.fieldSources?.[key] ?? lower);
  const parsed = parsePolicyObject(reply.policy, source, repoHash ? repoPath : globalPath ?? repoPath, { layers: { global: globalPath, repo: repoHash ? repoPath : null }, ...withSources(before.fieldSources, keys, sourceOf), hashes: { global: globalHash, repo: repoHash } });
  return withRubricSources(parsed, before.rubricFieldSources, below?.rubricFieldSources, edit, "repo", lower);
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

function pickRubricSubfield<K extends "enforcement" | "paths">(
  field: K, own: PolicyRubricFieldSources | undefined, below: PolicyRubricFieldSources | undefined,
  repoItem: PolicyRubricItemView | undefined, globalItem: PolicyRubricItemView | undefined, rest: PolicyFieldSource,
): { readonly value: PolicyRubricItemView[K] | undefined; readonly source: PolicyFieldSource | undefined } {
  if (own?.[field] === "repo") return { value: repoItem?.[field], source: "repo" };
  const value = globalItem?.[field];
  return { value, source: value !== undefined ? (below?.[field] ?? rest) : undefined };
}

function mergeRubricItems(repo: PolicySummaryView, global: PolicySummaryView, pick: LayerPicker, rest: PolicyFieldSource): { readonly items: Record<string, PolicyRubricItemView>; readonly rubricFieldSources?: RubricSources } {
  const repoItems = repo.rubrics?.items ?? {}, globalItems = global.rubrics?.items ?? {};
  if (!repo.rubricFieldSources) return { items: pick.each("rubrics.items", repoItems, globalItems) };
  const items: Record<string, PolicyRubricItemView> = {}, sources: Record<string, PolicyRubricFieldSources> = {};
  for (const id of new Set([...Object.keys(globalItems), ...Object.keys(repoItems)])) {
    const enf = pickRubricSubfield("enforcement", repo.rubricFieldSources[id], global.rubricFieldSources?.[id], repoItems[id], globalItems[id], rest);
    const paths = pickRubricSubfield("paths", repo.rubricFieldSources[id], global.rubricFieldSources?.[id], repoItems[id], globalItems[id], rest);
    if (enf.value !== undefined || paths.value !== undefined) items[id] = { ...(enf.value !== undefined ? { enforcement: enf.value } : {}), ...(paths.value !== undefined ? { paths: paths.value } : {}) };
    if (enf.source || paths.source) sources[id] = { ...(enf.source ? { enforcement: enf.source } : {}), ...(paths.source ? { paths: paths.source } : {}) };
  }
  return { items, rubricFieldSources: sources };
}

/** Puts a new global policy under the fields that a repository sets itself. Null when it is not known which fields these are. */
export function mergeGlobalIntoRepoPolicy(repo: PolicySummaryView, global: PolicySummaryView): PolicySummaryView | null {
  const own = repo.fieldSources;
  if (!own || !isValidPolicySummary(repo) || !isValidPolicySummary(global)) return null;
  const pick = new LayerPicker(own), rest: PolicyFieldSource = global.hashes?.global ? "global" : "default", { rubrics } = repo, lower = global.rubrics;
  const mergedRubrics = rubrics || lower ? mergeRubricItems(repo, global, pick, rest) : null;
  return {
    ...repo, layers: { global: global.layers?.global ?? null, repo: repo.layers?.repo ?? repo.path }, hashes: { global: global.hashes?.global ?? null, repo: repo.hashes?.repo ?? null },
    fieldSources: { ...global.fieldSources, ...Object.fromEntries(Object.entries(own).map(([key, source]) => [key, source === "repo" ? source : global.fieldSources?.[key] ?? rest])) },
    ...(mergedRubrics?.rubricFieldSources ? { rubricFieldSources: mergedRubrics.rubricFieldSources } : {}),
    crossFamily: { reviewer: pick.one("cross_family.reviewer", repo.crossFamily.reviewer, global.crossFamily.reviewer), oracle: pick.one("cross_family.oracle", repo.crossFamily.oracle, global.crossFamily.oracle) },
    review: pick.fields<PolicySummaryView["review"]>("review", repo.review, global.review, REVIEW),
    quota: { agents: pick.each("quota.agents", repo.quota?.agents, global.quota?.agents) },
    ...(repo.delegation || global.delegation ? { delegation: pick.fields<Delegation>("delegation", repo.delegation, global.delegation, DELEGATION) } : {}),
    ...(mergedRubrics ? { rubrics: { ...pick.fields<{ readonly max_tokens_per_stage: number }>("rubrics", rubrics, lower, { max_tokens_per_stage: 800 }), items: mergedRubrics.items } } : {}),
    oracle: pick.fields<{ readonly confirm_plans: boolean }>("oracle", repo.oracle, global.oracle, { confirm_plans: false }),
    oracleCandidates: pick.one("roles.oracle", repo.oracleCandidates, global.oracleCandidates), reviewerCandidates: pick.one("roles.reviewer", repo.reviewerCandidates, global.reviewerCandidates), rules: pick.one("rules", repo.rules, global.rules),
  };
}
