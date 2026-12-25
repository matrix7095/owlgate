import type { PolicyRubricItemView, PolicySavePatch, PolicySummaryView } from "../views/policy.js";
import { mergePolicySavePatch } from "./patch.js";

/** Brings back what a project had of its own after a click dropped it. */
type Fields = Readonly<Record<string, unknown>>;
const SAVED_REVIEW_KEYS: readonly string[] = ["arbitrate_after", "max_rounds", "rotate_after_rounds", "rotate_after_tokens"];
const NAMED = [{ section: "quota", list: "agents" }, { section: "rubrics", list: "items" }] as const;

/** The file adds a rubric to the global one, so only the part that differs is written. */
function ownPart(item: PolicyRubricItemView, below: PolicyRubricItemView | undefined): Fields {
  const own = Object.entries(item).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify((below as Fields | undefined)?.[key]));
  return own.length > 0 ? Object.fromEntries(own) : { ...item };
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
function patchOf(before: PolicySummaryView, after: PolicySummaryView | undefined, key: string): PolicySavePatch | null {
  for (const { section, list } of NAMED) {
    const prefix = `${section}.${list}.`, id = key.slice(prefix.length);
    if (!key.startsWith(prefix)) continue;
    const entry = section === "quota" ? before.quota?.agents[id] : before.rubrics?.items[id];
    return entry ? { [section]: { [list]: { [id]: section === "quota" ? entry : ownPart(entry as PolicyRubricItemView, after?.rubrics?.items[id]) } } } : null;
  }
  const [section = "", field = ""] = key.split("."), value = valueOf(before, section, field);
  return value === undefined ? null : { [section]: { [field]: value } };
}

const ownKeys = ({ fieldSources }: PolicySummaryView, keys: readonly string[]): readonly string[] => keys.filter((key) => fieldSources?.[key] === "repo");
/** The project's own settings that the panel does not know well enough to write again. */
export const unrestorableKeys = (before: PolicySummaryView, keys: readonly string[]): readonly string[] => ownKeys(before, keys).filter((key) => patchOf(before, undefined, key) === null);
/** The change that gives the project its values back. Null when it would not bring all of them. */
export function patchToRestore(before: PolicySummaryView, after: PolicySummaryView | undefined, keys: readonly string[]): PolicySavePatch | null {
  const patches = ownKeys(before, keys).map((key) => patchOf(before, after, key));
  if (patches.length === 0 || patches.includes(null)) return null;
  return patches.reduce<PolicySavePatch>((all, patch) => mergePolicySavePatch(all, patch!), {});
}
