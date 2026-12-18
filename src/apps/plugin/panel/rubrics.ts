import {
  DEFAULT_MAX_TOKENS_PER_STAGE, resolveRubricsConfig, type RubricEnforcement,
} from "../../../kernel/rubrics.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import type { PolicyRubricItemView, PolicyRubricsView, RubricCatalogItemView } from "../v1-panel-service.js";

export type { RubricEnforcement };

export interface RubricsDraftState {
  readonly maxTokensPerStage: number;
  readonly items: Readonly<Record<string, PolicyRubricItemView>>;
}

export const DEFAULT_RUBRICS_MAX_TOKENS = DEFAULT_MAX_TOKENS_PER_STAGE;
export const DEFAULT_RUBRICS_DRAFT: RubricsDraftState = {
  maxTokensPerStage: DEFAULT_RUBRICS_MAX_TOKENS,
  items: {},
};

export const normalizeRubricsDraft = (raw: PolicyRubricsView | undefined): RubricsDraftState =>
  raw && typeof raw === "object" ? resolveRubricsConfig({ rubrics: raw }) : DEFAULT_RUBRICS_DRAFT;

export function getEffectiveRubricEnforcement(draft: RubricsDraftState, item: Pick<RubricCatalogItemView, "id" | "defaultEnforcement">): RubricEnforcement {
  return draft.items[item.id]?.enforcement ?? item.defaultEnforcement;
}

export function getEffectiveRubricPaths(draft: RubricsDraftState, item: Pick<RubricCatalogItemView, "id" | "paths">): readonly string[] {
  const override = draft.items[item.id]?.paths;
  return override && override.length > 0 ? override : item.paths;
}

const samePaths = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function rebaseRubricsDraft(
  curDraft: RubricsDraftState,
  oldBase: RubricsDraftState | null,
  nextBase: RubricsDraftState,
): RubricsDraftState {
  if (!oldBase) return curDraft;
  const maxTokensPerStage = curDraft.maxTokensPerStage === oldBase.maxTokensPerStage ? nextBase.maxTokensPerStage : curDraft.maxTokensPerStage;
  const items: Record<string, PolicyRubricItemView> = {};
  const ids = new Set([...Object.keys(curDraft.items), ...Object.keys(oldBase.items), ...Object.keys(nextBase.items)]);
  for (const id of ids) {
    const cur = curDraft.items[id], oldE = oldBase.items[id], nextE = nextBase.items[id];
    const enforcement = cur?.enforcement === oldE?.enforcement ? nextE?.enforcement : cur?.enforcement;
    const paths = samePaths(cur?.paths, oldE?.paths) ? nextE?.paths : cur?.paths;
    if (enforcement !== undefined || (paths && paths.length > 0)) {
      items[id] = { ...(enforcement !== undefined ? { enforcement } : {}), ...(paths && paths.length > 0 ? { paths } : {}) };
    }
  }
  return { maxTokensPerStage, items };
}

export function diffRubricsPatch(
  draft: RubricsDraftState,
  baseline: RubricsDraftState | null,
): { readonly max_tokens_per_stage?: number; readonly items?: Readonly<Record<string, PolicyRubricItemView | null>> } | undefined {
  const patchItems: Record<string, PolicyRubricItemView | null> = {};
  const ids = new Set([...Object.keys(draft.items), ...(baseline ? Object.keys(baseline.items) : [])]);
  for (const id of ids) {
    const cur = draft.items[id];
    const prev = baseline?.items[id];
    const curEnf = cur?.enforcement;
    const prevEnf = prev?.enforcement;
    const curPaths = cur?.paths;
    const prevPaths = prev?.paths;
    if (curEnf !== prevEnf || !samePaths(curPaths, prevPaths)) {
      if (curEnf === undefined && (!curPaths || curPaths.length === 0)) {
        if (prev) patchItems[id] = null;
      } else {
        patchItems[id] = {
          ...(curEnf !== undefined ? { enforcement: curEnf } : {}),
          ...(curPaths && curPaths.length > 0 ? { paths: [...curPaths] } : {}),
        };
      }
    }
  }
  const changedMax = baseline ? draft.maxTokensPerStage !== baseline.maxTokensPerStage : draft.maxTokensPerStage !== DEFAULT_RUBRICS_MAX_TOKENS;
  const hasItems = Object.keys(patchItems).length > 0;
  if (!changedMax && !hasItems) return undefined;
  return {
    ...(changedMax ? { max_tokens_per_stage: draft.maxTokensPerStage } : {}),
    ...(hasItems ? { items: patchItems } : {}),
  };
}

