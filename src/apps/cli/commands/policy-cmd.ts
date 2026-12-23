import { buildWorkerReadArgs } from "../../../adapters/orca-cli/index.js";
import { inspectPlanGate, PLAN_RECOVERY, PLAN_UNAVAILABLE, ownerRequired } from "../../shared/plan-evidence.js";
import { needsPlan } from "../../../kernel/plan-evidence.js";
import { normalizeRepoPath } from "../../../kernel/utils.js";
import { existsSync } from "node:fs";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import type { CliOutput } from "../../../contracts/index.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import { loadBundledL2Rules, loadPolicy } from "../../../adapters/fs/policy.js";
import { loadRubricCatalog } from "../../../adapters/fs/rubrics.js";
import { getMergeBase, resolveHeadSha, resolveDefaultBranchAndTarget, resolveRepoRoot, runGitRaw } from "../../../adapters/git/index.js";
import { formatPickNotes, formatUnavailableCandidatesNote } from "../../../kernel/model-catalog.js";
import {
  decide, pickOracleModel, resolveCrossFamilyConfig, totalLinesChanged,
  type ChangedFileStat, type PolicyDecision, type PolicyEvent,
} from "../../../kernel/policy.js";
import { decodeRoundOutcome, extractRoundRiskDetails } from "../../../kernel/round-outcome.js";
import { confirmNextHint, oracleVerdictLabel } from "../../../kernel/plan-confirmation.js";
import { assessRisk, collectUniqueMatchedPaths, type RiskRuleMatch } from "../../../kernel/risk.js";
import { countNonGeneratedAddedLines, evaluateRubricPrechecks } from "../../../kernel/rubric-precheck.js";
import { resolveEffectiveRubrics, type RubricRole, type RubricStage } from "../../../kernel/rubrics.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { formatQuotaWindows, isPlainRecord, sanitizeTerminalLine } from "../text-format.js";
import {
  collectDirtyFileStats, collectDirtySurvivingPaths, collectRangeSurvivingPaths, discoverAvailableModelsFromCtx, parseNumstatZ, resolveAuthor, resolvePreviewPolicyDiff, resolveRepoContext,
} from "./review-helpers.js";

const isPolicyEvent = (raw: string): raw is PolicyEvent =>
  raw === "push" || raw === "pr_create" || raw === "pr_merge" || raw === "manual";
const isRubricStage = (raw: string): raw is RubricStage =>
  raw === "review" || raw === "plan" || raw === "decide";

type PreviewRange = { kind: "working" } | { kind: "committed"; baseSha: string; fallback: boolean } | { kind: "unknown" };

function previewRange(repoRoot: string): PreviewRange {
  if (runGitRaw(repoRoot, ["status", "--porcelain"]).trim()) return { kind: "working" };
  try {
    const target = resolveDefaultBranchAndTarget(repoRoot);
    return { kind: "committed", baseSha: getMergeBase(repoRoot, target.targetRef, "HEAD"), fallback: !!target.fallback };
  } catch { return { kind: "unknown" }; }
}

export const collectChangedFileStats = (repoRoot: string, range = previewRange(repoRoot)): readonly ChangedFileStat[] => {
  if (range.kind === "working") return collectDirtyFileStats(repoRoot);
  if (range.kind === "unknown") return [];
  try { return parseNumstatZ(runGitRaw(repoRoot, ["diff", "-z", "--numstat", range.baseSha, "HEAD"])); }
  catch { return []; }
};

const collectPreviewSurvivingPaths = (repoRoot: string, range: PreviewRange): readonly string[] => {
  if (range.kind === "working") return collectDirtySurvivingPaths(repoRoot);
  if (range.kind === "unknown") return [];
  try { return collectRangeSurvivingPaths(repoRoot, range.baseSha, "HEAD"); }
  catch { return []; }
};

