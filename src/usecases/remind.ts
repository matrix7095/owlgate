import { createHash } from "node:crypto";
import { join } from "node:path";
import { installAgentSkill, reminderRule } from "../adapters/fs/agent-skill.js";
import { PicomatchGlobMatcher } from "../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../adapters/fs/path.js";
import { loadBundledL2Rules, loadPolicy } from "../adapters/fs/policy.js";
import { NOTHING_REMINDED, readRemindState, writeRemindState } from "../adapters/fs/remind-state.js";
import { collectRangeChangedFiles, getMergeBase, listDirtyPaths, resolveDefaultBranchAndTarget, resolveHeadSha, tryRunGit } from "../adapters/git/index.js";
import { readRemindDbState, type ActiveWorkerRoundRef, type RemindDbState } from "../adapters/sqlite/readonly.js";
import { defaultV1DbPath, resolveV1StateDir } from "../adapters/sqlite/paths.js";
import { buildMissingPlanReminderText, buildUnreviewedCommitsReminderText, isOwlgateSpecPrompt } from "../kernel/guidance-text.js";
import { type GuidanceClient, type GuidanceEvent } from "../kernel/guidance-types.js";
import type { HookInput } from "../kernel/hook-input.js";
import { listOrcaEnvHandles, resolveOrcaCallerHandle } from "../kernel/orca-handle.js";
import { decide, resolveOracleConfig, type ChangedFileStat } from "../kernel/policy.js";
import { isRunningCaseFresh, STARTUP_SUPPRESSION_WINDOW_MS } from "../kernel/review-loop.js";
import { assessRisk } from "../kernel/risk.js";
import { resolveReviewBaseDetails } from "./evidence/base.js";
import { PLAN_UNAVAILABLE, trustedPlanRules } from "./evidence/plan-gate.js";
import { readProjectScope, scopeProblem } from "./evidence/project-scope.js";
import { resolveRepoContext, type RepoContext } from "./repo.js";
import type { RuntimeContext } from "./runtime.js";
import { resolveWorkerLivenessMaxAgeMs } from "./start-guard.js";

/**
 * What an agent is told at the start of a session or of a turn. This runs inside another program's hook, so it reads only, and stays silent when
 * anything fails.
 */
export interface RemindRequest { readonly client: GuidanceClient; readonly event: GuidanceEvent; readonly input: HookInput }
/** `mute` tells a plugin that keeps running to stop asking: for this session, or while the reminders are switched off. */
export type Reminder =
  | { readonly text: string; readonly about: Record<string, unknown> }
  | { readonly text: null; readonly reason: string; readonly mute?: "suppressed" | "disabled" };
type Env = Readonly<Record<string, string | undefined>>;
interface Hook extends RemindRequest { readonly ctx: RuntimeContext; readonly env: Env; readonly dir: string; readonly nowMs: number }
interface Session extends Hook { readonly repo: RepoContext; readonly headSha: string | null; readonly db: RemindDbState | null; readonly mustConfirmPlans: boolean; readonly statePath: string }

const silent = (reason: string, mute?: "suppressed" | "disabled"): Reminder => ({ text: null, reason, ...(mute ? { mute } : {}) });

export function remind(request: RemindRequest, ctx: RuntimeContext, nowMs = Date.now()): Reminder {
  try { return chooseReminder({ ...request, ctx, env: ctx.env ?? process.env, dir: request.input.cwd ?? ctx.cwd, nowMs }); } catch { return silent("error_fail_open"); }
}

function chooseReminder(hook: Hook): Reminder {
  const { client, event, env, input, ctx } = hook, { invocationNum } = input, isStart = event === "session_start";
  if (env["OWLGATE_ACTIVE"] === "1") return silent("owlgate_active", "suppressed");
  if (client === "agy" && !isStart && invocationNum !== undefined && invocationNum !== 0) return silent("non_zero_invocation");
  if (isOwlgateSpecPrompt(input.promptText)) return silent("owlgate_spec_prompt", "suppressed");
  const repo = findRepo(hook.dir);
  if (!repo) {
    if (isStart && !isWorker(hook, listOrcaEnvHandles(env))) refreshSkill(hook);
    return silent("not_git_repo");
  }
  const caller = resolveOrcaCallerHandle(env) ?? null, headSha = isStart ? null : findHead(repo.repoRoot);
  const db = readRemindDbState(ctx.v1DbPath ?? defaultV1DbPath(), { ...repo, headSha, terminalHandle: caller }), isOff = db?.guidanceSetting === "0";
  const isInWorker = (!isOff || isStart) && isWorker(hook, listOrcaEnvHandles(env).filter((h) => h !== caller), db?.activeWorkerRound);
  if (isStart && !isInWorker) refreshSkill(hook);
  if (isOff) return silent("guidance_disabled", "disabled");
  if (isInWorker) return silent("active_worker_terminal", "suppressed");
  const session = { ...hook, repo, headSha, db, mustConfirmPlans: mustConfirmPlans(repo.repoRoot, env), statePath: stateFile(hook, repo.repoRoot, caller) };
  return isStart ? greet(session) : remindOfTurn(session);
}

