import type { OwlGatePolicy, OwlGatePolicyOverlay } from "../contracts/index.js";
import { resolveDelegationConfig } from "./delegation.js";
import { DELEGATION_KEYS, ORACLE_SCALAR_KEYS, REVIEW_SCALAR_KEYS } from "./policy-layers.js";
import { resolveCrossFamilyConfig, resolveOracleConfig, resolveReviewConfig } from "./policy.js";
import { getAgentQuotaThreshold, resolveQuotaConfig } from "./quota.js";
import { resolveRubricsConfig } from "./rubrics.js";
import { isPlainObject } from "./utils.js";

/** Changes to the content of one policy file. Nothing here reads or writes a file. */

export type PolicyFields = Record<string, unknown>;

const UNSAFE_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
function segmentsOf(dottedKey: string): readonly string[] | null {
  const segments = dottedKey.split(".").filter(Boolean);
  return segments.length === 0 || segments.some((s) => UNSAFE_SEGMENTS.has(s)) ? null : segments;
}
const ownValue = (from: unknown, key: string): unknown => (isPlainObject(from) && Object.hasOwn(from, key) ? from[key] : undefined);

export const getNested = (layer: PolicyFields, dottedKey: string): unknown => segmentsOf(dottedKey)?.reduce<unknown>(ownValue, layer);

/** The object at `key`, which is made when there is none. */
function child(of: PolicyFields, key: string): PolicyFields {
  const found = ownValue(of, key), made: PolicyFields = {};
  if (isPlainObject(found)) return found;
  of[key] = made;
  return made;
}

export function setNested(layer: PolicyFields, dottedKey: string, value: unknown): boolean {
  const segments = segmentsOf(dottedKey);
  if (!segments) return false;
  segments.slice(0, -1).reduce(child, layer)[segments.at(-1)!] = structuredClone(value);
  return true;
}

/** Also removes the parents that are empty afterwards. */
export function deleteNested(layer: PolicyFields, dottedKey: string): boolean {
  const [key, ...rest] = segmentsOf(dottedKey) ?? [];
  if (key === undefined || !Object.hasOwn(layer, key)) return false;
  if (rest.length === 0) return delete layer[key];
  const inner = layer[key];
  if (!isPlainObject(inner) || !deleteNested(inner, rest.join("."))) return false;
  dropEmpty(layer, key);
  return true;
}

function dropEmpty(from: PolicyFields, key: string): void {
  const value = from[key];
  if (isPlainObject(value) && Object.keys(value).length === 0) delete from[key];
}

/** What OwlGate writes: no empty sections, no removed fields, and always a version. */
export function normalizeLayer(layer: PolicyFields): PolicyFields {
  const next = structuredClone(layer), { quota, delegation, rubrics } = next;
  if (isPlainObject(quota)) dropEmpty(quota, "agents");
  if (isPlainObject(delegation)) {
    for (const key of DELEGATION_KEYS) if (delegation[key] === null) delete delegation[key];
    if (typeof delegation["script"] === "string" && !delegation["script"].trim()) delete delegation["script"];
  }
  if (isPlainObject(rubrics)) {
    const { items } = rubrics;
    if (isPlainObject(items)) for (const id of Object.keys(items)) if (items[id] === null) delete items[id]; else dropEmpty(items, id);
    dropEmpty(rubrics, "items");
  }
  for (const key of ["quota", "delegation", "rubrics", "cross_family", "roles", "review", "oracle"]) dropEmpty(next, key);
  if (next["version"] === undefined) next["version"] = 1;
  return next;
}

/** Undefined leaves a field as it is, and null removes it. */
function patchFields(into: PolicyFields, patch: PolicyFields): void {
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete into[key];
    else if (value !== undefined) into[key] = structuredClone(value);
  }
}

/** Applies a patch to a layer: field by field in most sections, and a whole rule at a time for an agent's quota. */
export function patchLayer(layer: PolicyFields, patch: PolicyFields): void {
  const section = (name: string): PolicyFields | null => (isPlainObject(patch[name]) ? patch[name] : null);
  if (Array.isArray(patch["rules"])) layer["rules"] = structuredClone(patch["rules"]);
  for (const name of ["cross_family", "roles", "review", "oracle"]) if (section(name)) patchFields(child(layer, name), section(name)!);
  const agents = section("quota")?.["agents"], delegation = section("delegation"), { items, ...rubrics } = section("rubrics") ?? {};
  if (isPlainObject(agents)) patchFields(child(child(layer, "quota"), "agents"), agents);
  if (delegation) patchFields(child(layer, "delegation"), delegation);
  if (section("rubrics")) patchFields(child(layer, "rubrics"), rubrics);
  if (!isPlainObject(items)) return;
  const into = child(child(layer, "rubrics"), "items");
  for (const [id, entry] of Object.entries(items)) if (isPlainObject(entry)) patchFields(child(into, id), entry); else patchFields(into, { [id]: entry });
}