function decisionFields(d: PolicyDecision): Record<string, unknown> {
  if (d.action === "review" || d.action === "arbitrate") {
    return {
      action: d.action, role: d.role, ruleIndex: d.action === "review" ? d.ruleIndex : null, reason: d.reason,
      agent: d.pick.agent, model: d.pick.model, effort: d.pick.effort, family: d.pick.family, crossFamily: d.pick.crossFamily,
      ...(d.pick.catalogNote ? { catalogNote: d.pick.catalogNote } : {}),
      ...(d.pick.quotaNote ? { quotaNote: d.pick.quotaNote } : {}),
      ...(d.pick.quotaFallback ? { quotaFallback: true } : {}),
      ...(d.action === "review" ? { reuseSession: d.reuseSession } : {}),
    };
  }
  return d.action === "no_model"
    ? { action: d.action, role: d.role, ruleIndex: d.ruleIndex ?? null, reason: d.reason }
    : { action: d.action, ruleIndex: d.ruleIndex, reason: d.reason };
}

function formatWhyRiskLines(
  heading: string,
  matches: readonly RiskRuleMatch[],
): readonly string[] {
  if (matches.length === 0) return [];
  const lines: string[] = [heading];
  for (const m of matches) {
    lines.push(`  - ${m.id} [${m.reviewMode}]: ${m.reason}`);
    if (m.matchedPaths.length > 0) lines.push(`    files: ${m.matchedPaths.join(", ")}`);
  }
  return lines;
}

function buildHumanSummary(data: Record<string, unknown>): string {
  const str = (k: string): string | null => {
    const val = data[k];
    return typeof val === "string" ? val : null;
  };
  const action = str("action") ?? "unknown", idx = data["ruleIndex"];
  const ruleIndex = typeof idx === "number" ? (idx >= 0 ? `#${idx}` : action === "human" ? "kernel L2 guard" : "default rule") : "none";
  const parts = [`Decision: ${action} (rule ${ruleIndex})`];
  const agent = str("agent"), model = str("model"), effort = str("effort"), family = str("family"), reason = str("reason");
  if (agent && model) {
    const cf = data["crossFamily"];
    parts.push(`Model: ${agent}/${model}${effort ? ` (${effort})` : ""}${family ? ` [${family}, ${cf === true ? "cross-family" : cf === false ? "same-family" : "family-unknown"}]` : ""}`);
  }
  if (reason) parts.push(`Reason: ${reason}`);
  return parts.join(" | ");
}

