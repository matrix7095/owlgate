import { DEFAULT_MAX_TOKENS_PER_STAGE, resolveRubricsConfig, type RubricEnforcement } from "../../../../kernel/rubrics.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";
import type { PolicyRubricItemView, PolicyRubricsView, PolicySavePatch } from "../../views/policy.js";
import type { RubricCatalogItemView } from "../../views/snapshot.js";

export type { RubricEnforcement };
export interface RubricsDraftState { readonly maxTokensPerStage: number; readonly items: Readonly<Record<string, PolicyRubricItemView>> }
type NamedRubric = Pick<RubricCatalogItemView, "id" | "namespace" | "description">;
type Message = (params: Record<string, never>, options: { readonly locale: SupportedLocale }) => string;
export const DEFAULT_RUBRICS_DRAFT: RubricsDraftState = { maxTokensPerStage: DEFAULT_MAX_TOKENS_PER_STAGE, items: {} };

export const normalizeRubricsDraft = (rubrics: PolicyRubricsView | undefined): RubricsDraftState => (rubrics && typeof rubrics === "object" ? resolveRubricsConfig({ rubrics }) : DEFAULT_RUBRICS_DRAFT);
export const getEffectiveRubricEnforcement = (draft: RubricsDraftState, item: Pick<RubricCatalogItemView, "id" | "defaultEnforcement">): RubricEnforcement => draft.items[item.id]?.enforcement ?? item.defaultEnforcement;
export function getEffectiveRubricPaths(draft: RubricsDraftState, item: Pick<RubricCatalogItemView, "id" | "paths">): readonly string[] {
  const own = draft.items[item.id]?.paths;
  return own?.length ? own : item.paths;
}

const samePaths = (a: readonly string[] | undefined, b: readonly string[] | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null), idsOf = (...drafts: readonly (RubricsDraftState | null)[]) => new Set(drafts.flatMap((draft) => Object.keys(draft?.items ?? {})));
/** An entry with only what it sets. Null when it sets nothing. */
const entryOf = (enforcement: RubricEnforcement | undefined, paths: readonly string[] | undefined): PolicyRubricItemView | null =>
  enforcement === undefined && !paths?.length ? null : { ...(enforcement !== undefined ? { enforcement } : {}), ...(paths?.length ? { paths: [...paths] } : {}) };
/** Keeps what the owner changed, and takes the rest from the policy that is saved now. */
export function rebaseRubricsDraft(draft: RubricsDraftState, before: RubricsDraftState | null, now: RubricsDraftState): RubricsDraftState {
  if (!before) return draft;
  const items: Record<string, PolicyRubricItemView> = {};
  for (const id of idsOf(draft, before, now)) {
    const mine = draft.items[id], old = before.items[id], next = now.items[id], entry = entryOf((mine?.enforcement === old?.enforcement ? next : mine)?.enforcement, (samePaths(mine?.paths, old?.paths) ? next : mine)?.paths);
    if (entry) items[id] = entry;
  }
  return { maxTokensPerStage: draft.maxTokensPerStage === before.maxTokensPerStage ? now.maxTokensPerStage : draft.maxTokensPerStage, items };
}
/** What to save. Null takes an entry out of the file. */
export function diffRubricsPatch(draft: RubricsDraftState, baseline: RubricsDraftState | null): PolicySavePatch["rubrics"] | undefined {
  const items: Record<string, PolicyRubricItemView | null> = {}, max = draft.maxTokensPerStage, isMaxNew = max !== (baseline ?? DEFAULT_RUBRICS_DRAFT).maxTokensPerStage;
  for (const id of idsOf(draft, baseline)) {
    const mine = draft.items[id], old = baseline?.items[id], entry = entryOf(mine?.enforcement, mine?.paths);
    if ((mine?.enforcement !== old?.enforcement || !samePaths(mine?.paths, old?.paths)) && (entry || old)) items[id] = entry;
  }
  const hasItems = Object.keys(items).length > 0;
  return isMaxNew || hasItems ? { ...(isMaxNew ? { max_tokens_per_stage: max } : {}), ...(hasItems ? { items } : {}) } : undefined;
}

