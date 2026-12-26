import type { PolicyRubricItemView, PolicySavePatch, PolicySummaryView } from "../views/policy.js";
import { mergePolicySavePatch } from "./patch.js";

/** Brings back what a project had of its own after a click dropped it. */
type Fields = Readonly<Record<string, unknown>>;
const SAVED_REVIEW_KEYS: readonly string[] = ["arbitrate_after", "max_rounds", "rotate_after_rounds", "rotate_after_tokens"];
const RUBRIC_FIELDS = ["enforcement", "paths"] as const;
const NAMED = [{ section: "quota", list: "agents" }, { section: "rubrics", list: "items" }] as const;

/** Only the rubric subfields that the project itself set. Null when provenance is unknown or empty. */
function ownRubric(before: PolicySummaryView, id: string): PolicyRubricItemView | null {
  const entry = before.rubrics?.items[id], sources = before.rubricFieldSources?.[id];
  if (!entry || !sources) return null;
  const own = RUBRIC_FIELDS.filter((field) => sources[field] === "repo" && entry[field] !== undefined).map((field) => [field, entry[field]]);
  return own.length > 0 ? Object.fromEntries(own) : null;
}
function valueOf(before: PolicySummaryView, section: string, field: string): unknown {
  const { crossFamily, reviewerCandidates, oracleCandidates, review, delegation, rubrics, oracle } = before;
  switch (section) {
    case "cross_family": return (crossFamily as unknown as Fields)[field];
    case "roles": return ({ reviewer: reviewerCandidates, oracle: oracleCandidates } as Fields)[field];
    case "review": return SAVED_REVIEW_KEYS.includes(field) ? (review as unknown as Fields)[field] : undefined;
    // A save cannot write "all paths" for one project.
    case "delegation": return field === "allowed_paths" ? (delegation?.allowed_paths ?? undefined) : (delegation as unknown as Fields | undefined)?.[field];
    case "rubrics": return field === "max_tokens_per_stage" ? rubrics?.max_tokens_per_stage : undefined;
    case "oracle": return field === "confirm_plans" ? oracle?.confirm_plans : undefined;
    default: return undefined;
  }
}
function patchOf(before: PolicySummaryView, key: string): PolicySavePatch | null {
  for (const { section, list } of NAMED) {
    const prefix = `${section}.${list}.`, id = key.slice(prefix.length);
    if (!key.startsWith(prefix)) continue;
    const entry = section === "quota" ? before.quota?.agents[id] : ownRubric(before, id);
    return entry ? { [section]: { [list]: { [id]: entry } } } : null;
  }
  const [section = "", field = ""] = key.split("."), value = valueOf(before, section, field);
  return value === undefined ? null : { [section]: { [field]: value } };
}

const ownKeys = ({ fieldSources }: PolicySummaryView, keys: readonly string[]): readonly string[] => keys.filter((key) => fieldSources?.[key] === "repo");
/** The project's own settings that the panel does not know well enough to write again. */
export const unrestorableKeys = (before: PolicySummaryView, keys: readonly string[]): readonly string[] => ownKeys(before, keys).filter((key) => patchOf(before, key) === null);
/** The change that gives the project its values back. Null when it would not bring all of them. */
export function patchToRestore(before: PolicySummaryView, keys: readonly string[]): PolicySavePatch | null {
  const patches = ownKeys(before, keys).map((key) => patchOf(before, key));
  if (patches.length === 0 || patches.includes(null)) return null;
  return patches.reduce<PolicySavePatch>((all, patch) => mergePolicySavePatch(all, patch!), {});
}
