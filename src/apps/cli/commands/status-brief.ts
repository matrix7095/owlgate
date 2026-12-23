import { statSync } from "node:fs";
import { resolve } from "node:path";
import { parseRepoSlugFromUrl, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot } from "../../../adapters/git/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { formatRiskMatchesInline } from "../../../kernel/risk.js";
import { normalizeWorktreePathKey } from "../../shared/pipeline-compact.js";
import {
  buildWorktreePipelines, latestCaseSteps, needsAttention, resolvePipelineAttention,
  type PipelineStepView, type WorktreePipelineView,
} from "../../shared/pipeline-view.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import type { CliExecutionResult } from "../dispatch.js";
import { sanitizeTerminalLine } from "../text-format.js";
import { whyCommand } from "./review-output.js";

function summarize(p: WorktreePipelineView, current: string) {
  const attention = resolvePipelineAttention(p);
  const group = attention?.verdict ?? p.state;
  const step = attention ? attention.step : latestCaseSteps(p).find((s) => {
    if (group === "blocked") return s.verdict === "block" || s.verdict === "revise";
    if (group === "pass") return ["pass", "approve", "ruled", "decided", "skipped"].includes(s.verdict);
    return s.verdict === group;
  });
  const state = group !== "pass" || !step ? group : step.kind === "plan" && step.conclusion === "NO_CHANGE" ? "no_change" : step.verdict;
  return {
    repo: p.repo, branch: p.branch, worktree: p.worktreePath, updatedAt: p.updatedAt,
    current: Boolean(current && normalizeWorktreePathKey(p.worktreePath) === current),
    ...(step?.unconfirmedSince ? { unconfirmedSince: step.unconfirmedSince } : {}),
    state,
    caseId: step?.caseId ?? null, kind: step?.kind ?? null, round: step?.round ?? null,
    headSha: step?.trigger.headSha ?? null, needsAttention: needsAttention(p),
    ...(step?.risk ? { risk: step.risk } : {}),
    next: nextAction(state, step), inspect: whyCommand(step?.caseId) ?? null,
  };
}

function nextAction(state: string, step?: PipelineStepView): string | null {
  if (step?.unconfirmedSince) return "Orca status unconfirmed since " + step.unconfirmedSince + ". Inspect before retrying.";
  if (state === "tampered") return "Inspect HEAD and local changes before retrying.";
  if (step?.kind === "plan" && step.attention) return step.attention === "reviewer_question"
    ? "Read Oracle's question in the round. Answer it in the plan or with --note, then run owlgate oracle plan on the same file again."
    : "Oracle's answer was not usable. Run owlgate oracle plan on the same file again. The plan does not need an edit.";
  if (state === "error" || step?.attention === "invalid_conclusion") return "Inspect the failed round before retrying.";
  if (state === "human") {
    if (step?.attention === "reviewer_question") return "Answer the reviewer in Orca.";
    if (step?.risk?.reviewBlocking === true && step.risk.matches.length > 0) return `L2 human review required: ${formatRiskMatchesInline(step.risk.matches)}`;
    if (step?.kind === "plan" && step.conclusion === "CONFIRM") return "Confirm the plan in the original conversation.";
    if (step?.kind === "plan" && step.conclusion === "ASK_OWNER") return "Review the options and decide in the original conversation.";
    return "Review the request in Orca.";
  }
  if (state === "no_change") return `Stopped: ${step?.summary ?? "no reason recorded"} Look again when: ${step?.revisitWhen ?? "not recorded"}`;
  if (state === "blocked") return step?.kind === "plan" ? "Revise the plan and rerun Oracle." : "Resolve the blockers before another review.";
  return null;
}

