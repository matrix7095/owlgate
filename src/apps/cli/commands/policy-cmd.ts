import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CliOutput } from "../../../contracts/index.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import { loadBundledL2Rules, loadPolicy } from "../../../adapters/fs/policy.js";
import {
  getMergeBase,
  resolveDefaultBranch,
  resolveDefaultTargetRef,
  resolveRepoRoot,
  runGitRaw,
} from "../../../adapters/git/index.js";
import { discoverOrcaModelCatalog } from "../../../adapters/orca-cli/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import {
  decide,
  pickOracleModel,
  resolveCrossFamilyConfig,
  totalLinesChanged,
  type AvailableModel,
  type ChangedFileStat,
  type PolicyDecision,
  type PolicyEvent,
} from "../../../kernel/policy.js";
import { assessRisk } from "../../../kernel/risk.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { resolveAuthor, resolvePreviewPolicyDiff } from "./review-helpers.js";

const VALID_POLICY_EVENTS = new Set<PolicyEvent>(["push", "pr_create", "pr_merge", "manual"]);

function parseNumstatZ(raw: string): ChangedFileStat[] {
  const tokens = raw.split("\0");
  const out: ChangedFileStat[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    const parts = entry.split("\t");
    if (parts.length < 3) continue;
    const addedRaw = parts[0] ?? "0";
    const deletedRaw = parts[1] ?? "0";
    const pathPart = parts.slice(2).join("\t");
    const added = addedRaw === "-" ? 0 : Number.parseInt(addedRaw, 10) || 0;
    const deleted = deletedRaw === "-" ? 0 : Number.parseInt(deletedRaw, 10) || 0;
    if (pathPart === "") {
      // Rename/copy with -z: "\0<old>\0<new>"
      const oldPath = tokens[i + 1];
      const newPath = tokens[i + 2];
      i += 2;
      const target = newPath || oldPath;
      if (target) {
        out.push({ path: target, added, deleted });
      }
    } else {
      out.push({ path: pathPart, added, deleted });
    }
  }
  return out;
}

function countFileLines(filePath: string): number {
  try {
    const buf = readFileSync(filePath);
    if (buf.length === 0) return 0;
    let count = 1;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 0) return 0; // binary
      if (buf[i] === 0x0a) count += 1;
    }
    return buf[buf.length - 1] === 0x0a ? count - 1 : count;
  } catch {
    return 0;
  }
}

export function collectChangedFileStats(repoRoot: string): readonly ChangedFileStat[] {
  const statusRaw = runGitRaw(repoRoot, ["status", "--porcelain"]).trim();
  if (statusRaw.length > 0) {
    const byPath = new Map<string, { added: number; deleted: number }>();
    let trackedRaw = "";
    try {
      trackedRaw = runGitRaw(repoRoot, ["diff", "-z", "--numstat", "HEAD"]);
    } catch {
      try {
        trackedRaw = runGitRaw(repoRoot, ["diff", "-z", "--numstat", "--cached"]);
      } catch {
        trackedRaw = "";
      }
    }
    for (const stat of parseNumstatZ(trackedRaw)) {
      const prev = byPath.get(stat.path);
      byPath.set(stat.path, {
        added: (prev?.added ?? 0) + stat.added,
        deleted: (prev?.deleted ?? 0) + stat.deleted,
      });
    }

    try {
      const untrackedRaw = runGitRaw(repoRoot, [
        "ls-files",
        "-z",
        "--others",
        "--exclude-standard",
      ]);
      for (const relPath of untrackedRaw.split("\0").filter(Boolean)) {
        if (!byPath.has(relPath)) {
          byPath.set(relPath, { added: countFileLines(join(repoRoot, relPath)), deleted: 0 });
        }
      }
    } catch {
    }

    return Array.from(byPath.entries()).map(([path, stats]) => ({
      path,
      added: stats.added,
      deleted: stats.deleted,
    }));
  }

  try {
    const defaultBranch = resolveDefaultBranch(repoRoot);
    const targetRef = resolveDefaultTargetRef(repoRoot, defaultBranch);
    const baseSha = getMergeBase(repoRoot, targetRef, "HEAD");
    const diffRaw = runGitRaw(repoRoot, ["diff", "-z", "--numstat", baseSha, "HEAD"]);
    return parseNumstatZ(diffRaw);
  } catch {
    return [];
  }
}

