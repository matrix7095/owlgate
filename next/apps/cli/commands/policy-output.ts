import type { CliOutput } from "../../../contracts/index.js";
import { formatPickNotes } from "../../../kernel/model-catalog.js";
import { totalLinesChanged, type PolicyDecision, type PolicyEvent } from "../../../kernel/policy.js";
import { collectUniqueMatchedPaths } from "../../../kernel/risk.js";
import { extractRoundRiskDetails, type StoredRiskDetails } from "../../../kernel/round-outcome.js";
import { PLAN_RECOVERY } from "../../../usecases/evidence/plan-gate.js";
import type { PolicyPreview, PreviewProblem } from "../../../usecases/preview/policy.js";
import { errorOutput, stringFlag, type ParsedArgs } from "../args.js";
import { formatQuotaWindows } from "../text-format.js";

/** How `policy test` and `why` show a decision. */
type Data = Readonly<Record<string, unknown>>;
interface Shown { readonly exitCode: number; readonly output: CliOutput }
const EVENTS: readonly PolicyEvent[] = ["push", "pr_create", "pr_merge", "manual"];

export function readEvent({ flags }: ParsedArgs, command: string): PolicyEvent | Shown {
  const raw = stringFlag(flags, "event") ?? "manual";
  return EVENTS.find((e) => e === raw) ?? errorOutput(command, "INVALID_EVENT", `Invalid --event "${raw}". Expected one of: ${EVENTS.join(", ")}.`, 2, `owlgate ${command} --help`);
}

export function showPreviewProblem(command: string, { problem, message, path, source, issues }: PreviewProblem): Shown {
  return problem === "POLICY_CONFIG_ERROR" ? errorOutput(command, problem, message, 2, "owlgate config show", { path, source, issues }) : errorOutput(command, problem, message, 2, "owlgate doctor");
}

function decisionFields(d: PolicyDecision): Data {
  if (d.action === "no_model") return { action: d.action, role: d.role, ruleIndex: d.ruleIndex ?? null, reason: d.reason };
  if (d.action !== "review" && d.action !== "arbitrate") return { action: d.action, ruleIndex: d.ruleIndex, reason: d.reason };
  const { agent, model, effort, family, crossFamily, catalogNote, quotaNote, quotaFallback } = d.pick;
  return {
    action: d.action, role: d.role, ruleIndex: d.action === "review" ? d.ruleIndex : null, reason: d.reason, agent, model, effort, family, crossFamily,
    ...(catalogNote ? { catalogNote } : {}), ...(quotaNote ? { quotaNote } : {}), ...(quotaFallback ? { quotaFallback: true } : {}), ...(d.action === "review" ? { reuseSession: d.reuseSession } : {}),
  };
}

function oracleFields({ oracle }: PolicyPreview): Data {
  if (!("pick" in oracle)) return { action: "no_model", role: "oracle", reason: oracle.reason };
  const { agent, model, effort, family, crossFamily, catalogNote, quotaNote, quotaFallback } = oracle.pick;
  return { agent, model, effort, family, crossFamily, ...(catalogNote ? { catalogNote } : {}), ...(quotaFallback ? { quotaFallback: true } : {}), ...(quotaNote ? { quotaNote } : {}) };
}

function rubricFields({ rubrics: r, loaded: { fieldSources } }: PolicyPreview): Data {
  const { stage, role, totalTokens, requestedTokens, maxTokensPerStage, overBudget } = r, byPath = stage === "review";
  return {
    stage, role, pathFilterApplied: byPath, pathFilterNote: byPath ? "Matched against changed file paths" : "Ignored on non-diff stage (all enabled rubrics for role/stage apply)",
    totalTokens, requestedTokens, maxTokensPerStage, overBudget,
    active: r.active.map(({ doc, enforcement, paths, matchedPaths }) => ({
      id: doc.id, namespace: doc.namespace, enforcement, estimatedTokens: doc.estimatedTokens, source: fieldSources[`rubrics.items.${doc.id}`] ?? "default", paths, matchedPaths, hasPrecheck: Boolean(doc.precheck),
    })),
    skipped: r.skipped.filter(({ skipReason }) => skipReason !== "role_stage_mismatch").map(({ doc, enforcement, skipReason }) => ({ id: doc.id, namespace: doc.namespace, enforcement, skipReason })),
  };
}

