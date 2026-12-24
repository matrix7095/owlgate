import { buildWorkerReadArgs } from "../../../adapters/orca-cli/index.js";
import type { CliOutput } from "../../../contracts/index.js";
import { confirmNextHint, oracleVerdictLabel } from "../../../kernel/plan-confirmation.js";
import type { RoundOutcome, StoredRiskDetails } from "../../../kernel/round-outcome.js";
import { previewPolicy } from "../../../usecases/preview/policy.js";
import { findRecorded, type RecordedCase } from "../../../usecases/preview/recorded.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { isPlainRecord, sanitizeTerminalLine } from "../text-format.js";
import { describeRisk, describeRiskIn, previewData, readEvent, showPreviewProblem, summarizeDecision } from "./policy-output.js";

/** `owlgate why`: the reason for a decision, from the output of `policy test`, from the ledger, or from a preview of the change here. */
interface Shown { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }
/** Adds the text for a person at a terminal. A program gets only the data. */
type Show = (result: Shown, lines: readonly string[]) => Shown;

export async function handleWhy(args: ParsedArgs, ctx: CliRuntimeContext): Promise<Shown> {
  const target = args.positionals[1], stdin = ctx.stdinText?.trim(), dir = stringFlag(args.flags, "repo-root");
  const show: Show = (result, lines) => (!args.json && ctx.reviewProgress ? { ...result, plainText: `${lines.map(sanitizeTerminalLine).join("\n")}\n` } : result);
  if (stdin) return explainPiped(stdin, show);
  return (target && explainRecorded(target, dir, ctx, show)) || explainChange(args, target, dir ?? ctx.cwd, ctx, show);
}

function explainPiped(stdin: string, show: Show): Shown {
  const decision = readDecision(stdin);
  if (!decision) return errorOutput("why", "INVALID_POLICY_TEST_INPUT", "Unable to parse policy test JSON from stdin. Pipe `owlgate policy test --json` into `owlgate why`.", 2, "owlgate policy test --json");
  const summary = summarizeDecision(decision);
  return show(okOutput("why", { source: "policy_test_stdin", ...decision, summary }), [summary, ...describeRiskIn(decision)]);
}

function readDecision(stdin: string): Record<string, unknown> | null {
  let parsed: unknown;
  try { parsed = JSON.parse(stdin); } catch { return null; }
  if (!isPlainRecord(parsed)) return null;
  const data = isPlainRecord(parsed["data"]) ? parsed["data"] : parsed;
  return typeof data["action"] === "string" && typeof data["reason"] === "string" ? data : null;
}

/** Null when the ledger has nothing to say. */
function explainRecorded(target: string, dir: string | undefined, ctx: CliRuntimeContext, show: Show): Shown | null {
  const found = findRecorded(target, dir, ctx);
  switch (found.kind) {
    case "none": return null;
    case "unresolved": return errorOutput("why", "UNRESOLVED_REF", `Cannot resolve "${target}" in this repository.`, 2, "git rev-parse HEAD");
    case "ambiguous": return errorOutput("why", "AMBIGUOUS_SHA", `Multiple commits match "${target}". Specify a longer SHA.`, 2, "git log --oneline -n 5");
    case "plan_gate": return show(okOutput("why", { source: "plan_gate", headSha: found.headSha, summary: found.summary, planGate: found.gate }), [found.summary]);
    case "case": return explainCase(found, show);
  }
}

function explainCase(found: RecordedCase, show: Show): Shown {
  const { record, round, outcome, status, awaitsOwner, isStopped } = found, data = caseData(found), history = workerReadCommand(found);
  const current = status !== record.status && !isStopped ? ` | Current case: ${record.status}` : "", waiting = awaitsOwner && outcome ? ` | ${oracleVerdictLabel(outcome.result, outcome.softLanded)}, waiting for the owner's plan confirmation` : "";
  const summary = summarizeDecision(data) + current + waiting, warnings = status === "unknown" ? ["No recorded verdict for this commit. Check the case history."] : [], headSha = round?.headSha ?? record.lastReviewedSha;
  return show(okOutput("why", { ...data, summary, ...(history ? { workerReadCommand: history } : {}) }, warnings.length > 0 ? warnings : undefined), [
    `owlgate why · ${record.caseId} (${record.role}/${record.kind}${record.branch ? ` · ${record.branch}` : ""}${headSha ? ` · ${headSha.slice(0, 7)}` : ""})`, summary,
    ...(isStopped ? [`Stopped: ${outcome?.summary ?? "no reason recorded"}`, `Look again when: ${outcome?.revisitWhen ?? "not recorded"}`] : []), ...describeRequest(outcome), ...describeRisk(outcome?.risk),
    ...describeState(found, history), ...warnings.map((w) => `Warning: ${w}`),
  ]);
}

