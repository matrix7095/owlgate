import { resolve } from "node:path";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import { formatOwnerQuestion, ownerQuestionView } from "../../../kernel/owner-question.js";
import { nonEmptyString } from "../../../kernel/round-outcome.js";
import { openDesk, refuse, type Desk, type Refusal } from "../../../usecases/desk.js";
import { decide, type DecideResult } from "../../../usecases/oracle/decide.js";
import { arbitrateByHand, disputeFinding } from "../../../usecases/oracle/dispute.js";
import { familyTag } from "../../../usecases/oracle/model.js";
import { reviewPlan } from "../../../usecases/oracle/plan.js";
import { tryResolveRepoContext } from "../../../usecases/repo.js";
import { checkGateInitiationWithDb } from "../../../usecases/start-guard.js";
import { boolFlag, parseTimeoutFlag, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { okOutput, type CommandResult } from "../output.js";
import { pickFields, showPlanAnswer } from "./oracle-plan-output.js";
import { arbitrationPublishNote, failOracle, reviewProgress } from "./review-output.js";

/** `owlgate oracle plan | decide | arbitrate`, `dispute`, `pause` and `resume`. */
interface Call { readonly args: ParsedArgs; readonly desk: Desk; readonly target: string; readonly timeoutMinutes: number | undefined }
type Subcommand = { readonly missing: readonly [code: string, usage: string]; readonly run: (call: Call) => Promise<CommandResult | Refusal> };

const SUBCOMMANDS: Readonly<Record<string, Subcommand>> = {
  plan: { missing: ["MISSING_PLAN_FILE", "Usage: owlgate oracle plan <file>"], run: runPlan },
  decide: { missing: ["MISSING_OPTIONS_FILE", "Usage: owlgate oracle decide <options-file>"], run: runDecide },
  arbitrate: { missing: ["MISSING_CASE_ID", "Usage: owlgate oracle arbitrate <case_id>"], run: runArbitrate },
};
const progressOf = (args: ParsedArgs, ctx: CliRuntimeContext) => reviewProgress(args.json ? undefined : (ctx.progress ?? ctx.reviewProgress));
const showRefusal = (command: string, { code, message, exitCode, caseId }: Refusal) => failOracle(command, code, message, exitCode, caseId ? { caseId } : undefined);
const isRefusal = (result: CommandResult | Refusal): result is Refusal => "kind" in result;

export async function handleOracle(args: ParsedArgs, ctx: CliRuntimeContext): Promise<CommandResult> {
  const [, sub = "", target] = args.positionals, known = Object.hasOwn(SUBCOMMANDS, sub) ? SUBCOMMANDS[sub] : undefined, command = known ? `oracle ${sub}` : "oracle";
  const gate = checkGateInitiationWithDb(ctx), timeout = parseTimeoutFlag(args.flags.get("timeout"));
  if (!gate.allowed) return failOracle("oracle", "RECURSIVE_GATE_BLOCKED", gate.reason, 2);
  if (!timeout.ok) return failOracle(command, "INVALID_TIMEOUT", timeout.message, 2);
  if (!known) return failOracle(command, "INVALID_SUBCOMMAND", `Unsupported oracle subcommand "${sub}". Expected: plan | decide | arbitrate`, 2);
  if (!target) return failOracle(command, ...known.missing, 2);
  progressOf(args, ctx)(`Checking Oracle ${sub} prerequisites`);
  const result = await atDesk(args, ctx, (desk) => known.run({ args, desk, target, timeoutMinutes: timeout.minutes }));
  return isRefusal(result) ? showRefusal(command, result) : result;
}

async function atDesk<T>(args: ParsedArgs, ctx: CliRuntimeContext, work: (desk: Desk) => Promise<T>): Promise<T | Refusal> {
  const place = tryResolveRepoContext(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  if (!place.ok) return refuse("NOT_A_GIT_REPO", place.message);
  const desk = openDesk(ctx, place, { namedAuthor: stringFlag(args.flags, "from"), progress: progressOf(args, ctx) });
  try { return await work(desk); } finally { await desk.ledger.close(); }
}

async function runPlan({ args, desk, target, timeoutMinutes }: Call): Promise<CommandResult | Refusal> {
  const path = resolve(desk.ctx.cwd, target), request = { path, shownPath: target, note: stringFlag(args.flags, "note")?.trim() || null, force: boolFlag(args.flags, "force"), timeoutMinutes };
  for (;;) {
    const result = await reviewPlan(desk, request);
    if (result.kind === "refused") return result;
    if (result.kind !== "another_plan") return showPlanAnswer(result, { planPath: path, target, worktreePath: desk.worktreePath });
    desk.progress("This is no longer the same plan. Starting a full first review in a new case.");
  }
}

async function runDecide({ desk, target, timeoutMinutes }: Call): Promise<CommandResult | Refusal> {
  const result = await decide(desk, { path: resolve(desk.ctx.cwd, target), timeoutMinutes });
  return result.kind === "refused" ? result : showDecision(result);
}

function showDecision(result: Exclude<DecideResult, Refusal>): CommandResult {
  const { presence, route } = result, show = (exitCode: number, data: Record<string, unknown>, plainText: string): CommandResult => ({ exitCode, output: okOutput("oracle decide", { presence, route, ...data }).output, plainText });
  if (result.kind === "not_delegated") return show(3, { result: "ask_human", reason: result.reason }, `ask_human (presence=${presence}, route=${route})\n`);
  if (result.kind === "blocked") {
    const { caseId, matchedFiles, pep: { blockedBy, matchedRuleIds, reason, risk } } = result;
    const risks = risk.matches.length > 0 ? { risk: risk.tier, riskReasons: risk.reasons, riskMatches: risk.matches, matchedFiles } : {};
    return show(3, { caseId, route: "pep_blocked", result: "ESCALATE_HUMAN", blockedBy, matchedRuleIds, ...risks, reason }, `ESCALATE_HUMAN (pep_blocked: ${reason})\n`);
  }
  const { caseId, isDecided, conclusion: c, escalatedReason: reason, choice } = result, { pick } = choice, tag = familyTag(choice), question = isDecided ? null : ownerQuestionView(c);
  const { confidence, rationale, rollback_plan, compensation } = c;
  return show(isDecided ? 0 : 3, {
    caseId, result: isDecided ? "DECIDE" : "ESCALATE_HUMAN", ...(c.option_id && isDecided ? { option_id: c.option_id } : {}), ...(confidence ? { confidence } : {}), ...(rationale ? { rationale } : {}),
    ...(rollback_plan ? { rollback_plan } : {}), ...(compensation ? { compensation } : {}), ...(reason ? { reason } : {}), ...(question ? { askOwner: question } : {}), ...pickFields(pick),
  }, isDecided ? `DECIDE ${c.option_id} (${caseId}, ${pick.agent}/${pick.model}${tag})\nrollback_plan: ${rollback_plan ?? compensation?.summary ?? ""}\ncommit_trailer: OwlGate-Decision: ${caseId}\n`
    : `ESCALATE_HUMAN (${caseId}${tag})${reason ? ` — ${reason}` : ""}\n${question ? `${formatOwnerQuestion(question, nonEmptyString(c.summary))}\n` : ""}`);
}

async function runArbitrate({ desk, target, timeoutMinutes }: Call): Promise<CommandResult | Refusal> {
  if (!desk.ledger.exists()) return refuse("ARBITRATION_ERROR", `Review case "${target}" not found.`);
  desk.ledger.openForWork();
  await desk.ledger.stopOrphans();
  const result = await arbitrateByHand(desk, target, timeoutMinutes), { outcome, message, exitCode } = result;
  return outcome === "error" ? refuse("ARBITRATION_ERROR", message, exitCode) : { exitCode, output: okOutput("oracle arbitrate", { ...result }).output, plainText: `owlgate oracle arbitrate: ${outcome} — ${message}${arbitrationPublishNote(result)}\n` };
}

export async function handleV1Dispute(args: ParsedArgs, ctx: CliRuntimeContext): Promise<CommandResult> {
  const [, caseId, findingId] = args.positionals, reason = stringFlag(args.flags, "reason")?.trim();
  // A dispute can start Oracle arbitration, so it follows the same recursion guard as `oracle` (INV-07).
  const gate = checkGateInitiationWithDb(ctx);
  if (!gate.allowed) return failOracle("dispute", "RECURSIVE_GATE_BLOCKED", gate.reason, 2);
  if (!caseId || !findingId || !reason) return failOracle("dispute", "INVALID_DISPUTE_ARGS", "Usage: owlgate dispute <case_id> <finding_id> --reason <text> [--arbitrate]", 2);
  const result = await atDesk(args, ctx, (desk) => disputeFinding(desk, { caseId, findingId, reason, arbitrate: boolFlag(args.flags, "arbitrate") }));
  if (result.kind === "refused") return showRefusal("dispute", result);
  const { isForwarded, arbitration } = result, { output } = okOutput("dispute", { caseId, findingId, dispute: reason, forwardedToReviewer: isForwarded, ...(arbitration ? { arbitration } : { arbitrationTriggered: false }) });
  return { exitCode: arbitration?.exitCode ?? 0, output };
}

export function handleV1PauseResume(action: "pause" | "resume", ctx: CliRuntimeContext): CommandResult {
  const store = new SqliteV1Store(ctx.v1DbPath ?? defaultV1DbPath()), paused = action === "pause";
  try { store.setSetting("paused", paused ? "1" : "0"); } finally { store.close(); }
  return okOutput(action, { paused });
}
