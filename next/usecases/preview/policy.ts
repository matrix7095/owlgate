import { PicomatchGlobMatcher } from "../../adapters/fs/l2-rules.js";
import { loadBundledL2Rules, loadPolicy, type PolicyFieldIssue, type PolicyLoadResult } from "../../adapters/fs/policy.js";
import { loadRubricCatalog } from "../../adapters/fs/rubrics.js";
import { resolveRepoRoot } from "../../adapters/git/index.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import { formatUnavailableCandidatesNote } from "../../kernel/model-catalog.js";
import { needsPlan } from "../../kernel/plan-evidence.js";
import { decide, pickOracleModel, resolveCrossFamilyConfig, type AvailableModel, type ModelPick, type PolicyDecision, type PolicyEvent } from "../../kernel/policy.js";
import { assessRisk, type RiskAssessment } from "../../kernel/risk.js";
import { countNonGeneratedAddedLines, evaluateRubricPrechecks } from "../../kernel/rubric-precheck.js";
import { resolveEffectiveRubrics, type ResolveRubricsResult, type RubricRole, type RubricStage } from "../../kernel/rubrics.js";
import { resolveAuthor, type Author } from "../author.js";
import { resolvePreviewPolicyDiff } from "../evidence/policy-at-ref.js";
import { discoverAvailableModelsFromCtx, type ModelDiscoveryResult } from "../models.js";
import type { RuntimeContext } from "../runtime.js";
import { readPreviewedChange, type PreviewedChange } from "./change.js";

/** What the policy would do with a change, without starting anything. */
export interface PreviewRequest { readonly event: PolicyEvent; readonly dir: string; readonly stage: RubricStage; readonly paths?: readonly string[] }
export interface PreviewProblem { readonly problem: "POLICY_CONFIG_ERROR" | "L2_RULES_INVALID"; readonly message: string; readonly source?: string; readonly path?: string; readonly issues?: readonly PolicyFieldIssue[] | undefined }
type LoadedPolicy = Extract<PolicyLoadResult, { ok: true }>;
export type PolicyPreview = Awaited<ReturnType<typeof previewChange>>;

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export async function previewPolicy(request: PreviewRequest, ctx: RuntimeContext): Promise<PolicyPreview | PreviewProblem> {
  const repoRoot = resolveRepoRoot(request.dir), loaded = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
  if (!loaded.ok) return { problem: "POLICY_CONFIG_ERROR", message: loaded.error, path: loaded.path, source: loaded.source, issues: loaded.issues };
  const change = readPreviewedChange(repoRoot, request.paths), glob = new PicomatchGlobMatcher();
  let risk: RiskAssessment;
  try { risk = assessChange(repoRoot, loaded.policy, change, glob, ctx); } catch (err) { return { problem: "L2_RULES_INVALID", message: messageOf(err) }; }
  return previewChange(request, ctx, { repoRoot, loaded, change, glob, risk });
}

function assessChange(repoRoot: string, policy: OwlGatePolicy, { files }: PreviewedChange, glob: PicomatchGlobMatcher, { env }: RuntimeContext): RiskAssessment {
  const rules = loadBundledL2Rules(repoRoot), policyDiff = resolvePreviewPolicyDiff(repoRoot, policy, env ? { env } : undefined);
  return assessRisk({ changedPaths: files.map((f) => f.path), ...(policyDiff ? { policyDiff } : {}) }, rules, glob);
}

interface Basis { readonly repoRoot: string; readonly loaded: LoadedPolicy; readonly change: PreviewedChange; readonly glob: PicomatchGlobMatcher; readonly risk: RiskAssessment }