async function evaluatePolicyForRepo(
  event: PolicyEvent, ctx: CliRuntimeContext, cmd: string, repoRootOverride?: string,
  opts?: { readonly stage?: RubricStage; readonly explicitPaths?: readonly string[]; readonly explain?: boolean; readonly renderText?: boolean },
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const repoRoot = resolveRepoRoot(repoRootOverride ?? ctx.cwd), envOpt = ctx.env ? { env: ctx.env } : undefined;
  const loaded = loadPolicy(repoRoot, envOpt);
  if (!loaded.ok) return errorOutput(cmd, "POLICY_CONFIG_ERROR", loaded.error, 2, "owlgate config show", { path: loaded.path, source: loaded.source, issues: loaded.issues });
  const range = opts?.explicitPaths ? null : previewRange(repoRoot);
  const changedFiles = opts?.explicitPaths
    ? opts.explicitPaths.map((p) => ({ path: p, added: 1, deleted: 0 }))
    : collectChangedFileStats(repoRoot, range!);
  const survivingPaths = opts?.explicitPaths ?? collectPreviewSurvivingPaths(repoRoot, range!);
  const glob = new PicomatchGlobMatcher();
  const policyDiff = resolvePreviewPolicyDiff(repoRoot, loaded.policy, envOpt);
  let l2Rules: ReturnType<typeof loadBundledL2Rules>;
  try {
    l2Rules = loadBundledL2Rules(repoRoot);
  } catch (err) {
    return errorOutput(cmd, "L2_RULES_INVALID", err instanceof Error ? err.message : String(err), 2, "owlgate doctor");
  }
  const changedPaths = changedFiles.map((f) => f.path);
  const planRules = loaded.policy.oracle?.require_plan_for;
  const planRequired = needsPlan(changedPaths, planRules ?? [], glob);
  const risk = assessRisk({ changedPaths, ...(policyDiff ? { policyDiff } : {}) }, l2Rules, glob);
  const discovery = await discoverAvailableModelsFromCtx(ctx), { authorAgent, authorFamily } = await resolveAuthor(ctx);
  const { available, unavailableAgents } = discovery;
  const decision = decide(loaded.policy, { event, changedFiles, risk: risk.tier, riskAssessment: risk, authorAgent, authorFamily, available, unavailableAgents, reviewState: null }, glob);
  const oPick = pickOracleModel(loaded.policy, available, { authorFamily, unavailableAgents });
  const oracleUnavailNote = !oPick
    ? formatUnavailableCandidatesNote(
      loaded.policy.roles.oracle, unavailableAgents,
      resolveCrossFamilyConfig(loaded.policy).oracle === "require_cross" ? authorFamily : null,
    )
    : undefined;
  const oracle = oPick
    ? {
        agent: oPick.agent, model: oPick.model, effort: oPick.effort, family: oPick.family, crossFamily: oPick.crossFamily,
        ...(oPick.catalogNote ? { catalogNote: oPick.catalogNote } : {}),
        ...(oPick.quotaFallback ? { quotaFallback: true } : {}),
        ...(oPick.quotaNote ? { quotaNote: oPick.quotaNote } : {}),
      }
    : {
        action: "no_model", role: "oracle",
        reason: `${resolveCrossFamilyConfig(loaded.policy).oracle === "require_cross" && authorFamily
          ? `cross_family.oracle=require_cross; no available cross-family Oracle model (author family: ${authorFamily})`
          : "No available Oracle model in candidate list"}${oracleUnavailNote ? ` (${oracleUnavailNote})` : ""}`,
      };
  const stage: RubricStage = opts?.stage ?? "review";
  const role: RubricRole = stage === "review" ? "reviewer" : "oracle";
  const rubricCatalog = loadRubricCatalog({ repoRoot, repoMode: "worktree", ...(ctx.env ? { env: ctx.env } : {}) });
  const prechecks = evaluateRubricPrechecks({
    docs: rubricCatalog.docs,
    stage,
    ...(stage === "review" ? { companionPaths: survivingPaths } : {}),
    ...(stage === "review" && !opts?.explicitPaths ? { addedLines: countNonGeneratedAddedLines(changedFiles) } : {}),
  }, glob);
  const resolvedRubrics = resolveEffectiveRubrics({
    policy: loaded.policy,
    catalog: rubricCatalog.docs,
    role,
    stage,
    ...(stage === "review" ? { changedPaths } : {}),
    round: 1,
    precheckSkippedIds: prechecks.skippedIds,
    precheckSections: prechecks.sections,
  }, glob);
  const budgetTrimmedIds = resolvedRubrics.skipped.filter((r) => r.skipReason === "budget_exceeded").map((r) => r.doc.id);
  const budgetWarning = resolvedRubrics.overBudget
    ? budgetTrimmedIds.length > 0
      ? `Rubrics for stage "${stage}" exceeded token budget (${resolvedRubrics.requestedTokens} / ${resolvedRubrics.maxTokensPerStage} tokens; priority: blocking > repo > user > owlgate): kept ${resolvedRubrics.active.length} (${resolvedRubrics.totalTokens} tokens), skipped advisory rubric(s): ${budgetTrimmedIds.join(", ")}.`
      : `Blocking rubrics for stage "${stage}" exceed token budget (${resolvedRubrics.totalTokens} / ${resolvedRubrics.maxTokensPerStage} tokens); blocking rubrics are never dropped.`
    : null;
  const warnings = [
    ...loaded.warnings,
    ...rubricCatalog.warnings,
    ...(budgetWarning ? [budgetWarning] : []),
  ];
  const rubrics = {
    stage,
    role,
    pathFilterApplied: stage === "review",
    pathFilterNote: stage === "review" ? "Matched against changed file paths" : "Ignored on non-diff stage (all enabled rubrics for role/stage apply)",
    totalTokens: resolvedRubrics.totalTokens,
    requestedTokens: resolvedRubrics.requestedTokens,
    maxTokensPerStage: resolvedRubrics.maxTokensPerStage,
    overBudget: resolvedRubrics.overBudget,
    active: resolvedRubrics.active.map((r) => ({
      id: r.doc.id, namespace: r.doc.namespace, enforcement: r.enforcement, estimatedTokens: r.doc.estimatedTokens,
      source: loaded.fieldSources[`rubrics.items.${r.doc.id}`] ?? "default",
      paths: r.paths, matchedPaths: r.matchedPaths, hasPrecheck: Boolean(r.doc.precheck),
    })),
    skipped: resolvedRubrics.skipped.filter((r) => r.skipReason !== "role_stage_mismatch").map((r) => ({
      id: r.doc.id, namespace: r.doc.namespace, enforcement: r.enforcement, skipReason: r.skipReason,
    })),
  };
  const matchedFiles = collectUniqueMatchedPaths(risk.matches);
  const data = {
    policySource: loaded.source, policyPath: loaded.path, policyLayers: loaded.layers, fieldSources: loaded.fieldSources,
    event, risk: risk.tier, reviewBlocking: risk.reviewBlocking,
    riskRuleIds: risk.matchedRuleIds, riskReasons: risk.reasons, riskMatches: risk.matches, riskWarnings: risk.warningMatches, matchedFiles,
    ...(planRules ? { planRequired, requirePlanFor: planRules } : {}),
    changedFilesCount: changedFiles.length, totalLinesChanged: totalLinesChanged(changedFiles),
    changedFiles: changedPaths, authorAgent, authorFamily, ...decisionFields(decision), oracle, rubrics,
  };
  if (!opts?.explain && !opts?.renderText) return okOutput(cmd, data, warnings);

  const selected = decision.action === "review" || decision.action === "arbitrate" ? decision.pick : null;
  const quotaFor = (pick: { agent: string; model: string }) =>
    available.find((m) => m.agent === pick.agent && m.model === pick.model)?.quota ?? null;
  const quota = selected ? quotaFor(selected) : null;
  const oracleQuota = oPick ? quotaFor(oPick) : null;
  const source = !range ? "explicit paths" : range.kind === "working" ? "working tree" :
    range.kind === "committed" && !range.fallback ? `committed changes since ${range.baseSha.slice(0, 7)}` : "unknown comparison base";
  const unknown = range?.kind === "unknown" || (range?.kind === "committed" && range.fallback);
  const fileCount = unknown ? "files unknown" : `${changedFiles.length} file${changedFiles.length === 1 ? "" : "s"}`;
  const lineCount = !range || unknown ? "lines unknown" : `${data.totalLinesChanged} lines changed`;
  const riskHeader = risk.matches.length > 0
    ? `Risk ${risk.tier} (${risk.reviewBlocking ? "hard block" : "review warning"}) · ${risk.matchedRuleIds.join(", ")}`
    : `Risk ${risk.tier}${risk.matchedRuleIds.length ? " · " + risk.matchedRuleIds.join(", ") : ""}`;
  const riskMatchLines = risk.matches.map((m) =>
    `  - ${m.id} [${m.reviewMode}]: ${m.reason}${m.matchedPaths.length > 0 ? ` (${m.matchedPaths.join(", ")})` : ""}`,
  );
  const explanation = [
    `Preview · ${source} · ${fileCount} · ${lineCount}`,
    riskHeader,
    ...(planRules ? [`Plan paths: ${planRules.join(", ")}. ${planRequired ? PLAN_RECOVERY : "No preview path matched."}`] : []),
    ...riskMatchLines,
    "Reviewer policy · " + buildHumanSummary(data),
    ...(selected ? [`Quota: ${formatQuotaWindows(quota)}`] : []),
    oPick ? `Oracle candidate: ${oPick.agent}/${oPick.model} (${oPick.effort}) · ${formatQuotaWindows(oracleQuota)}${formatPickNotes(oPick) ? " · " + formatPickNotes(oPick) : ""}` : `Oracle: ${oracle.reason}`,
    `Rubrics (${role}/${stage}): ${rubrics.active.length} active · estimated ${rubrics.totalTokens}/${rubrics.maxTokensPerStage} tokens`,
    ...(unknown ? ["Warning: No reliable comparison base. Check the default branch before relying on this preview."] : []),
    ...warnings.map((message) => `Warning: ${message}`),
    "Review scope is determined at dispatch. No review was started.",
  ].map(sanitizeTerminalLine).join("\n");
  const baseOut = opts?.explain
    ? okOutput(cmd, { ...data, explanation, quota, oracleQuota }, warnings)
    : okOutput(cmd, data, warnings);
  return opts?.renderText ? { ...baseOut, plainText: `${explanation}\n` } : baseOut;
}