export function handleBriefStatus(args: ParsedArgs, ctx: CliRuntimeContext): CliExecutionResult {
  const flags = args.flags, all = boolFlag(flags, "all"), attention = boolFlag(flags, "attention");
  if (boolFlag(flags, "compact") || boolFlag(flags, "include-policy") || args.positionals.length > 1) {
    return errorOutput("status", "INVALID_ARGUMENT", "Use --short or --attention with only --limit, --all, --repo-root and --json.", 2, "owlgate status --help");
  }
  const raw = flags.has("limit") ? stringFlag(flags, "limit")?.trim() ?? "" : "100";
  const limit = raw === "all" ? "all" : Number(raw);
  if (limit !== "all" && (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(limit + 1))) {
    return errorOutput("status", "INVALID_ARGUMENT", "Expected a positive integer or all after --limit.", 2, "owlgate status --help");
  }
  const dir = stringFlag(flags, "repo-root")?.trim();
  let repo: string | null = null, current = "";
  try {
    if (flags.has("repo-root") && !dir) throw new Error();
    const cwd = resolve(ctx.cwd, dir ?? ".");
    if (!statSync(cwd).isDirectory()) throw new Error();
    const root = resolveRepoRoot(cwd);
    current = normalizeWorktreePathKey(root);
    if (!all) repo = parseRepoSlugFromUrl(resolveOriginUrl(root), resolvePrimaryRepoName(root));
  } catch {
    if (flags.has("repo-root") || !all) {
      return errorOutput("status", "INVALID_REPO_ROOT", "Select a Git checkout with --repo-root, or use --all for host history.", 2, "owlgate status --help");
    }
  }
  const file = ctx.v1DbPath ?? defaultV1DbPath(ctx.env);
  const store = statSync(file, { throwIfNoEntry: false }) ? new SqliteV1Store(file, { readOnly: true }) : null;
  try {
    const { entries: history, hasMore } = store?.readStatusWindow(repo, limit) ?? { entries: [], hasMore: false };
    const pipelines = buildWorktreePipelines(history.map(({ c, rounds, findings }) => ({ caseRecord: c, rounds, findings })));
    const actionable = pipelines.filter(needsAttention);
    const worktrees = (attention ? actionable : pipelines).map(p => summarize(p, current));
    const result = okOutput("status", { repo, view: attention ? "attention" : "short", casesRead: history.length,
      limit, hasMore, totalWorktrees: pipelines.length, attentionCount: actionable.length, worktrees });
    if (args.json) return result;
    const now = Date.now();
    const lines = [
      `OwlGate · ${repo ?? "all repositories"} · Worktrees needing attention: ${actionable.length}/${pipelines.length}`,
      `${hasMore ? "Recent" : "Full"} history · ${history.length} cases${hasMore ? " (older cases omitted, use --limit all)" : ""} · verify HEAD before pushing`,
    ];
    if (!worktrees.length) lines.push(history.length ? "No worktrees need attention in this history." : "No recorded cases in this scope.");
    for (const row of worktrees) {
      const name = row.worktree.replace(/\\/g, "/").split("/").at(-1) || row.worktree;
      const ref = row.headSha ? ` @${row.headSha.slice(0, 7)}` : "";
      const elapsed = Math.floor((now - Date.parse(row.updatedAt)) / 1000);
      const age = elapsed < 0 || !Number.isFinite(elapsed) ? "" : elapsed < 60 ? `${elapsed}s`
        : elapsed < 3600 ? `${Math.floor(elapsed / 60)}m` : elapsed < 86400 ? `${Math.floor(elapsed / 3600)}h` : `${Math.floor(elapsed / 86400)}d`;
      const task = row.caseId ? ` · ${row.kind} R${row.round} · ${row.caseId}${ref}` : "";
      const branch = row.branch && row.branch !== name ? ` [${row.branch}]` : "";
      const label = `${all ? row.repo + " / " : ""}${name}`;
      const context = label.length + branch.length <= 45 || !branch ? label + branch : label;
      lines.push(`${row.current ? "*" : " "} ${row.unconfirmedSince ? "UNCONFIRMED" : row.state.toUpperCase().padEnd(9)} ${context}${task}${age ? " · " + age + " ago" : ""}`);
      if (row.next) lines.push(`    ${row.next}${row.inspect ? "  " + row.inspect : ""}`);
      if (row.risk && !row.risk.reviewBlocking && row.risk.matches.length > 0) {
        lines.push(`    High-risk review warning (${row.risk.tier}): ${formatRiskMatchesInline(row.risk.matches)}${!row.next && row.inspect ? "  " + row.inspect : ""}`);
      }
    }
    return {
      ...result,
      plainText: lines.map(sanitizeTerminalLine).join("\n") + "\n",
    };
  } finally { store?.close(); }
}