const findRepo = (dir: string): RepoContext | null => { try { return resolveRepoContext(dir); } catch { return null; } };
/** Null on a branch without commits, which may still have edits. */
const findHead = (repoRoot: string): string | null => { try { return resolveHeadSha(repoRoot); } catch { return null; } };
const refreshSkill = ({ client, env, ctx: { cliVersion } }: Hook) => installAgentSkill(client === "agy" ? "antigravity" : client, { env, ...(cliVersion ? { cliVersion } : {}) }, "outdated");

/** A worker of OwlGate has its own instructions, so it gets no reminders. */
function isWorker({ ctx, env, dir, nowMs }: Hook, handles: readonly string[], known?: ActiveWorkerRoundRef | null): boolean {
  const dbPath = ctx.v1DbPath ?? defaultV1DbPath(), rounds = [known, ...handles.map((terminalHandle) => readRemindDbState(dbPath, { terminalHandle })?.activeWorkerRound)];
  return rounds.some((r) => r && isRunningCaseFresh(r.updatedAt || r.startedAt, nowMs, resolveWorkerLivenessMaxAgeMs([r.worktreePath, dir], env)));
}

function mustConfirmPlans(repoRoot: string, env: Env): boolean {
  try { const loaded = loadPolicy(repoRoot, { env }); return loaded.ok && resolveOracleConfig(loaded.policy).confirm_plans; } catch { return false; }
}

function stateFile({ ctx, input }: Hook, repoRoot: string, caller: string | null): string {
  const session = `${input.sessionId ?? caller ?? "default"}:${normalizeWorktreePath(repoRoot)}`;
  return join(resolveV1StateDir(ctx), "remind-state", `${createHash("sha256").update(session).digest("hex").slice(0, 24)}.json`);
}

function greet({ client, input: { source = "startup", sessionId }, repo: { repoRoot }, db, mustConfirmPlans, statePath, nowMs }: Session): Reminder {
  if (source === "startup" && isRunningCaseFresh(db?.latestRunningCaseUpdatedAt, nowMs, STARTUP_SUPPRESSION_WINDOW_MS)) return silent("running_case_startup_window");
  const covered = tryRunGit(repoRoot, ["config", "--get", `owlgate.${client}.instructions`]);
  const rules = [];
  if (!mustConfirmPlans && covered !== "plan" && covered !== "both") rules.push(reminderRule("plan"));
  if (covered !== "review" && covered !== "both") rules.push(reminderRule("review"));
  if (rules.length) rules.push(reminderRule("delegation"));
  const reset = source === "compact" || source === "clear";
  const prior = reset ? NOTHING_REMINDED : readRemindState(statePath);
  const primer = createHash("sha256").update(JSON.stringify([client, rules])).digest("hex");
  const resumed = Boolean(sessionId && source === "resume" && prior.primer === primer);
  if (reset || (sessionId && !resumed)) writeRemindState(statePath, { ...prior, primer }, nowMs);

  // A resumed session may have the same instructions but different policy or scope.
  const notes = [...(resumed ? [] : rules), planRulesNote(repoRoot), scopeNote(repoRoot), mustConfirmPlans ? reminderRule("confirm") : null].filter((note) => note !== null);
  if (!notes.length) return silent("nothing_to_remind");
  return { text: ["[OwlGate Workflow Reminder]", ...notes.map((note) => `- ${note}`)].join("\n"), about: { kind: "primer", source } };
}

function planRulesNote(repoRoot: string): string | null {
  try { return trustedPlanRules(repoRoot) ? "This project requires plan evidence on selected paths. Check `owlgate policy test --explain` and include the approved OwlGate-Plan trailer on each covered commit." : null; } catch { return PLAN_UNAVAILABLE; }
}

