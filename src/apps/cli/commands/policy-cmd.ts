import type { CliOutput } from "../../../contracts/index.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import { loadBundledL2Rules, loadPolicy } from "../../../adapters/fs/policy.js";
import { getMergeBase, resolveDefaultBranch, resolveDefaultTargetRef, resolveRepoRoot, runGitRaw } from "../../../adapters/git/index.js";
import {
  decide, pickOracleModel, resolveCrossFamilyConfig, totalLinesChanged,
  type ChangedFileStat, type PolicyDecision, type PolicyEvent,
} from "../../../kernel/policy.js";
import { assessRisk } from "../../../kernel/risk.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import {
  collectDirtyFileStats, parseNumstatZ, resolveAuthor, resolveAvailableModelsFromCtx, resolvePreviewPolicyDiff, withV1Store,
} from "./review-helpers.js";

const VALID_POLICY_EVENTS = new Set<PolicyEvent>(["push", "pr_create", "pr_merge", "manual"]);

export function collectChangedFileStats(repoRoot: string): readonly ChangedFileStat[] {
  if (runGitRaw(repoRoot, ["status", "--porcelain"]).trim().length > 0) return collectDirtyFileStats(repoRoot);
  try {
    const base = getMergeBase(repoRoot, resolveDefaultTargetRef(repoRoot, resolveDefaultBranch(repoRoot)), "HEAD");
    return parseNumstatZ(runGitRaw(repoRoot, ["diff", "-z", "--numstat", base, "HEAD"]));
  } catch { return []; }
}

function decisionFields(d: PolicyDecision): Record<string, unknown> {
  if (d.action === "review" || d.action === "arbitrate") {
    return {
      action: d.action, role: d.role, ruleIndex: d.action === "review" ? d.ruleIndex : null, reason: d.reason,
      agent: d.pick.agent, model: d.pick.model, effort: d.pick.effort, family: d.pick.family, crossFamily: d.pick.crossFamily,
      ...(d.action === "review" ? { reuseSession: d.reuseSession } : {}),
    };
  }
  return d.action === "no_model"
    ? { action: d.action, role: d.role, ruleIndex: d.ruleIndex ?? null, reason: d.reason }
    : { action: d.action, ruleIndex: d.ruleIndex, reason: d.reason };
}

function buildHumanSummary(data: Record<string, unknown>): string {
  const str = (k: string) => (typeof data[k] === "string" ? (data[k] as string) : null);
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

async function evaluatePolicyForRepo(event: PolicyEvent, ctx: CliRuntimeContext, cmd: string, repoRootOverride?: string) {
  const repoRoot = resolveRepoRoot(repoRootOverride ?? ctx.cwd), envOpt = ctx.env ? { env: ctx.env } : undefined;
  const loaded = loadPolicy(repoRoot, envOpt);
  if (!loaded.ok) return errorOutput(cmd, "POLICY_CONFIG_ERROR", loaded.error, 2, undefined, { path: loaded.path, source: loaded.source, issues: loaded.issues });
  const changedFiles = collectChangedFileStats(repoRoot), glob = new PicomatchGlobMatcher();
  const policyDiff = resolvePreviewPolicyDiff(repoRoot, loaded.policy, envOpt);
  let l2Rules: ReturnType<typeof loadBundledL2Rules>;
  try {
    l2Rules = loadBundledL2Rules(repoRoot);
  } catch (err) {
    return errorOutput(cmd, "L2_RULES_INVALID", err instanceof Error ? err.message : String(err), 2);
  }
  const risk = assessRisk({ changedPaths: changedFiles.map((f) => f.path), ...(policyDiff ? { policyDiff } : {}) }, l2Rules, glob);
  const available = await resolveAvailableModelsFromCtx(ctx), { authorAgent, authorFamily } = await resolveAuthor(ctx);
  const decision = decide(loaded.policy, { event, changedFiles, risk: risk.tier, authorAgent, authorFamily, available, reviewState: null }, glob);
  const oPick = pickOracleModel(loaded.policy, available, { authorFamily });
  const oracle = oPick
    ? {
        agent: oPick.agent, model: oPick.model, effort: oPick.effort, family: oPick.family, crossFamily: oPick.crossFamily,
        ...(oPick.quotaFallback ? { quotaFallback: true } : {}),
        ...(oPick.quotaNote ? { quotaNote: oPick.quotaNote } : {}),
      }
    : {
        action: "no_model", role: "oracle",
        reason: resolveCrossFamilyConfig(loaded.policy).oracle === "require_cross" && authorFamily
          ? `cross_family.oracle=require_cross; no available cross-family Oracle model (author family: ${authorFamily})` : "No available Oracle model in candidate list",
      };
  return okOutput(cmd, {
    policySource: loaded.source, policyPath: loaded.path, policyLayers: loaded.layers, fieldSources: loaded.fieldSources,
    event, risk: risk.tier, riskRuleIds: risk.matchedRuleIds,
    changedFilesCount: changedFiles.length, totalLinesChanged: totalLinesChanged(changedFiles),
    changedFiles: changedFiles.map((f) => f.path), authorAgent, authorFamily, ...decisionFields(decision), oracle,
  }, loaded.warnings);
}

const requireEvent = (args: ParsedArgs, cmd: string) => {
  const raw = stringFlag(args.flags, "event") ?? "manual";
  return VALID_POLICY_EVENTS.has(raw as PolicyEvent)
    ? { ok: true as const, event: raw as PolicyEvent }
    : { ok: false as const, res: errorOutput(cmd, "INVALID_EVENT", `Invalid --event "${raw}". Expected one of: push, pr_create, pr_merge, manual.`, 2) };
};

export async function handlePolicy(args: ParsedArgs, ctx: CliRuntimeContext): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const sub = args.positionals[1];
  if (sub !== "test") return errorOutput("policy", "INVALID_SUBCOMMAND", `Unsupported policy subcommand "${sub ?? ""}". Expected: owlgate policy test [--event <push|pr_create|pr_merge|manual>] [--json]`, 2, "owlgate policy test --json");
  const ev = requireEvent(args, "policy test");
  return ev.ok ? evaluatePolicyForRepo(ev.event, ctx, "policy test", stringFlag(args.flags, "repo-root")) : ev.res;
}