async function resolveAvailableModels(ctx: CliRuntimeContext): Promise<readonly AvailableModel[]> {
  if (ctx.orca?.listInstalledAgents && ctx.orca?.listModels) {
    try {
      const agents = await ctx.orca.listInstalledAgents();
      const out: AvailableModel[] = [];
      for (const agent of agents) {
        const models = await ctx.orca.listModels(agent.id);
        for (const m of models) {
          out.push({ agent: m.agent, model: m.model, family: m.family });
        }
      }
      return out;
    } catch {
      return [];
    }
  }
  try {
    return discoverOrcaModelCatalog().map((entry) => ({
      agent: entry.agent,
      model: entry.model,
      family: entry.family,
    }));
  } catch {
    return [];
  }
}

function decisionToPayloadFields(decision: PolicyDecision): Record<string, unknown> {
  if (decision.action === "review" || decision.action === "arbitrate") {
    return {
      action: decision.action,
      role: decision.role,
      ruleIndex: decision.action === "review" ? decision.ruleIndex : null,
      reason: decision.reason,
      agent: decision.pick.agent,
      model: decision.pick.model,
      effort: decision.pick.effort,
      family: decision.pick.family,
      crossFamily: decision.pick.crossFamily,
      ...(decision.action === "review" ? { reuseSession: decision.reuseSession } : {}),
    };
  }
  if (decision.action === "no_model") {
    return { action: decision.action, role: decision.role, ruleIndex: decision.ruleIndex ?? null, reason: decision.reason };
  }
  return { action: decision.action, ruleIndex: decision.ruleIndex, reason: decision.reason };
}

function buildHumanSummary(data: Record<string, unknown>): string {
  const action = typeof data["action"] === "string" ? data["action"] : "unknown";
  const ruleIndex =
    typeof data["ruleIndex"] === "number"
      ? data["ruleIndex"] >= 0
        ? `#${data["ruleIndex"]}`
        : action === "human"
          ? "内核L2强制"
          : "默认规则"
      : "无";
  const reason = typeof data["reason"] === "string" ? data["reason"] : "";
  const agent = typeof data["agent"] === "string" ? data["agent"] : null;
  const model = typeof data["model"] === "string" ? data["model"] : null;
  const effort = typeof data["effort"] === "string" ? data["effort"] : null;
  const family = typeof data["family"] === "string" ? data["family"] : null;
  const cf = data["crossFamily"];
  const parts: string[] = [`决策: ${action}（规则 ${ruleIndex}）`];
  if (agent && model) {
    const famLabel = cf === true ? "跨家族" : cf === false ? "同家族" : "家族未定";
    parts.push(`模型: ${agent}/${model}${effort ? ` (${effort})` : ""}${family ? ` [${family}, ${famLabel}]` : ""}`);
  }
  if (reason) parts.push(`原因: ${reason}`);
  return parts.join(" | ");
}

async function evaluatePolicyForRepo(
  event: PolicyEvent,
  ctx: CliRuntimeContext,
  commandName: string,
  repoRootOverride?: string,
): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const repoRoot = resolveRepoRoot(repoRootOverride ?? ctx.cwd);
  const loaded = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
  if (!loaded.ok) {
    return errorOutput(commandName, "POLICY_CONFIG_ERROR", loaded.error, 2, undefined, {
      path: loaded.path,
      source: loaded.source,
      issues: loaded.issues,
    });
  }

  const changedFiles = collectChangedFileStats(repoRoot);
  const glob = new PicomatchGlobMatcher();
  const l2Rules = loadBundledL2Rules(repoRoot);
  const policyDiff = resolvePreviewPolicyDiff(
    repoRoot,
    loaded.policy,
    ctx.env ? { env: ctx.env } : undefined,
  );
  const riskAssessment = assessRisk(
    { changedPaths: changedFiles.map((f) => f.path), ...(policyDiff ? { policyDiff } : {}) },
    l2Rules,
    glob,
  );
  const available = await resolveAvailableModels(ctx);
  const { authorAgent, authorFamily } = await resolveAuthor(ctx);

  const decision = decide(
    loaded.policy,
    {
      event,
      changedFiles,
      risk: riskAssessment.tier,
      authorAgent,
      authorFamily,
      available,
      reviewState: null,
    },
    glob,
  );

  const oraclePick = pickOracleModel(loaded.policy, available, { authorFamily });
  const oracleMode = resolveCrossFamilyConfig(loaded.policy).oracle;
  const oracle = oraclePick
    ? {
        agent: oraclePick.agent,
        model: oraclePick.model,
        effort: oraclePick.effort,
        family: oraclePick.family,
        crossFamily: oraclePick.crossFamily,
      }
    : {
        action: "no_model",
        role: "oracle",
        reason:
          oracleMode === "require_cross" && authorFamily
            ? `cross_family.oracle=require_cross，无可用跨家族 Oracle 模型（作者家族：${authorFamily}）`
            : "候选表中无可用 Oracle 模型",
      };

  const data: Record<string, unknown> = {
    policySource: loaded.source,
    policyPath: loaded.path,
    policyLayers: loaded.layers,
    fieldSources: loaded.fieldSources,
    enforce: loaded.policy.enforce ?? true,
    event,
    risk: riskAssessment.tier,
    riskRuleIds: riskAssessment.matchedRuleIds,
    changedFilesCount: changedFiles.length,
    totalLinesChanged: totalLinesChanged(changedFiles),
    changedFiles: changedFiles.map((f) => f.path),
    authorAgent,
    authorFamily,
    ...decisionToPayloadFields(decision),
    oracle,
  };

  return okOutput(commandName, data, loaded.warnings);
}

