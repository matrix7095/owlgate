import type { OwlGatePolicy } from "../contracts/index.js";
import type { GlobMatcher } from "./risk.js";
import type { RubricDocument, RubricEnforcement, RubricNamespace, RubricRole, RubricStage } from "./rubric-document.js";
import { normalizeRepoPath } from "./utils.js";

export * from "./rubric-caps.js";
export * from "./rubric-document.js";

export interface ResolvedRubricPolicyEntry {
  readonly enforcement?: RubricEnforcement;
  readonly paths?: readonly string[];
}

export interface ResolvedRubricsConfig {
  readonly maxTokensPerStage: number;
  readonly items: Readonly<Record<string, ResolvedRubricPolicyEntry>>;
}

export type RubricSkipReason =
  | "disabled"
  | "role_stage_mismatch"
  | "round_2_advisory"
  | "path_mismatch"
  | "precheck_no_hits"
  | "budget_exceeded";

export interface ResolvedRubricItem {
  readonly doc: RubricDocument;
  readonly enforcement: RubricEnforcement;
  readonly paths: readonly string[];
  readonly pathFilterApplied: boolean;
  readonly matchedPaths: readonly string[];
  readonly included: boolean;
  readonly skipReason: RubricSkipReason | null;
}

export interface ResolveRubricsInput {
  readonly policy: Pick<OwlGatePolicy, "rubrics"> | null | undefined;
  readonly catalog: readonly RubricDocument[];
  readonly role: RubricRole;
  readonly stage: RubricStage;
  readonly changedPaths?: readonly string[];
  readonly round?: number;
  readonly precheckSkippedIds?: ReadonlySet<string>;
  readonly precheckSections?: ReadonlyMap<string, string>;
}

export interface ResolveRubricsResult {
  readonly active: readonly ResolvedRubricItem[];
  readonly skipped: readonly ResolvedRubricItem[];
  readonly totalTokens: number;
  readonly requestedTokens: number;
  readonly maxTokensPerStage: number;
  readonly overBudget: boolean;
  readonly renderedSection: string | null;
  readonly fingerprintSource: string;
}

export const DEFAULT_MAX_TOKENS_PER_STAGE = 800;
const NAMESPACE_ORDER: Readonly<Record<RubricNamespace, number>> = { owlgate: 0, user: 1, repo: 2 };
const ADVISORY_BUDGET_PRIORITY: Readonly<Record<RubricNamespace, number>> = { repo: 0, user: 1, owlgate: 2 };

const byRank = (rank: Readonly<Record<RubricNamespace, number>>) => (a: RubricDocument, b: RubricDocument): number =>
  rank[a.namespace] - rank[b.namespace] || a.id.localeCompare(b.id);
const tokensOf = (items: readonly ResolvedRubricItem[]): number => items.reduce((sum, { doc }) => sum + doc.estimatedTokens, 0);

export function resolveRubricsConfig(
  policy: {
    readonly rubrics?: {
      readonly max_tokens_per_stage?: number;
      readonly items?: Readonly<Record<string, { readonly enforcement?: RubricEnforcement; readonly paths?: readonly string[] } | undefined>>;
    };
  } | null | undefined,
): ResolvedRubricsConfig {
  const raw = policy?.rubrics;
  const maxTokensPerStage = typeof raw?.max_tokens_per_stage === "number" && Number.isInteger(raw.max_tokens_per_stage) && raw.max_tokens_per_stage >= 100
    ? raw.max_tokens_per_stage
    : DEFAULT_MAX_TOKENS_PER_STAGE;
  const items: Record<string, ResolvedRubricPolicyEntry> = {};
  if (raw?.items) {
    for (const [id, entry] of Object.entries(raw.items)) {
      if (!entry) continue;
      items[id] = {
        ...(entry.enforcement !== undefined ? { enforcement: entry.enforcement } : {}),
        ...(entry.paths !== undefined ? { paths: [...entry.paths] } : {}),
      };
    }
  }
  return { maxTokensPerStage, items };
}

export function resolveEffectiveRubricEnforcement(
  policy: Pick<OwlGatePolicy, "rubrics"> | null | undefined,
  doc: Pick<RubricDocument, "id" | "defaultEnforcement">,
): RubricEnforcement {
  return policy?.rubrics?.items?.[doc.id]?.enforcement ?? doc.defaultEnforcement;
}

export function resolveEffectiveRubricPaths(
  policy: Pick<OwlGatePolicy, "rubrics"> | null | undefined,
  doc: Pick<RubricDocument, "id" | "paths">,
): readonly string[] {
  const override = policy?.rubrics?.items?.[doc.id]?.paths;
  return override && override.length > 0 ? override : doc.paths;
}