async function previewChange(request: PreviewRequest, ctx: RuntimeContext, basis: Basis) {
  const { loaded, change, glob, risk } = basis, { policy } = loaded, [models, author] = await Promise.all([discoverAvailableModelsFromCtx(ctx), resolveAuthor(ctx)]), { available, unavailableAgents } = models;
  const decision: PolicyDecision = decide(policy, { event: request.event, changedFiles: change.files, risk: risk.tier, riskAssessment: risk, ...author, available, unavailableAgents, reviewState: null }, glob);
  const planPaths = policy.oracle?.require_plan_for, plan = planPaths ? { paths: planPaths, isRequired: needsPlan(change.files.map((f) => f.path), planPaths, glob) } : null;
  const reviewer = decision.action === "review" || decision.action === "arbitrate" ? decision.pick : null, oracle = previewOracle(policy, models, author), rubrics = previewRubrics(request, ctx, basis);
  return {
    event: request.event, loaded, change, risk, author, decision, plan, reviewer, oracle, rubrics, warnings: [...loaded.warnings, ...rubrics.warnings],
    quotas: { reviewer: quotaOf(available, reviewer), oracle: quotaOf(available, "pick" in oracle ? oracle.pick : null) },
  } as const;
}

const quotaOf = (available: readonly AvailableModel[], pick: ModelPick | null) => available.find((m) => m.agent === pick?.agent && m.model === pick.model)?.quota ?? null;

function previewOracle(policy: OwlGatePolicy, { available, unavailableAgents }: ModelDiscoveryResult, { authorFamily }: Author): { readonly pick: ModelPick } | { readonly reason: string } {
  const pick = pickOracleModel(policy, available, { authorFamily, unavailableAgents });
  if (pick) return { pick };
  const mustCross = resolveCrossFamilyConfig(policy).oracle === "require_cross", note = formatUnavailableCandidatesNote(policy.roles.oracle, unavailableAgents, mustCross ? authorFamily : null);
  const reason = mustCross && authorFamily ? `cross_family.oracle=require_cross; no available cross-family Oracle model (author family: ${authorFamily})` : "No available Oracle model in candidate list";
  return { reason: note ? `${reason} (${note})` : reason };
}

function previewRubrics({ stage }: PreviewRequest, { env }: RuntimeContext, { repoRoot, loaded: { policy }, change: { source, files, survivingPaths }, glob }: Basis) {
  const role: RubricRole = stage === "review" ? "reviewer" : "oracle", isReview = stage === "review", catalog = loadRubricCatalog({ repoRoot, repoMode: "worktree", ...(env ? { env } : {}) });
  // Paths that the caller names have no line counts, so nothing can be said about the size of the change.
  const prechecks = evaluateRubricPrechecks({ docs: catalog.docs, stage, ...(isReview ? { companionPaths: survivingPaths } : {}), ...(isReview && source.kind !== "paths" ? { addedLines: countNonGeneratedAddedLines(files) } : {}) }, glob);
  const resolved = resolveEffectiveRubrics({ policy, catalog: catalog.docs, role, stage, ...(isReview ? { changedPaths: files.map((f) => f.path) } : {}), round: 1, precheckSkippedIds: prechecks.skippedIds, precheckSections: prechecks.sections }, glob);
  return { ...resolved, role, stage, warnings: [...catalog.warnings, ...budgetWarnings(resolved, stage)] };
}

function budgetWarnings({ overBudget, active, skipped, totalTokens, requestedTokens, maxTokensPerStage }: ResolveRubricsResult, stage: RubricStage): readonly string[] {
  if (!overBudget) return [];
  const dropped = skipped.filter((r) => r.skipReason === "budget_exceeded").map((r) => r.doc.id);
  return [dropped.length > 0
    ? `Rubrics for stage "${stage}" exceeded token budget (${requestedTokens} / ${maxTokensPerStage} tokens; priority: blocking > repo > user > owlgate): kept ${active.length} (${totalTokens} tokens), skipped advisory rubric(s): ${dropped.join(", ")}.`
    : `Blocking rubrics for stage "${stage}" exceed token budget (${totalTokens} / ${maxTokensPerStage} tokens); blocking rubrics are never dropped.`];
}
