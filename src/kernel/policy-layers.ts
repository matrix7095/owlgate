import type { OwlGatePolicy } from "../contracts/index.js";
import { DEFAULT_CROSS_FAMILY_CONFIG, resolveCrossFamilyConfig } from "./policy.js";
import { isPlainObject } from "./utils.js";

export const REVIEW_SCALAR_KEYS = ["arbitrate_after", "max_rounds", "rotate_after_rounds", "rotate_after_tokens", "timeout_minutes", "max_concurrent_per_agent"] as const;
export const ORACLE_SCALAR_KEYS = ["plan_max_rounds", "confirm_plans"] as const;
export const DELEGATION_KEYS = ["enabled", "quiet_window", "script", "default_lease_ttl", "max_decisions_per_lease", "allowed_paths"] as const;

export type PolicyLayerSource = "default" | "global" | "repo";
export interface RubricFieldSources {
  readonly enforcement?: PolicyLayerSource;
  readonly paths?: PolicyLayerSource;
}
type Fields = Record<string, unknown>;
type Accepts = (value: unknown) => boolean;

interface Section {
  readonly name: string;
  /** Fields that a layer replaces, and the values that count. */
  readonly fields: Readonly<Record<string, Accepts>>;
  /** Named entries that a layer adds to. `merge` makes the entry from the one below and the one in the layer. */
  readonly entries?: { readonly key: string; readonly idOf: (raw: string) => string; readonly merge: (below: Fields, own: Fields) => Fields };
  readonly keepEmpty?: true;
  readonly nullRemoves?: true;
}

const isSet: Accepts = (v) => v !== undefined, isFamily: Accepts = (v) => v === "prefer_cross" || v === "require_cross" || v === "any", isNumber: Accepts = (v) => typeof v === "number";
const RUBRIC_FIELDS = { enforcement: (v: unknown) => typeof v === "string", paths: Array.isArray } as const;
const all = (keys: readonly string[], accepts: Accepts) => Object.fromEntries(keys.map((k) => [k, accepts]));
const pick = (from: Fields, fields: Readonly<Record<string, Accepts>>): Fields => Object.fromEntries(Object.entries(fields).filter(([k, accepts]) => accepts(from[k])).map(([k]) => [k, structuredClone(from[k])]));

const SECTIONS: readonly Section[] = [
  { name: "cross_family", fields: all(["reviewer", "oracle"], isFamily), keepEmpty: true },
  { name: "roles", fields: all(["oracle", "reviewer"], Array.isArray), keepEmpty: true },
  { name: "review", fields: { ...all(REVIEW_SCALAR_KEYS, isSet), generated_paths: Array.isArray }, keepEmpty: true },
  { name: "oracle", fields: { ...all(ORACLE_SCALAR_KEYS, isSet), require_plan_for: Array.isArray } },
  { name: "quota", fields: {}, entries: { key: "agents", idOf: (raw) => raw.trim().toLowerCase(), merge: (_, own) => pick(own, { session: isNumber, weekly: isNumber }) } },
  { name: "delegation", fields: all(DELEGATION_KEYS, isSet), nullRemoves: true },
  { name: "rubrics", fields: { max_tokens_per_stage: isNumber }, entries: { key: "items", idOf: (raw) => raw, merge: (below, own) => ({ ...below, ...pick(own, RUBRIC_FIELDS) }) } },
];

const copyOf = (v: unknown): Fields => (isPlainObject(v) ? { ...v } : {});

function noteRubricSources(into: Record<string, RubricFieldSources>, id: string, entry: Fields, source: PolicyLayerSource): void {
  const hasEnf = RUBRIC_FIELDS.enforcement(entry["enforcement"]), hasPaths = RUBRIC_FIELDS.paths(entry["paths"]);
  if (hasEnf || hasPaths) into[id] = { ...into[id], ...(hasEnf ? { enforcement: source } : {}), ...(hasPaths ? { paths: source } : {}) };
}

/** Puts one layer on top of the merged policy and notes which layer each field comes from. Null in `delegation` removes the field. */
export function applyPolicyOverlayLayer(
  merged: Fields, fieldSources: Record<string, PolicyLayerSource>, layer: Fields, source: PolicyLayerSource, rubricFieldSources?: Record<string, RubricFieldSources>,
): void {
  if (!isPlainObject(merged["cross_family"])) merged["cross_family"] = { ...DEFAULT_CROSS_FAMILY_CONFIG };
  for (const { name, fields, entries, keepEmpty, nullRemoves } of SECTIONS) {
    const own = layer[name];
    if (!isPlainObject(own)) continue;
    const into = { ...copyOf(merged[name]), ...pick(own, fields) };
    for (const key of Object.keys(fields)) {
      if (fields[key]!(own[key])) fieldSources[`${name}.${key}`] = source;
      if (nullRemoves && own[key] === null) delete into[key];
    }
    const ownEntries = entries && own[entries.key];
    if (entries && isPlainObject(ownEntries)) {
      const below = copyOf(into[entries.key]);
      for (const [raw, entry] of Object.entries(ownEntries)) {
        const id = entries.idOf(raw);
        if (!id || !isPlainObject(entry)) continue;
        below[id] = entries.merge(copyOf(below[id]), entry);
        fieldSources[`${name}.${entries.key}.${id}`] = source;
        if (rubricFieldSources && name === "rubrics") noteRubricSources(rubricFieldSources, id, entry, source);
      }
      if (Object.keys(below).length > 0) into[entries.key] = below;
    }
    if (keepEmpty || Object.keys(into).length > 0) merged[name] = into; else delete merged[name];
  }
  if (Array.isArray(layer["rules"])) {
    merged["rules"] = structuredClone(layer["rules"]);
    fieldSources["rules"] = source;
  }
}

const NAMED_DEFAULTS = [
  "cross_family.reviewer", "cross_family.oracle", "roles.oracle", "roles.reviewer", "rules",
  ...REVIEW_SCALAR_KEYS.map((k) => `review.${k}`), ...ORACLE_SCALAR_KEYS.map((k) => `oracle.${k}`), ...DELEGATION_KEYS.map((k) => `delegation.${k}`),
];

/** The built-in policy as the lowest layer. A script never comes from it. */
export function startPolicyLayers(base: OwlGatePolicy): {
  readonly merged: Fields; readonly fieldSources: Record<string, PolicyLayerSource>; readonly rubricFieldSources: Record<string, RubricFieldSources>;
} {
  const { reviewer, oracle } = resolveCrossFamilyConfig(base), merged: Fields = { version: 1, cross_family: { reviewer, oracle } };
  const fieldSources: Record<string, PolicyLayerSource> = Object.fromEntries(NAMED_DEFAULTS.map((k) => [k, "default"]));
  const rubricFieldSources: Record<string, RubricFieldSources> = {};
  applyPolicyOverlayLayer(merged, fieldSources, { ...base, delegation: base.delegation && { ...base.delegation, script: undefined }, review: base.review && Object.keys(base.review).length > 0 ? base.review : undefined }, "default", rubricFieldSources);
  return { merged, fieldSources, rubricFieldSources };
}