function scopeNote(repoRoot: string): string | null {
  try {
    const scope = readProjectScope(repoRoot);
    return scopeProblem(scope) ? `The Project Scope on the default branch ${scope.status === "invalid" ? "is invalid" : "cannot be read"} and is not used. \`owlgate doctor --json\` shows the reason in \`data.scope\`.` : null;
  } catch { return null; }
}

/** One reminder at most, and each of them once per session. */
function remindOfTurn(session: Session): Reminder {
  const { repo: { repoRoot, branch }, env, headSha, db, mustConfirmPlans, statePath, nowMs } = session, reminded = readRemindState(statePath), branchKey = branch || "HEAD";
  const edited = listDirtyPaths(repoRoot), committed = isReviewed(session) ? [] : headSha ? listCommittedChanges(repoRoot, branch, headSha) : null;
  const hasEdits = needsGate(repoRoot, edited?.map((path) => ({ path, added: 1, deleted: 0 })), env), hasCommits = needsGate(repoRoot, committed, env);
  const withNote = (text: string) => (mustConfirmPlans ? `${text}\n${reminderRule("confirm")}` : text);
  if ((hasEdits || hasCommits) && !db?.approvedPlanCaseId && !reminded.planReminded[branchKey]) {
    writeRemindState(statePath, { ...reminded, planReminded: { ...reminded.planReminded, [branchKey]: nowMs } }, nowMs);
    return { text: withNote(buildMissingPlanReminderText(branch)), about: { kind: "missing_plan", branch, confirmPlans: mustConfirmPlans } };
  }
  if (headSha && hasCommits && !reminded.reviewReminded[headSha]) {
    writeRemindState(statePath, { ...reminded, reviewReminded: { ...reminded.reviewReminded, [headSha]: nowMs } }, nowMs);
    return { text: withNote(buildUnreviewedCommitsReminderText(branch, headSha.slice(0, 7))), about: { kind: "unreviewed_commits", headSha, confirmPlans: mustConfirmPlans } };
  }
  if (mustConfirmPlans) return { text: reminderRule("confirm"), about: { kind: "confirm_plans", branch } };
  return silent(edited === null || committed === null ? "git_state_unknown" : "nothing_to_remind");
}

/** True when a review has read this commit, or is reading it now. */
function isReviewed({ db, headSha, repo, env, nowMs }: Session): boolean {
  const running = db?.runningReviewUpdatedAt;
  return Boolean((running && isRunningCaseFresh(running, nowMs, resolveWorkerLivenessMaxAgeMs([repo.repoRoot], env))) || (headSha && db?.latestReviewedSha === headSha));
}

function listCommittedChanges(repoRoot: string, branch: string, headSha: string): readonly ChangedFileStat[] | null {
  try {
    const { targetRef, fallback } = resolveDefaultBranchAndTarget(repoRoot, branch);
    if (fallback) return null;
    // A feature branch at its base has no new work, even if HEAD has a parent.
    const base = targetRef === branch ? resolveReviewBaseDetails(repoRoot, headSha, undefined, branch).baseSha : getMergeBase(repoRoot, targetRef, headSha);
    return !base ? null : base === headSha ? [] : collectRangeChangedFiles(repoRoot, base, headSha);
  } catch { return null; }
}

/** False for a change that the policy lets through without a review. */
function needsGate(repoRoot: string, files: readonly ChangedFileStat[] | null | undefined, env: Env): boolean {
  if (!files?.length) return false;
  const loaded = loadPolicy(repoRoot, { env });
  if (!loaded.ok) return true;
  const glob = new PicomatchGlobMatcher(), risk = tryAssess(repoRoot, files, glob);
  const input = { event: "push", changedFiles: files, risk: risk?.tier ?? "L0", ...(risk ? { riskAssessment: risk } : {}), authorAgent: null, authorFamily: null, available: [], reviewState: null } as const;
  return decide(loaded.policy, input, glob).action !== "skip";
}

function tryAssess(repoRoot: string, files: readonly ChangedFileStat[], glob: PicomatchGlobMatcher) {
  try { return assessRisk({ changedPaths: files.map((f) => f.path) }, loadBundledL2Rules(repoRoot), glob); } catch { return null; }
}