const requireEvent = (args: ParsedArgs, cmd: string) => {
  const raw = stringFlag(args.flags, "event") ?? "manual";
  return isPolicyEvent(raw)
    ? { ok: true as const, event: raw }
    : { ok: false as const, res: errorOutput(cmd, "INVALID_EVENT", `Invalid --event "${raw}". Expected one of: push, pr_create, pr_merge, manual.`, 2, `owlgate ${cmd} --help`) };
};

export async function handlePolicy(args: ParsedArgs, ctx: CliRuntimeContext): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const sub = args.positionals[1];
  if (sub !== "test") return errorOutput("policy", "INVALID_SUBCOMMAND", `Unsupported policy subcommand "${sub ?? ""}". Expected: owlgate policy test [--event <push|pr_create|pr_merge|manual>] [--stage <review|plan|decide>] [--paths <p1,p2>] [--explain] [--json]`, 2, "owlgate policy test --json");
  const ev = requireEvent(args, "policy test");
  if (!ev.ok) return ev.res;
  const rawStage = stringFlag(args.flags, "stage") ?? "review";
  if (!isRubricStage(rawStage)) {
    return errorOutput("policy test", "INVALID_STAGE", `Invalid --stage "${rawStage}". Expected one of: review, plan, decide.`, 2, "owlgate policy test --help");
  }
  const rawPaths = stringFlag(args.flags, "paths");
  const explicitPaths = rawPaths !== undefined ? [...new Set(rawPaths.split(",").map(normalizeRepoPath).filter(Boolean))] : undefined;
  const explain = boolFlag(args.flags, "explain");
  const isInteractive = !args.json && Boolean(ctx.reviewProgress);
  return evaluatePolicyForRepo(ev.event, ctx, "policy test", stringFlag(args.flags, "repo-root"), {
    stage: rawStage,
    explain,
    renderText: !args.json && (explain || isInteractive),
    ...(explicitPaths ? { explicitPaths } : {}),
  });
}

