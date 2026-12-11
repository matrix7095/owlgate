import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";
import type { PolicyRubricItemView, PolicyRubricsView, RubricCatalogItemView } from "../v1-panel-service.js";

export type RubricEnforcement = "off" | "advisory" | "blocking";

export interface RubricsDraftState {
  readonly maxTokensPerStage: number;
  readonly items: Readonly<Record<string, PolicyRubricItemView>>;
}

export const DEFAULT_RUBRICS_MAX_TOKENS = 800;
export const DEFAULT_RUBRICS_DRAFT: RubricsDraftState = {
  maxTokensPerStage: DEFAULT_RUBRICS_MAX_TOKENS,
  items: {},
};

export function normalizeRubricsDraft(raw: PolicyRubricsView | undefined): RubricsDraftState {
  if (!raw || typeof raw !== "object") return DEFAULT_RUBRICS_DRAFT;
  const maxTokensPerStage = typeof raw.max_tokens_per_stage === "number" && Number.isInteger(raw.max_tokens_per_stage) && raw.max_tokens_per_stage >= 100
    ? raw.max_tokens_per_stage
    : DEFAULT_RUBRICS_MAX_TOKENS;
  const items: Record<string, PolicyRubricItemView> = {};
  if (raw.items && typeof raw.items === "object") {
    for (const [id, entry] of Object.entries(raw.items)) {
      if (!entry || typeof entry !== "object") continue;
      items[id] = {
        ...(entry.enforcement === "off" || entry.enforcement === "advisory" || entry.enforcement === "blocking" ? { enforcement: entry.enforcement } : {}),
        ...(Array.isArray(entry.paths) && entry.paths.length > 0 ? { paths: [...entry.paths] } : {}),
      };
    }
  }
  return { maxTokensPerStage, items };
}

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
): { readonly activeCount: number; readonly maxStageTokens: number; readonly maxTokensPerStage: number; readonly overBudget: boolean } {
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
  let maxStageTokens = 0;
  for (const t of tokensByStage.values()) if (t > maxStageTokens) maxStageTokens = t;
  return {
    activeCount,
    maxStageTokens,
    maxTokensPerStage: draft.maxTokensPerStage,
    overBudget: maxStageTokens > draft.maxTokensPerStage,
  };
}

export function formatRubricsSectionSummary(
  catalog: readonly RubricCatalogItemView[],
  draft: RubricsDraftState,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const o = { locale };
  const stats = computeRubricsBudgetSummary(catalog, draft);
  if (stats.activeCount === 0) {
    return m.rubrics_summary_empty({ max: String(stats.maxTokensPerStage) }, o);
  }
  return m.rubrics_summary({
    active: String(stats.activeCount),
    tokens: String(stats.maxStageTokens),
    max: String(stats.maxTokensPerStage),
  }, o);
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

export function formatRubricDisplay(
  item: Pick<RubricCatalogItemView, "id" | "namespace" | "description">,
  locale: SupportedLocale = DEFAULT_LOCALE,
  duplicateCustomSlugs?: ReadonlySet<string>,
): RubricDisplayCopy {
  const o = { locale };
  switch (item.id) {
    case "owlgate/reviewer-lean-diff":
      return { title: m.rubrics_builtin_lean_diff_title({}, o), description: m.rubrics_builtin_lean_diff_desc({}, o) };
    case "owlgate/reviewer-new-comments":
      return { title: m.rubrics_builtin_new_comments_title({}, o), description: m.rubrics_builtin_new_comments_desc({}, o) };
    case "owlgate/oracle-plan-sharpen":
      return { title: m.rubrics_builtin_plan_sharpen_title({}, o), description: m.rubrics_builtin_plan_sharpen_desc({}, o) };
    case "owlgate/oracle-decide-premortem":
      return { title: m.rubrics_builtin_decide_premortem_title({}, o), description: m.rubrics_builtin_decide_premortem_desc({}, o) };
    default: {
      const stripped = item.id.replace(/^(?:owlgate|repo|user)\//, "") || item.id;
      const needsSourceSuffix = item.namespace !== "owlgate" && Boolean(duplicateCustomSlugs?.has(stripped));
      const sourceSuffix = item.namespace === "user"
        ? m.rubrics_source_global({}, o)
        : m.rubrics_source_repo({}, o);
      const title = needsSourceSuffix ? `${stripped} · ${sourceSuffix}` : stripped;
      const description = item.description.trim() || item.id;
      return { title, description };
    }
  }
}

export interface GroupedRubricsCatalog {
  readonly reviewerBuiltin: readonly RubricCatalogItemView[];
  readonly oracleBuiltin: readonly RubricCatalogItemView[];
  readonly custom: readonly RubricCatalogItemView[];
}

export function groupRubricsCatalog(catalog: readonly RubricCatalogItemView[]): GroupedRubricsCatalog {
  const reviewerBuiltin: RubricCatalogItemView[] = [];
  const oracleBuiltin: RubricCatalogItemView[] = [];
  const custom: RubricCatalogItemView[] = [];
  for (const item of catalog) {
    if (item.namespace !== "owlgate") {
      custom.push(item);
    } else if (item.roles.includes("reviewer") && !item.roles.includes("oracle")) {
      reviewerBuiltin.push(item);
    } else {
      oracleBuiltin.push(item);
    }
  }
  return { reviewerBuiltin, oracleBuiltin, custom };
}