const PROMOTABLE: Readonly<Record<string, readonly string[]>> = {
  review: [...REVIEW_SCALAR_KEYS, "generated_paths"], oracle: ORACLE_SCALAR_KEYS, cross_family: ["reviewer", "oracle"], roles: ["oracle", "reviewer"], delegation: ["enabled", "allowed_paths"],
};
const QUOTA_RULE_RE = /^quota\.agents\.[^.]*$/;

/** The single fields that a key stands for. */
function leavesOf(layer: PolicyFields, key: string): readonly string[] {
  const isQuota = key === "quota" || key === "quota.agents", container = getNested(layer, isQuota ? "quota.agents" : key);
  if (isQuota) return isPlainObject(container) ? Object.keys(container).map((agent) => `quota.agents.${agent}`) : [];
  if (!Object.hasOwn(PROMOTABLE, key)) return [key];
  return isPlainObject(container) ? PROMOTABLE[key]!.filter((name) => Object.hasOwn(container, name)).map((name) => `${key}.${name}`) : [];
}

export type Promotion = { readonly repo: PolicyFields; readonly global: PolicyFields; readonly promoted: readonly string[] } | { readonly error: string };

/** Moves fields from the repository's policy to the user's own. */
export function promoteFields(repoLayer: PolicyFields, globalLayer: PolicyFields, keys: readonly string[]): Promotion {
  const repo = structuredClone(repoLayer), global = structuredClone(globalLayer), promoted = new Set<string>();
  for (const key of keys.flatMap((k) => leavesOf(repoLayer, k))) {
    const value = getNested(repoLayer, key), isRule = QUOTA_RULE_RE.test(key);
    if (value === undefined || (isRule && !isPlainObject(value))) continue;
    if (!isRule && isPlainObject(value)) return { error: `Cannot promote container key "${key}" directly; specify concrete leaf keys.` };
    setNested(global, key, value);
    deleteNested(repo, key);
    promoted.add(key);
  }
  return { repo, global, promoted: [...promoted] };
}

const isSame = (own: unknown, below: unknown): boolean => own !== undefined && JSON.stringify(own) === JSON.stringify(below);

/** Fields of a repository's policy that change nothing, because the layers below already say the same. */
export function findRedundantRepoOverrides(own: OwlGatePolicyOverlay, below: OwlGatePolicy): string[] {
  const same = <T extends object>(section: string, mine: Partial<T> | undefined, theirs: T, keys: readonly (keyof T & string)[]) => keys.filter((k) => isSame(mine?.[k], theirs[k])).map((k) => `${section}.${k}`);
  const review = resolveReviewConfig(below), quota = resolveQuotaConfig(below), rubrics = resolveRubricsConfig(below);
  const isSameQuota = (agent: string, rule: { readonly session?: number; readonly weekly?: number } | undefined) => {
    const { session, weekly } = getAgentQuotaThreshold(quota, agent);
    return rule !== undefined && (rule.session ?? 0) === session && (rule.weekly ?? 0) === weekly;
  };
  const isSameRubric = (id: string, entry: { readonly enforcement?: string; readonly paths?: readonly string[] } | undefined) => {
    const lower = rubrics.items[id];
    return Boolean(entry && lower) && entry!.enforcement === lower!.enforcement && isSame(entry!.paths ?? null, lower!.paths ?? null);
  };
  return [
    ...same("cross_family", own.cross_family, resolveCrossFamilyConfig(below), ["reviewer", "oracle"]),
    ...same("review", own.review, review, REVIEW_SCALAR_KEYS), ...same("oracle", own.oracle, resolveOracleConfig(below), ORACLE_SCALAR_KEYS), ...same("review", own.review, review, ["generated_paths"]),
    ...same("roles", own.roles, below.roles, ["oracle", "reviewer"]),
    ...Object.entries(own.quota?.agents ?? {}).filter(([agent, rule]) => isSameQuota(agent, rule)).map(([agent]) => `quota.agents.${agent}`),
    ...same("delegation", own.delegation, resolveDelegationConfig(below), ["enabled", "allowed_paths"]),
    ...same("rubrics", own.rubrics, { max_tokens_per_stage: rubrics.maxTokensPerStage }, ["max_tokens_per_stage"]),
    ...Object.entries(own.rubrics?.items ?? {}).filter(([id, entry]) => isSameRubric(id, entry)).map(([id]) => `rubrics.items.${id}`),
    ...(isSame(own.rules, below.rules) ? ["rules"] : []),
  ];
}