export async function handleWhy(args: ParsedArgs, ctx: CliRuntimeContext): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const target = args.positionals[1], stdin = ctx.stdinText?.trim();
  if (stdin) {
    let payload: Record<string, unknown> | null = null;
    try {
      const p = JSON.parse(stdin) as Record<string, unknown>;
      if (p && typeof p === "object" && !Array.isArray(p)) {
        const cand = p["data"] && typeof p["data"] === "object" && !Array.isArray(p["data"]) ? (p["data"] as Record<string, unknown>) : p;
        if (typeof cand["action"] === "string" && typeof cand["reason"] === "string") payload = cand;
      }
    } catch {}
    if (!payload) return errorOutput("why", "INVALID_POLICY_TEST_INPUT", "Unable to parse policy test JSON from stdin. Pipe `owlgate policy test --json` into `owlgate why`.", 2);
    return okOutput("why", { source: "policy_test_stdin", ...payload, summary: buildHumanSummary(payload) });
  }

  if (target) {
    const found = withV1Store(ctx, (s) => s.findByShaOrCaseId(target));
    if (found) {
      const { caseRecord: c, round: r } = found;
      const payload: Record<string, unknown> = {
        source: "store", caseId: c.caseId, role: c.role, kind: c.kind, repo: c.repo, branch: c.branch, status: c.status,
        round: r?.round ?? c.round, headSha: r?.headSha ?? c.lastReviewedSha, action: c.status,
        ruleIndex: r?.ruleIndex ?? null, reason: r?.reason ?? "",
        ...(r?.agent ? { agent: r.agent } : {}), ...(r?.model ? { model: r.model } : {}),
        ...(r?.effort ? { effort: r.effort } : {}), ...(r?.family ? { family: r.family } : {}),
      };
      return okOutput("why", { ...payload, summary: buildHumanSummary(payload) });
    }
  }

  const ev = requireEvent(args, "why");
  if (!ev.ok) return ev.res;
  const evaluated = await evaluatePolicyForRepo(ev.event, ctx, "why", stringFlag(args.flags, "repo-root"));
  if (evaluated.exitCode !== 0 || !evaluated.output.data) return evaluated;
  return okOutput("why", { source: "policy_test", ...(target ? { requestedRef: target } : {}), ...evaluated.output.data, summary: buildHumanSummary(evaluated.output.data) },
    target ? [`No record found for "${target}" in local ledger; showing current workspace policy evaluation instead.`] : undefined);
}
