import type { PolicySavePatch } from "../views/policy.js";

/** Works with changes to a policy before they are saved. The panel uses it too. */
type Fields = Readonly<Record<string, unknown>>;
const SECTIONS = ["cross_family", "roles", "review", "delegation", "oracle"] as const;
const namesIn = (section: string, fields: object | undefined): readonly string[] => Object.keys(fields ?? {}).map((key) => `${section}.${key}`);
const setNames = (section: string, fields: Fields | undefined, keys: readonly string[]): readonly string[] => keys.filter((key) => fields?.[key] !== undefined).map((key) => `${section}.${key}`);

/** The names of the changed fields, as the CLI writes them. */
export const patchedPolicyKeys = ({ cross_family, roles, review, quota, delegation, rubrics, oracle }: PolicySavePatch): string[] => [
  ...setNames("cross_family", cross_family, ["reviewer", "oracle"]), ...setNames("roles", roles, ["reviewer", "oracle"]), ...namesIn("review", review), ...namesIn("quota.agents", quota?.agents), ...namesIn("delegation", delegation),
  ...(rubrics?.max_tokens_per_stage !== undefined ? ["rubrics.max_tokens_per_stage"] : []), ...namesIn("rubrics.items", rubrics?.items), ...namesIn("oracle", oracle),
];

function without(fields: object | undefined, newer: object | undefined): Fields | undefined {
  const left = Object.entries(fields ?? {}).filter(([key, value]) => value !== undefined && (newer as Fields | undefined)?.[key] === undefined);
  return left.length > 0 ? Object.fromEntries(left) : undefined;
}
const joined = (older: object | undefined, newer: object | undefined): Fields | undefined => (older || newer ? { ...older, ...newer } : undefined);
const present = (fields: Fields): PolicySavePatch => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as PolicySavePatch;

/** What is left of a change that failed after a newer one was made. */
export function subtractPolicySavePatch(failed: PolicySavePatch, newer: PolicySavePatch): PolicySavePatch {
  const agents = without(failed.quota?.agents, newer.quota?.agents), { items: failedItems, ...failedRubrics } = failed.rubrics ?? {}, { items: newerItems, ...newerRubrics } = newer.rubrics ?? {}, items = without(failedItems, newerItems), rubrics = without(failedRubrics, newerRubrics);
  return present({ ...Object.fromEntries(SECTIONS.map((section) => [section, without(failed[section], newer[section])])), quota: agents && { agents }, rubrics: joined(rubrics, items && { items }) });
}

export function mergePolicySavePatch(older: PolicySavePatch, newer: PolicySavePatch): PolicySavePatch {
  const agents = joined(older.quota?.agents, newer.quota?.agents), items = joined(older.rubrics?.items, newer.rubrics?.items), rubrics = joined(older.rubrics, newer.rubrics);
  return { ...older, ...present({ ...Object.fromEntries(SECTIONS.map((section) => [section, joined(older[section], newer[section])])), quota: agents && { agents }, rubrics: rubrics && { ...rubrics, ...(items ? { items } : {}) } }) };
}