function parseEventFlag(args: ParsedArgs): PolicyEvent | null {
  const raw = stringFlag(args.flags, "event") ?? "manual";
  return VALID_POLICY_EVENTS.has(raw as PolicyEvent) ? (raw as PolicyEvent) : null;
}

export async function handlePolicy(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const sub = args.positionals[1];
  if (sub !== "test") {
    return errorOutput(
      "policy",
      "INVALID_SUBCOMMAND",
      `Unsupported policy subcommand "${sub ?? ""}". Expected: owlgate policy test [--event <push|pr_create|pr_merge|manual>] [--json]`,
      2,
      "owlgate policy test --json",
    );
  }

  const event = parseEventFlag(args);
  if (!event) {
    return errorOutput(
      "policy test",
      "INVALID_EVENT",
      `Invalid --event "${stringFlag(args.flags, "event") ?? ""}". Expected one of: push, pr_create, pr_merge, manual.`,
      2,
    );
  }

  return evaluatePolicyForRepo(event, ctx, "policy test", stringFlag(args.flags, "repo-root"));
}

function extractPolicyTestPayload(stdinText: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdinText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj["data"] && typeof obj["data"] === "object" && !Array.isArray(obj["data"])) {
    const data = obj["data"] as Record<string, unknown>;
    if (typeof data["action"] === "string" && typeof data["reason"] === "string") {
      return data;
    }
  }
  if (typeof obj["action"] === "string" && typeof obj["reason"] === "string") {
    return obj;
  }
  return null;
}

export async function handleWhy(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const target = args.positionals[1];
  const stdin = ctx.stdinText?.trim();
  if (stdin) {
    const payload = extractPolicyTestPayload(stdin);
    if (!payload) {
      return errorOutput(
        "why",
        "INVALID_POLICY_TEST_INPUT",
        "Unable to parse policy test JSON from stdin. Pipe `owlgate policy test --json` into `owlgate why`.",
        2,
      );
    }
    return okOutput("why", {
      source: "policy_test_stdin",
      ...payload,
      summary: buildHumanSummary(payload),
    });
  }

  if (target) {
    const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath());
    try {
      const found = store.findByShaOrCaseId(target);
      if (found) {
        const { caseRecord, round } = found;
        const payload: Record<string, unknown> = {
          source: "store",
          caseId: caseRecord.caseId,
          role: caseRecord.role,
          kind: caseRecord.kind,
          repo: caseRecord.repo,
          branch: caseRecord.branch,
          status: caseRecord.status,
          round: round?.round ?? caseRecord.round,
          headSha: round?.headSha ?? caseRecord.lastReviewedSha,
          action: caseRecord.status,
          ruleIndex: round?.ruleIndex ?? null,
          reason: round?.reason ?? "",
          ...(round?.agent ? { agent: round.agent } : {}),
          ...(round?.model ? { model: round.model } : {}),
          ...(round?.effort ? { effort: round.effort } : {}),
          ...(round?.family ? { family: round.family } : {}),
        };
        return okOutput("why", {
          ...payload,
          summary: buildHumanSummary(payload),
        });
      }
    } finally {
      store.close();
    }
  }

  const event = parseEventFlag(args);
  if (!event) {
    return errorOutput(
      "why",
      "INVALID_EVENT",
      `Invalid --event "${stringFlag(args.flags, "event") ?? ""}". Expected one of: push, pr_create, pr_merge, manual.`,
      2,
    );
  }

  const evaluated = await evaluatePolicyForRepo(event, ctx, "why", stringFlag(args.flags, "repo-root"));
  if (evaluated.exitCode !== 0 || !evaluated.output.data) {
    return evaluated;
  }

  const data = evaluated.output.data;
  const warnings = target
    ? [`Phase 2 \`why\` explains current \`policy test\` output; stored lookup for "${target}" lands in Phase 3.`]
    : undefined;

  return okOutput(
    "why",
    {
      source: "policy_test",
      ...(target ? { requestedRef: target } : {}),
      ...data,
      summary: buildHumanSummary(data),
    },
    warnings,
  );
}