const STAGE_LABELS: Readonly<Record<string, Message>> = { review: m.rubrics_stage_review, plan: m.rubrics_stage_plan, decide: m.rubrics_stage_decide }, STAGES = ["review", "plan", "decide", "arbitrate"];
export const rubricStageLabel = (stage: string, locale: SupportedLocale = DEFAULT_LOCALE): string => (STAGE_LABELS[stage] ?? m.rubrics_stage_arbitrate)({}, { locale });
/** How much of a prompt the rubrics take, for each stage. */
export function computeRubricsBudgetSummary(catalog: readonly RubricCatalogItemView[], draft: RubricsDraftState) {
  const active = catalog.filter((item) => getEffectiveRubricEnforcement(draft, item) !== "off"), tokensOf = new Map<string, number>(), orderOf = (stage: string) => STAGES.indexOf(stage) + 1 || 99, { maxTokensPerStage } = draft;
  for (const { stages, estimatedTokens } of active) for (const stage of stages) tokensOf.set(stage, (tokensOf.get(stage) ?? 0) + estimatedTokens);
  const byStage = [...tokensOf].map(([stage, tokens]) => ({ stage, tokens })).sort((a, b) => orderOf(a.stage) - orderOf(b.stage)), maxStageTokens = Math.max(0, ...tokensOf.values());
  return { activeCount: active.length, maxStageTokens, byStage, maxTokensPerStage, overBudget: maxStageTokens > maxTokensPerStage };
}
/** From this share of the cap on, the panel says that a stage is almost full. */
const NEAR_CAP = 0.9;
export function formatRubricsBudgetHint({ byStage, maxTokensPerStage: cap, maxStageTokens: peak }: ReturnType<typeof computeRubricsBudgetSummary>, locale: SupportedLocale): string | null {
  if (byStage.length === 0 || peak < cap * NEAR_CAP) return null;
  const [message, isMeant] = peak > cap ? [m.rubrics_over_budget, (tokens: number) => tokens > cap] as const : peak === cap ? [m.rubrics_at_budget, (tokens: number) => tokens === cap] as const : [m.rubrics_near_budget, (tokens: number) => tokens >= cap * NEAR_CAP] as const;
  return message({ stage: byStage.filter(({ tokens }) => isMeant(tokens)).map(({ stage }) => rubricStageLabel(stage, locale)).join(locale === "zh-CN" ? "、" : ", ") }, { locale });
}
export const formatRubricsSectionSummary = (active: number, confirmPlans: boolean, locale: SupportedLocale): string =>
  m.rubrics_summary({ active: String(active), confirmation: confirmPlans ? m.rubrics_confirm_on({}, { locale }) : m.rubrics_confirm_off({}, { locale }) }, { locale });

const slugOf = (id: string) => id.replace(/^(?:repo|user)\//, "") || id;
/** A project and its owner can use the same name. Then both need to say where they come from. */
export function findDuplicateCustomRubricSlugs(catalog: readonly Pick<RubricCatalogItemView, "id" | "namespace">[]): ReadonlySet<string> {
  const slugs = catalog.filter(({ namespace }) => namespace !== "owlgate").map(({ id }) => slugOf(id));
  return new Set(slugs.filter((slug, index) => slugs.indexOf(slug) !== index));
}
export const isRubricNameShared = ({ id }: Pick<RubricCatalogItemView, "id">, shared: ReadonlySet<string>): boolean => shared.has(slugOf(id));
const BUILT_IN: Readonly<Record<string, readonly [Message, Message]>> = {
  "owlgate/reviewer-behavior": [m.rubrics_builtin_behavior_title, m.rubrics_builtin_behavior_desc],
  "owlgate/reviewer-lean-diff": [m.rubrics_builtin_lean_diff_title, m.rubrics_builtin_lean_diff_desc],
  "owlgate/reviewer-new-comments": [m.rubrics_builtin_new_comments_title, m.rubrics_builtin_new_comments_desc],
  "owlgate/oracle-plan-sharpen": [m.rubrics_builtin_plan_sharpen_title, m.rubrics_builtin_plan_sharpen_desc],
  "owlgate/oracle-decide-premortem": [m.rubrics_builtin_decide_premortem_title, m.rubrics_builtin_decide_premortem_desc],
  "owlgate/responsibility-ledger": [m.rubrics_builtin_responsibility_ledger_title, m.rubrics_builtin_responsibility_ledger_desc],
};
export function formatRubricDisplay({ id, namespace, description }: NamedRubric, locale: SupportedLocale = DEFAULT_LOCALE, shared?: ReadonlySet<string>): { readonly title: string; readonly description: string } {
  const o = { locale }, [builtInTitle, builtInText] = BUILT_IN[id] ?? [];
  if (builtInTitle && builtInText) return { title: builtInTitle({}, o), description: builtInText({}, o) };
  const name = id.replace(/^(?:owlgate|repo|user)\//, "") || id, source = namespace === "user" ? m.rubrics_source_global({}, o) : m.rubrics_source_repo({}, o);
  return { title: namespace !== "owlgate" && shared?.has(name) ? `${name} · ${source}` : name, description: description.trim() || id };
}
/** The name of a rubric that may be gone from the catalog. */
export function formatRubricTitleById(id: string, catalog: readonly NamedRubric[] = [], locale: SupportedLocale = DEFAULT_LOCALE): string {
  const namespace = id.startsWith("owlgate/") ? "owlgate" : id.startsWith("user/") ? "user" : "repo";
  return formatRubricDisplay(catalog.find((item) => item.id === id) ?? { id, namespace, description: "" }, locale, findDuplicateCustomRubricSlugs(catalog)).title;
}

export type RubricGroup = "reviewer" | "oracle" | "shared";
export function groupRubricsCatalog(catalog: readonly RubricCatalogItemView[]): Readonly<Record<RubricGroup | "unassigned", readonly RubricCatalogItemView[]>> {
  const pick = (isReviewer: boolean, isOracle: boolean) => catalog.filter(({ roles }) => roles.includes("reviewer") === isReviewer && roles.includes("oracle") === isOracle);
  return { reviewer: pick(true, false), oracle: pick(false, true), shared: pick(true, true), unassigned: pick(false, false) };
}