export function computeRubricsBudgetSummary(
  catalog: readonly RubricCatalogItemView[],
  draft: RubricsDraftState,
): {
  readonly activeCount: number; readonly maxStageTokens: number; readonly maxTokensPerStage: number; readonly overBudget: boolean;
  readonly byStage: readonly { readonly stage: string; readonly tokens: number }[];
} {
  let activeCount = 0;
  const tokensByStage = new Map<string, number>();
  for (const item of catalog) {
    const enf = getEffectiveRubricEnforcement(draft, item);
    if (enf === "off") continue;
    activeCount += 1;
    for (const st of item.stages) {
      tokensByStage.set(st, (tokensByStage.get(st) ?? 0) + item.estimatedTokens);
    }
  }
  const order = ["review", "plan", "decide", "arbitrate"];
  const byStage = [...tokensByStage].map(([stage, tokens]) => ({ stage, tokens }))
    .sort((a, b) => (order.indexOf(a.stage) + 1 || 99) - (order.indexOf(b.stage) + 1 || 99));
  const maxStageTokens = Math.max(0, ...byStage.map((s) => s.tokens));
  return {
    activeCount,
    maxStageTokens,
    byStage,
    maxTokensPerStage: draft.maxTokensPerStage,
    overBudget: maxStageTokens > draft.maxTokensPerStage,
  };
}

export const rubricStageLabel = (st: string, locale: SupportedLocale = DEFAULT_LOCALE): string => {
  const lo = { locale };
  return st === "review" ? m.rubrics_stage_review({}, lo)
    : st === "plan" ? m.rubrics_stage_plan({}, lo)
      : st === "decide" ? m.rubrics_stage_decide({}, lo)
        : m.rubrics_stage_arbitrate({}, lo);
};

/** A stage at or above this share of the cap gets a near-limit note. */
export const RUBRIC_NEAR_BUDGET_RATIO = 0.9;

export function formatRubricsSectionSummary(active: number, confirmPlans: boolean, locale: SupportedLocale): string {
  const o = { locale };
  const confirmation = confirmPlans ? m.rubrics_confirm_on({}, o) : m.rubrics_confirm_off({}, o);
  return m.rubrics_summary({ active: String(active), confirmation }, o);
}

export function formatRubricsBudgetHint(stats: ReturnType<typeof computeRubricsBudgetSummary>, locale: SupportedLocale): string | null {
  const { byStage, maxTokensPerStage: cap, maxStageTokens: peak } = stats;
  if (!byStage.length || peak < cap * RUBRIC_NEAR_BUDGET_RATIO) return null;
  const stages = byStage.filter(({ tokens }) =>
    peak > cap ? tokens > cap : peak === cap ? tokens === cap : tokens >= cap * RUBRIC_NEAR_BUDGET_RATIO);
  const stage = stages.map((s) => rubricStageLabel(s.stage, locale)).join(locale === "zh-CN" ? "、" : ", ");
  const message = peak > cap ? m.rubrics_over_budget : peak === cap ? m.rubrics_at_budget : m.rubrics_near_budget;
  return message({ stage }, { locale });
}

export interface RubricDisplayCopy {
  readonly title: string;
  readonly description: string;
}