export function previewData(preview: PolicyPreview): Data {
  const { event, loaded, risk, change: { files }, author: { authorAgent, authorFamily }, plan, decision } = preview;
  return {
    policySource: loaded.source, policyPath: loaded.path, policyLayers: loaded.layers, fieldSources: loaded.fieldSources, event, risk: risk.tier, reviewBlocking: risk.reviewBlocking,
    riskRuleIds: risk.matchedRuleIds, riskReasons: risk.reasons, riskMatches: risk.matches, riskWarnings: risk.warningMatches, matchedFiles: collectUniqueMatchedPaths(risk.matches),
    ...(plan ? { planRequired: plan.isRequired, requirePlanFor: plan.paths } : {}), changedFilesCount: files.length, totalLinesChanged: totalLinesChanged(files), changedFiles: files.map((f) => f.path),
    authorAgent, authorFamily, ...decisionFields(decision), oracle: oracleFields(preview), rubrics: rubricFields(preview),
  };
}

export function summarizeDecision(data: Data): string {
  const text = (key: string): string | null => { const value = data[key]; return typeof value === "string" ? value : null; };
  const action = text("action") ?? "unknown", { ruleIndex: index, crossFamily } = data, rule = typeof index !== "number" ? "none" : index >= 0 ? `#${index}` : action === "human" ? "kernel L2 guard" : "default rule";
  const agent = text("agent"), model = text("model"), effort = text("effort"), family = text("family"), reason = text("reason"), kinship = crossFamily === true ? "cross-family" : crossFamily === false ? "same-family" : "family-unknown";
  return [
    `Decision: ${action} (rule ${rule})`, ...(agent && model ? [`Model: ${agent}/${model}${effort ? ` (${effort})` : ""}${family ? ` [${family}, ${kinship}]` : ""}`] : []), ...(reason ? [`Reason: ${reason}`] : []),
  ].join(" | ");
}

export function describeRisk(details: StoredRiskDetails | null | undefined): readonly string[] {
  if (!details?.matches.length) return [];
  return [
    details.reviewBlocking ? "L2 rule matches (hard block):" : "High-risk review warnings (L2):",
    ...details.matches.flatMap((m) => [`  - ${m.id} [${m.reviewMode}]: ${m.reason}`, ...(m.matchedPaths.length > 0 ? [`    files: ${m.matchedPaths.join(", ")}`] : [])]),
  ];
}
export const describeRiskIn = (data: Data): readonly string[] => describeRisk(extractRoundRiskDetails(data));

/** The text of `policy test --explain`. */
export function explainPreview(preview: PolicyPreview, data: Data): readonly string[] {
  const { change: { source, files }, risk, plan, reviewer, oracle, quotas, rubrics, warnings } = preview, isUnknown = source.kind === "unknown" || (source.kind === "branch" && source.isGuess), notes = "pick" in oracle && formatPickNotes(oracle.pick);
  const from = source.kind === "paths" ? "explicit paths" : source.kind === "working" ? "working tree" : source.kind === "branch" && !source.isGuess ? `committed changes since ${source.baseSha.slice(0, 7)}` : "unknown comparison base";
  const fileCount = isUnknown ? "files unknown" : `${files.length} file${files.length === 1 ? "" : "s"}`, lineCount = source.kind === "paths" || isUnknown ? "lines unknown" : `${totalLinesChanged(files)} lines changed`;
  const severity = risk.matches.length > 0 ? ` (${risk.reviewBlocking ? "hard block" : "review warning"})` : "", ids = risk.matchedRuleIds.join(", ");
  return [
    `Preview · ${from} · ${fileCount} · ${lineCount}`, `Risk ${risk.tier}${severity}${severity || ids ? ` · ${ids}` : ""}`,
    ...(plan ? [`Plan paths: ${plan.paths.join(", ")}. ${plan.isRequired ? PLAN_RECOVERY : "No preview path matched."}`] : []),
    ...risk.matches.map((m) => `  - ${m.id} [${m.reviewMode}]: ${m.reason}${m.matchedPaths.length > 0 ? ` (${m.matchedPaths.join(", ")})` : ""}`),
    `Reviewer policy · ${summarizeDecision(data)}`, ...(reviewer ? [`Quota: ${formatQuotaWindows(quotas.reviewer)}`] : []),
    "pick" in oracle ? `Oracle candidate: ${oracle.pick.agent}/${oracle.pick.model} (${oracle.pick.effort}) · ${formatQuotaWindows(quotas.oracle)}${notes ? ` · ${notes}` : ""}` : `Oracle: ${oracle.reason}`,
    `Rubrics (${rubrics.role}/${rubrics.stage}): ${rubrics.active.length} active · estimated ${rubrics.totalTokens}/${rubrics.maxTokensPerStage} tokens`,
    ...(isUnknown ? ["Warning: No reliable comparison base. Check the default branch before relying on this preview."] : []), ...warnings.map((w) => `Warning: ${w}`),
    "Review scope is determined at dispatch. No review was started.",
  ];
}