/** Says if one rubric applies to this round, before the token budget. */
function resolveRubric(doc: RubricDocument, input: ResolveRubricsInput, changed: readonly string[] | undefined, glob: GlobMatcher): ResolvedRubricItem {
  const enforcement = resolveEffectiveRubricEnforcement(input.policy, doc), paths = resolveEffectiveRubricPaths(input.policy, doc), pathFilterApplied = input.stage === "review";
  const item = (skipReason: RubricSkipReason | null, matchedPaths: readonly string[] = []): ResolvedRubricItem =>
    ({ doc, enforcement, paths, pathFilterApplied, matchedPaths, included: skipReason === null, skipReason });
  if (!doc.roles.includes(input.role) || !doc.stages.includes(input.stage)) return item("role_stage_mismatch");
  if (enforcement === "off") return item("disabled");
  if ((input.round ?? 1) >= 2 && enforcement === "advisory") return item("round_2_advisory");
  const filter = pathFilterApplied ? changed : undefined, matched = filter?.filter((p) => paths.some((pattern) => glob.match(pattern, p))) ?? [];
  if (filter && matched.length === 0) return item("path_mismatch");
  return item(input.precheckSkippedIds?.has(doc.id) ? "precheck_no_hits" : null, matched);
}

/** Every blocking rubric is kept. Advisory ones follow while they fit, those of the repository first. */
function fitBudget(eligible: readonly ResolvedRubricItem[], budget: number): { readonly kept: readonly ResolvedRubricItem[]; readonly dropped: readonly ResolvedRubricItem[] } {
  const kept = eligible.filter((i) => i.enforcement === "blocking"), dropped: ResolvedRubricItem[] = [], rank = byRank(ADVISORY_BUDGET_PRIORITY);
  for (const item of eligible.filter((i) => i.enforcement === "advisory").sort((a, b) => rank(a.doc, b.doc))) {
    if (tokensOf(kept) + item.doc.estimatedTokens <= budget) kept.push(item);
    else dropped.push({ ...item, included: false, skipReason: "budget_exceeded" });
  }
  return { kept, dropped };
}

function renderRubrics(active: readonly ResolvedRubricItem[], sections: ResolveRubricsInput["precheckSections"]): string {
  const lines: string[] = [
    "## Active Rubrics (Secondary to Core Rules Above)",
    "Apply the rubrics below ONLY within the core workspace rules, Blocker Admission Gate, and non-blocker blacklist above.",
    "- Set `rubric_id` on a finding ONLY when that finding is raised specifically by one of these rubrics; leave `rubric_id: null` for core correctness, security, data-loss, or spec blockers.",
    "- Findings from `advisory` rubrics MUST use severity `major` or `minor` (never `blocker`); OwlGate deterministically downgrades any `blocker` tagged with an `advisory` rubric to `major`.",
  ];
  for (const { doc, enforcement } of active) {
    const hits = sections?.get(doc.id)?.trim(), replacesBody = doc.precheck?.kind === "review_behavior" && hits;
    lines.push("", `### Rubric \`${doc.id}\` (enforcement: \`${enforcement}\`)`, replacesBody || doc.body);
    if (hits && !replacesBody) lines.push("", hits);
  }
  return lines.join("\n");
}

export function resolveEffectiveRubrics(input: ResolveRubricsInput, glob: GlobMatcher): ResolveRubricsResult {
  const { maxTokensPerStage } = resolveRubricsConfig(input.policy), order = byRank(NAMESPACE_ORDER), changed = input.changedPaths?.map(normalizeRepoPath).filter(Boolean);
  const items = [...input.catalog].sort(order).map((doc) => resolveRubric(doc, input, changed, glob)), eligible = items.filter((i) => i.included);
  const { kept, dropped } = fitBudget(eligible, maxTokensPerStage), active = [...kept].sort((a, b) => order(a.doc, b.doc)), requestedTokens = tokensOf(eligible);
  return {
    active, skipped: [...items.filter((i) => !i.included), ...dropped], totalTokens: tokensOf(active), requestedTokens, maxTokensPerStage, overBudget: requestedTokens > maxTokensPerStage,
    renderedSection: active.length > 0 ? renderRubrics(active, input.precheckSections) : null,
    fingerprintSource: active.map(({ doc, enforcement }) => `${doc.id}@v${doc.version}:${enforcement}\n${doc.body}`).join("\n---\n"),
  };
}