export function findDuplicateCustomRubricSlugs(
  catalog: readonly Pick<RubricCatalogItemView, "id" | "namespace">[],
): ReadonlySet<string> {
  const counts = new Map<string, number>();
  for (const item of catalog) {
    if (item.namespace === "owlgate") continue;
    const slug = item.id.replace(/^(?:repo|user)\//, "") || item.id;
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  const dupes = new Set<string>();
  for (const [slug, count] of counts) {
    if (count > 1) dupes.add(slug);
  }
  return dupes;
}

const BUILTIN_RUBRIC_COPY: Readonly<Record<string, readonly [(p: Record<string, never>, o: { locale: SupportedLocale }) => string, (p: Record<string, never>, o: { locale: SupportedLocale }) => string]>> = {
  "owlgate/reviewer-behavior": [m.rubrics_builtin_behavior_title, m.rubrics_builtin_behavior_desc],
  "owlgate/reviewer-lean-diff": [m.rubrics_builtin_lean_diff_title, m.rubrics_builtin_lean_diff_desc],
  "owlgate/reviewer-new-comments": [m.rubrics_builtin_new_comments_title, m.rubrics_builtin_new_comments_desc],
  "owlgate/oracle-plan-sharpen": [m.rubrics_builtin_plan_sharpen_title, m.rubrics_builtin_plan_sharpen_desc],
  "owlgate/oracle-decide-premortem": [m.rubrics_builtin_decide_premortem_title, m.rubrics_builtin_decide_premortem_desc],
  "owlgate/responsibility-ledger": [m.rubrics_builtin_responsibility_ledger_title, m.rubrics_builtin_responsibility_ledger_desc],
};

export function formatRubricDisplay(
  item: Pick<RubricCatalogItemView, "id" | "namespace" | "description">,
  locale: SupportedLocale = DEFAULT_LOCALE,
  duplicateCustomSlugs?: ReadonlySet<string>,
): RubricDisplayCopy {
  const o = { locale };
  const builtin = BUILTIN_RUBRIC_COPY[item.id];
  if (builtin) return { title: builtin[0]({}, o), description: builtin[1]({}, o) };
  const stripped = item.id.replace(/^(?:owlgate|repo|user)\//, "") || item.id;
  const needsSuffix = item.namespace !== "owlgate" && Boolean(duplicateCustomSlugs?.has(stripped));
  const suffix = item.namespace === "user" ? m.rubrics_source_global({}, o) : m.rubrics_source_repo({}, o);
  return {
    title: needsSuffix ? `${stripped} · ${suffix}` : stripped,
    description: item.description.trim() || item.id,
  };
}

export function formatRubricTitleById(
  rubricId: string,
  catalog: readonly Pick<RubricCatalogItemView, "id" | "namespace" | "description">[] | undefined,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const list = catalog ?? [];
  const dupes = findDuplicateCustomRubricSlugs(list);
  const matched = list.find((it) => it.id === rubricId);
  if (matched) return formatRubricDisplay(matched, locale, dupes).title;
  const ns = rubricId.startsWith("owlgate/") ? "owlgate" : rubricId.startsWith("user/") ? "user" : "repo";
  return formatRubricDisplay({ id: rubricId, namespace: ns, description: "" }, locale, dupes).title;
}

export type RubricGroup = "reviewer" | "oracle" | "shared";

export function groupRubricsCatalog(catalog: readonly RubricCatalogItemView[]) {
  const groups: Record<RubricGroup | "unassigned", RubricCatalogItemView[]> = { reviewer: [], oracle: [], shared: [], unassigned: [] };
  for (const item of catalog) {
    const reviewer = item.roles.includes("reviewer");
    const oracle = item.roles.includes("oracle");
    if (reviewer && oracle) groups.shared.push(item);
    else if (reviewer) groups.reviewer.push(item);
    else if (oracle) groups.oracle.push(item);
    else groups.unassigned.push(item);
  }
  return groups;
}