export async function handleWhy(args: ParsedArgs, ctx: CliRuntimeContext): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const target = args.positionals[1], stdin = ctx.stdinText?.trim();
  const isInteractive = !args.json && Boolean(ctx.reviewProgress);
  const withWhyText = (res: { readonly exitCode: number; readonly output: CliOutput }, lines: readonly string[]) =>
    isInteractive ? { ...res, plainText: `${lines.map(sanitizeTerminalLine).join("\n")}\n` } : res;

  if (stdin) {
    let payload: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(stdin);
      if (isPlainRecord(parsed)) {
        const cand = isPlainRecord(parsed["data"]) ? parsed["data"] : parsed;
        if (typeof cand["action"] === "string" && typeof cand["reason"] === "string") payload = cand;
      }
    } catch {}
    if (!payload) return errorOutput("why", "INVALID_POLICY_TEST_INPUT", "Unable to parse policy test JSON from stdin. Pipe `owlgate policy test --json` into `owlgate why`.", 2, "owlgate policy test --json");
    const summary = buildHumanSummary(payload);
    const stdinRisk = extractRoundRiskDetails(payload);
    const stdinRiskLines = stdinRisk
      ? formatWhyRiskLines(stdinRisk.reviewBlocking ? "L2 rule matches (hard block):" : "High-risk review warnings (L2):", stdinRisk.matches)
      : [];
    return withWhyText(okOutput("why", { source: "policy_test_stdin", ...payload, summary }), [summary, ...stdinRiskLines]);
  }

  if (target) {
    const root = stringFlag(args.flags, "repo-root");
    const dbPath = ctx.v1DbPath ?? defaultV1DbPath(ctx.env);
    const lookup = (s: SqliteV1Store | null) => {
      const direct = s?.getCase(target);
      if (direct && s) {
        const blockers = isInteractive && (direct.status === "block" || direct.status === "revise" || direct.status === "human")
          ? s.listFindings(target).filter(f => f.severity === "blocker" && (f.status === "open" || f.status === "upheld")) : [];
        return { caseRecord: direct, round: s.listRounds(target).at(-1) ?? null, byId: true, blockers };
      }
      let repo: string | undefined, ref = target;
      try {
        const resolved = resolveRepoContext(root ?? ctx.cwd);
        repo = resolved.repo;
        if (target === "HEAD") ref = resolveHeadSha(resolved.repoRoot);
      } catch {
        if (target === "HEAD" || root) return "unresolved" as const;
      }
      const hit = s?.findByCommit(ref, repo);
      return hit && hit !== "ambiguous" ? { ...hit, byId: false } : hit;
    };
    const store = existsSync(dbPath) ? new SqliteV1Store(dbPath, { readOnly: true }) : null;
    let found: ReturnType<typeof lookup>;
    try { found = lookup(store); } finally { store?.close(); }
    if (found === "unresolved") return errorOutput("why", "UNRESOLVED_REF", `Cannot resolve "${target}" in this repository.`, 2, "git rev-parse HEAD");
    if (target === "HEAD" && !found) {
      const repoRoot = resolveRepoRoot(root ?? ctx.cwd), headSha = resolveHeadSha(repoRoot);
      const gate = inspectPlanGate(repoRoot, headSha);
      const summary = gate.kind === "required" ? PLAN_RECOVERY : gate.kind === "unknown" ? PLAN_UNAVAILABLE : gate.kind === "owner" ? ownerRequired(gate) : null;
      if (summary) return withWhyText(okOutput("why", { source: "plan_gate", headSha, summary, planGate: gate.kind }), [summary]);
    }
    if (found === "ambiguous") return errorOutput("why", "AMBIGUOUS_SHA", `Multiple commits match "${target}". Specify a longer SHA.`, 2, "git log --oneline -n 5");
    if (found) {
      const { caseRecord: c, round: r, byId } = found;
      const outcome = decodeRoundOutcome(r?.result);
      const skipped = outcome?.skipped === true, planResult = outcome?.effectiveResult;
      let status: string = c.status;
      if (!byId && c.role === "reviewer") {
        status = skipped ? "skipped" : outcome?.verdict?.toLowerCase() ?? "unknown";
      } else if (!byId && c.kind === "plan") {
        status = planResult === "APPROVE" || planResult === "REVISE" ? planResult.toLowerCase() : planResult === "ASK_OWNER" ? "human" : planResult === "CONFIRM" ? "confirm" : "unknown";
      }
      const rawScope = outcome?.reviewScope;
      const reviewScope = rawScope && ["default", "explicit", "pr"].includes(String(rawScope["baseSource"]))
        ? { baseSource: rawScope["baseSource"], forced: rawScope["force"] === true,
            ...(typeof rawScope["earlierCaseId"] === "string" && /^rev-[a-f0-9]+$/.test(rawScope["earlierCaseId"]) ? { earlierCaseId: rawScope["earlierCaseId"] } : {}) }
        : null;
      const pendingConfirmation = c.kind === "plan" && c.status === "human" && outcome?.confirmPending === true;
      if (pendingConfirmation) status = "confirm";
      const stopped = c.kind === "plan" && outcome?.effectiveResult === "NO_CHANGE" && (!byId || c.status === "decided") ? outcome : null;
      if (stopped) status = "no_change";
      const headSha = r?.headSha ?? c.lastReviewedSha;
      const riskDetails = outcome?.risk;
      const riskWarnings = riskDetails ? riskDetails.matches.filter((m) => m.reviewMode === "warn") : [];
      const payload: Record<string, unknown> = {
        source: "store", caseId: c.caseId, role: c.role, kind: c.kind, repo: c.repo, branch: c.branch, status,
        round: r?.round ?? (byId ? c.round : null), headSha, action: status,
        ...(!byId ? { caseStatus: c.status } : {}),
        ...(reviewScope ? { reviewScope } : {}),
        ...(outcome?.planEvidence ? { planEvidence: outcome.planEvidence } : {}),
        ...(skipped ? { policySkip: outcome.policySkip } : {}),
        ...(pendingConfirmation ? { oracleResult: outcome.result, softLanded: outcome.softLanded } : {}),
        ...(stopped ? { stopReason: stopped.summary, revisitWhen: stopped.revisitWhen } : {}),
        ruleIndex: r?.ruleIndex ?? null, reason: r?.reason ?? "",
        ...(riskDetails ? {
          risk: riskDetails.tier, reviewBlocking: riskDetails.reviewBlocking,
          riskRuleIds: riskDetails.ruleIds, matchedRuleIds: riskDetails.ruleIds,
          riskReasons: riskDetails.reasons, riskMatches: riskDetails.matches,
          ...(riskWarnings.length > 0 ? { riskWarnings } : {}),
          matchedFiles: riskDetails.matchedFiles,
        } : {}),
        ...(r?.agent ? { agent: r.agent } : {}), ...(r?.model ? { model: r.model } : {}),
        ...(r?.effort ? { effort: r.effort } : {}), ...(r?.family ? { family: r.family } : {}),
      };
      const history = byId && r?.endedAt && r.orcaDispatchId && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(r.orcaDispatchId)
        ? ["orca", ...buildWorkerReadArgs({ dispatchId: r.orcaDispatchId, source: "auto", limit: 40 })].join(" ")
        : null;
      const current = status !== c.status && !stopped ? ` | Current case: ${c.status}` : "";
      const summary = buildHumanSummary(payload) + current + (pendingConfirmation ? ` | ${oracleVerdictLabel(outcome.result, outcome.softLanded)}, waiting for the owner's plan confirmation` : "");
      const warnList = status === "unknown" ? ["No recorded verdict for this commit. Check the case history."] : undefined;
      const riskLines = riskDetails
        ? formatWhyRiskLines(
            riskDetails.reviewBlocking ? "L2 rule matches (hard block):" : "High-risk review warnings (L2):",
            riskDetails.matches,
          )
        : [];
      return withWhyText(okOutput("why", { ...payload, summary, ...(history ? { workerReadCommand: history } : {}) }, warnList), [
        `owlgate why · ${c.caseId} (${c.role}/${c.kind}${c.branch ? ` · ${c.branch}` : ""}${headSha ? ` · ${headSha.slice(0, 7)}` : ""})`,
        summary,
        ...(stopped ? [`Stopped: ${stopped.summary ?? "no reason recorded"}`, `Look again when: ${stopped.revisitWhen ?? "not recorded"}`] : []),
        ...(isPlainRecord(payload["planEvidence"]) ? [`Plan: ${String(payload["planEvidence"]["caseId"])} · policy ${String(payload["planEvidence"]["policySha"])}`] : []),
        ...(reviewScope ? [`Review request: ${reviewScope.forced ? "--force, " : ""}${reviewScope.baseSource === "explicit" ? "--base" : reviewScope.baseSource === "pr" ? "--pr" : "default base"}${reviewScope.earlierCaseId ? ", earlier PASS " + reviewScope.earlierCaseId : ""}`] : []),
        ...riskLines,
        ...(byId ? [`Worktree: ${c.worktreePath} · round ${c.round} · updated ${c.updatedAt}`] : []),
        ...(history ? ["Read worker output if available (original Orca host, read-only):", history] : []),
        ...(byId && !r ? ["No round details recorded."] : []),
        ...(byId && status === "error" ? ["Next: Check the worker in Orca and run `owlgate doctor` before retrying."] : []),
        ...(byId && status === "tampered" ? ["Next: Run `git status` and verify HEAD before retrying."] : []),
        ...(pendingConfirmation && r && c.planPath ? confirmNextHint(c.caseId, r.round, c.planPath).split("\n") : []),
        ...("blockers" in found && found.blockers.length ? [
          `Open blockers (${found.blockers.length})`,
          ...found.blockers.map(f => `  ${f.findingId}  ${f.file ? f.file + (f.line ? ":" + f.line : "") + "  " : ""}${f.claim}`),
        ] : []),
        ...(warnList ?? []).map((w) => `Warning: ${w}`),
      ]);
    }
  }

  const ev = requireEvent(args, "why");
  if (!ev.ok) return ev.res;
  const evaluated = await evaluatePolicyForRepo(ev.event, ctx, "why", stringFlag(args.flags, "repo-root"));
  if (evaluated.exitCode !== 0 || !evaluated.output.data) return evaluated;
  const evalData = evaluated.output.data;
  const summary = buildHumanSummary(evalData);
  const warnings = target ? [`No record found for "${target}" in local ledger; showing current workspace policy evaluation instead.`] : undefined;
  const oracleObj = isPlainRecord(evalData["oracle"]) ? evalData["oracle"] : null;
  const oracleLine = oracleObj
    ? (typeof oracleObj["agent"] === "string" && typeof oracleObj["model"] === "string"
        ? `Oracle candidate: ${oracleObj["agent"]}/${oracleObj["model"]}${typeof oracleObj["effort"] === "string" ? ` (${oracleObj["effort"]})` : ""}`
        : typeof oracleObj["reason"] === "string" ? `Oracle: ${oracleObj["reason"]}` : null)
    : null;
  const riskRuleIds = Array.isArray(evalData["riskRuleIds"]) ? evalData["riskRuleIds"].filter((x): x is string => typeof x === "string") : [];
  const evalRisk = extractRoundRiskDetails(evalData);
  const evalRiskLines = evalRisk
    ? formatWhyRiskLines(evalRisk.reviewBlocking ? "L2 rule matches (hard block):" : "High-risk review warnings (L2):", evalRisk.matches)
    : [];
  return withWhyText(
    okOutput("why", { source: "policy_test", ...(target ? { requestedRef: target } : {}), ...evalData, summary }, warnings),
    [
      target
        ? `No ledger record for "${target}" — showing current workspace policy preview:`
        : "Workspace policy preview (no target specified):",
      `Reviewer policy · ${summary}`,
      `Scope · ${String(evalData["changedFilesCount"] ?? 0)} file(s), ${String(evalData["totalLinesChanged"] ?? 0)} line(s) changed · Risk ${String(evalData["risk"] ?? "L0")}${riskRuleIds.length > 0 ? ` (${riskRuleIds.join(", ")})` : ""}`,
      ...evalRiskLines,
      ...(oracleLine ? [oracleLine] : []),
    ],
  );
}