function caseData({ record, round, outcome, status, isById, awaitsOwner, isStopped }: RecordedCase): Record<string, unknown> {
  const request = reviewRequest(outcome);
  return {
    source: "store", caseId: record.caseId, role: record.role, kind: record.kind, repo: record.repo, branch: record.branch, status, round: round?.round ?? (isById ? record.round : null),
    headSha: round?.headSha ?? record.lastReviewedSha, action: status, ...(isById ? {} : { caseStatus: record.status }), ...(request ? { reviewScope: request } : {}),
    ...(outcome?.planEvidence ? { planEvidence: outcome.planEvidence } : {}), ...(outcome?.skipped ? { policySkip: outcome.policySkip } : {}),
    ...(awaitsOwner ? { oracleResult: outcome?.result, softLanded: outcome?.softLanded } : {}), ...(isStopped ? { stopReason: outcome?.summary, revisitWhen: outcome?.revisitWhen } : {}),
    ruleIndex: round?.ruleIndex ?? null, reason: round?.reason ?? "",
    ...riskFields(outcome?.risk),
    ...Object.fromEntries((["agent", "model", "effort", "family"] as const).flatMap((key) => (round?.[key] ? [[key, round[key]]] : []))),
  };
}

function riskFields(risk: StoredRiskDetails | null | undefined) {
  if (!risk) return {};
  const { tier, reviewBlocking, ruleIds, reasons, matches, matchedFiles } = risk, warned = matches.filter((m) => m.reviewMode === "warn");
  return { risk: tier, reviewBlocking, riskRuleIds: ruleIds, matchedRuleIds: ruleIds, riskReasons: reasons, riskMatches: matches, ...(warned.length > 0 ? { riskWarnings: warned } : {}), matchedFiles };
}

const BASES: Readonly<Record<string, string>> = { default: "default base", explicit: "--base", pr: "--pr" };
/** How the review was asked for. A round from before this was stored has nothing to show. */
function reviewRequest(outcome: RoundOutcome | null) {
  const stored = outcome?.reviewScope, baseSource = String(stored?.["baseSource"]), earlier = stored?.["earlierCaseId"];
  if (!stored || !Object.hasOwn(BASES, baseSource)) return null;
  return { baseSource, forced: stored["force"] === true, ...(typeof earlier === "string" && /^rev-[a-f0-9]+$/.test(earlier) ? { earlierCaseId: earlier } : {}) };
}

function describeRequest(outcome: RoundOutcome | null): readonly string[] {
  const plan = outcome?.planEvidence, request = reviewRequest(outcome);
  return [
    ...(isPlainRecord(plan) ? [`Plan: ${String(plan["caseId"])} · policy ${String(plan["policySha"])}`] : []),
    ...(request ? [`Review request: ${request.forced ? "--force, " : ""}${BASES[request.baseSource]}${request.earlierCaseId ? `, earlier PASS ${request.earlierCaseId}` : ""}`] : []),
  ];
}

const NEXT: Readonly<Record<string, string>> = { error: "Next: Check the worker in Orca and run `owlgate doctor` before retrying.", tampered: "Next: Run `git status` and verify HEAD before retrying." };

function describeState({ record, round, status, isById, awaitsOwner, openBlockers }: RecordedCase, history: string | null): readonly string[] {
  const next = isById ? NEXT[status] : undefined;
  return [
    ...(isById ? [`Worktree: ${record.worktreePath} · round ${record.round} · updated ${record.updatedAt}`] : []), ...(history ? ["Read worker output if available (original Orca host, read-only):", history] : []),
    ...(isById && !round ? ["No round details recorded."] : []), ...(next ? [next] : []), ...(awaitsOwner && round && record.planPath ? confirmNextHint(record.caseId, round.round, record.planPath).split("\n") : []),
    ...(openBlockers.length > 0 ? [`Open blockers (${openBlockers.length})`, ...openBlockers.map((f) => `  ${f.findingId}  ${f.file ? `${f.file}${f.line ? `:${f.line}` : ""}  ` : ""}${f.claim}`)] : []),
  ];
}

/** The ID goes into a command that a person copies, so only a plain one is used. */
function workerReadCommand({ round, isById }: RecordedCase): string | null {
  const dispatchId = round?.orcaDispatchId;
  return isById && round?.endedAt && dispatchId && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(dispatchId) ? ["orca", ...buildWorkerReadArgs({ dispatchId, source: "auto", limit: 40 })].join(" ") : null;
}

async function explainChange(args: ParsedArgs, target: string | undefined, dir: string, ctx: CliRuntimeContext, show: Show): Promise<Shown> {
  const event = readEvent(args, "why");
  if (typeof event !== "string") return event;
  const preview = await previewPolicy({ event, dir, stage: "review" }, ctx);
  if ("problem" in preview) return showPreviewProblem("why", preview);
  const data = previewData(preview), summary = summarizeDecision(data), { oracle, change: { files }, risk: { tier, matchedRuleIds } } = preview;
  const warnings = target ? [`No record found for "${target}" in local ledger; showing current workspace policy evaluation instead.`] : undefined;
  return show(okOutput("why", { source: "policy_test", ...(target ? { requestedRef: target } : {}), ...data, summary }, warnings), [
    target ? `No ledger record for "${target}" — showing current workspace policy preview:` : "Workspace policy preview (no target specified):", `Reviewer policy · ${summary}`,
    `Scope · ${files.length} file(s), ${String(data["totalLinesChanged"])} line(s) changed · Risk ${tier}${matchedRuleIds.length > 0 ? ` (${matchedRuleIds.join(", ")})` : ""}`, ...describeRiskIn(data),
    "pick" in oracle ? `Oracle candidate: ${oracle.pick.agent}/${oracle.pick.model} (${oracle.pick.effort})` : `Oracle: ${oracle.reason}`,
  ]);
}
