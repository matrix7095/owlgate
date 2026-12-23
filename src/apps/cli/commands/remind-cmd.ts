import { trustedPlanRules, PLAN_UNAVAILABLE } from "../../shared/plan-evidence.js";
import { readProjectScope, scopeProblem } from "../../shared/project-scope.js";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CliOutput } from "../../../contracts/index.js";
import { installAgentSkill } from "../../../adapters/fs/agent-skill.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../../adapters/fs/path.js";
import { loadBundledL2Rules, loadPolicy } from "../../../adapters/fs/policy.js";
import { getMergeBase, resolveDefaultBranchAndTarget, resolveHeadSha, runGitRaw } from "../../../adapters/git/index.js";
import { readRemindDbState, type ActiveWorkerRoundRef } from "../../../adapters/sqlite/readonly.js";
import { defaultV1DbPath, resolveV1StateDir } from "../../../adapters/sqlite/store.js";
import {
  buildMissingPlanReminderText, buildSessionStartPrimerText, buildUnreviewedCommitsReminderText,
  formatHookRemindOutput, isOwlgateSpecPrompt, type GuidanceClient, type GuidanceEvent,
} from "../../../kernel/guidance.js";
import { listOrcaEnvHandles, resolveOrcaCallerHandle } from "../../../kernel/orca-handle.js";
import { decide, resolveOracleConfig, type ChangedFileStat } from "../../../kernel/policy.js";
import { isRunningCaseFresh, STARTUP_SUPPRESSION_WINDOW_MS } from "../../../kernel/review-loop.js";
import { assessRisk } from "../../../kernel/risk.js";
import { okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { isPlainRecord } from "../text-format.js";
import { resolveWorkerLivenessMaxAgeMs } from "./guidance-cmd.js";
import { collectRangeChangedFiles, resolveRepoContext, resolveReviewBaseDetails } from "./review-helpers.js";

const DEBOUNCE_TTL_MS = 24 * 60 * 60 * 1000;
interface RemindDebounceState { planReminded: Record<string, number>; reviewReminded: Record<string, number>; updatedAt: number; }

function parseHookStdin(stdinText: string | undefined) {
  if (!stdinText?.trim()) return {};
  try {
    const raw: unknown = JSON.parse(stdinText);
    if (!isPlainRecord(raw)) return {};
    const str = (...ks: string[]) => ks.map((k) => raw[k]).find((v): v is string => typeof v === "string" && v.trim().length > 0)?.trim();
    const cwd = str("cwd"), sessionId = str("session_id", "conversationId"), source = str("source")?.toLowerCase();
    const invocationNum = typeof raw["invocationNum"] === "number" && Number.isFinite(raw["invocationNum"]) ? raw["invocationNum"] : undefined;
    const promptText = typeof raw["prompt"] === "string" ? raw["prompt"] : typeof raw["lastUserInput"] === "string" ? raw["lastUserInput"] : undefined;
    return {
      ...(cwd ? { cwd } : {}), ...(sessionId ? { sessionId } : {}), ...(source ? { source } : {}),
      ...(invocationNum !== undefined ? { invocationNum } : {}), ...(promptText !== undefined ? { promptText } : {}),
    };
  } catch { return {}; }
}

function readTimestampRecord(raw: unknown): Record<string, number> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function readDebounceState(filePath: string): RemindDebounceState {
  const empty: RemindDebounceState = { planReminded: {}, reviewReminded: {}, updatedAt: 0 };
  if (!existsSync(filePath)) return empty;
  try {
    const p: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!isPlainRecord(p)) return empty;
    return {
      planReminded: readTimestampRecord(p["planReminded"]),
      reviewReminded: readTimestampRecord(p["reviewReminded"]),
      updatedAt: typeof p["updatedAt"] === "number" && Number.isFinite(p["updatedAt"]) ? p["updatedAt"] : 0,
    };
  } catch { return empty; }
}

function writeDebounceAtomic(filePath: string, state: RemindDebounceState, nowMs: number): void {
  try {
    const dir = join(filePath, "..");
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `.tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
    writeFileSync(tmp, JSON.stringify({ ...state, updatedAt: nowMs }), "utf8");
    renameSync(tmp, filePath);
    try {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (name.endsWith(".json") && p !== filePath && nowMs - statSync(p).mtimeMs > DEBOUNCE_TTL_MS) unlinkSync(p);
      }
    } catch {}
  } catch {}
}

// -z keeps names unquoted (non-ASCII, quotes, backslashes); -uall lists each untracked file, so a new
// folder of Markdown is matched as Markdown and not as "folder/". --no-optional-locks: never rewrite the index.
function collectDirtyPaths(repoRoot: string): string[] | null {
  try {
    const fields = runGitRaw(repoRoot, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all"]).split("\0");
    const out: string[] = [];
    for (let i = 0; i < fields.length; i += 1) {
      const entry = fields[i]!;
      if (entry.length < 4) continue;
      out.push(entry.slice(3));
      if (entry[0] === "R" || entry[0] === "C") i += 1; // the next field is the source path
    }
    return out;
  } catch { return null; }
}

function committedChanges(repoRoot: string, branch: string, headSha: string): readonly ChangedFileStat[] | null {
  try {
    const { targetRef, fallback } = resolveDefaultBranchAndTarget(repoRoot, branch);
    if (fallback) return null;
    // A feature branch at its base has no new work, even if HEAD has a parent.
    const base = targetRef === branch
      ? resolveReviewBaseDetails(repoRoot, headSha, undefined, branch).baseSha
      : getMergeBase(repoRoot, targetRef, headSha);
    return !base ? null : base === headSha ? [] : collectRangeChangedFiles(repoRoot, base, headSha);
  } catch { return null; }
}

function hasNonExemptChanges(repoRoot: string, files: readonly ChangedFileStat[], env?: Readonly<Record<string, string | undefined>>): boolean {
  if (!files.length) return false;
  const loaded = loadPolicy(repoRoot, env ? { env } : undefined);
  if (!loaded.ok) return true;
  const glob = new PicomatchGlobMatcher();
  let risk: "L0" | "L1" | "L2" = "L0";
  let riskAssessment: ReturnType<typeof assessRisk> | undefined;
  try { riskAssessment = assessRisk({ changedPaths: files.map((f) => f.path) }, loadBundledL2Rules(repoRoot), glob); risk = riskAssessment.tier; } catch {}
  return decide(loaded.policy, { event: "push", changedFiles: files, risk, ...(riskAssessment ? { riskAssessment } : {}), authorAgent: null, authorFamily: null, available: [], reviewState: null }, glob).action !== "skip";
}

export function handleRemind(
  args: ParsedArgs, ctx: CliRuntimeContext, nowMs = Date.now(),
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText: string } {
  const cRaw = stringFlag(args.flags, "client")?.trim().toLowerCase();
  const client: GuidanceClient = cRaw === "claude" || cRaw === "codex" || cRaw === "agy" || cRaw === "opencode" || cRaw === "pi" ? cRaw : cRaw === "antigravity" ? "agy" : "claude";
  const event: GuidanceEvent = stringFlag(args.flags, "event")?.trim().toLowerCase() === "turn_start" ? "turn_start" : "session_start";
  const empty = (reason: string, plainText = "{}\n") => ({ ...okOutput("remind", { client, event, emitted: false, reason }), plainText });
  const emit = (text: string, extra: Record<string, unknown>) => ({ ...okOutput("remind", { client, event, emitted: true, ...extra }), plainText: formatHookRemindOutput(client, event, text) });

  const suppressedPlain = client === "pi" ? `${JSON.stringify({ suppressed: true })}\n` : "{}\n";

  try {
    const env = ctx.env ?? process.env;
    if (env["OWLGATE_ACTIVE"] === "1") return empty("owlgate_active", suppressedPlain);
    const stdin = parseHookStdin(ctx.stdinText);
    if (client === "agy" && event === "turn_start" && stdin.invocationNum !== undefined && stdin.invocationNum !== 0) return empty("non_zero_invocation");
    if (isOwlgateSpecPrompt(stdin.promptText)) return empty("owlgate_spec_prompt", suppressedPlain);

    const dbPath = ctx.v1DbPath ?? defaultV1DbPath(), sessionDir = stdin.cwd ?? ctx.cwd;
    const isActiveWorker = (handles: readonly string[], known?: ActiveWorkerRoundRef | null): boolean =>
      [known, ...handles.map((h) => readRemindDbState(dbPath, { terminalHandle: h })?.activeWorkerRound)].some((r) => Boolean(
        r && isRunningCaseFresh(r.updatedAt || r.startedAt, nowMs, resolveWorkerLivenessMaxAgeMs([r.worktreePath, sessionDir], env)),
      ));
    const refreshSkill = () => installAgentSkill(client === "agy" ? "antigravity" : client, { env, ...(ctx.cliVersion ? { cliVersion: ctx.cliVersion } : {}) }, "outdated");

    let repoCtx: ReturnType<typeof resolveRepoContext>;
    try { repoCtx = resolveRepoContext(sessionDir); } catch {
      if (event === "session_start" && !isActiveWorker(listOrcaEnvHandles(env))) refreshSkill();
      return empty("not_git_repo");
    }
    const { repoRoot, worktreePath, repo, branch } = repoCtx;
    const callerHandle = resolveOrcaCallerHandle(env) ?? null;
    let headSha: string | null = null;
    if (event === "turn_start") {
      try { headSha = resolveHeadSha(repoRoot); } catch { /* An unborn branch may still have edits. */ }
    }
    const dbState = readRemindDbState(dbPath, { repo, branch, worktreePath, headSha, terminalHandle: callerHandle });
    const paused = dbState?.guidanceSetting === "0";
    const activeWorker = (!paused || event === "session_start") && isActiveWorker(listOrcaEnvHandles(env).filter((h) => h !== callerHandle), dbState?.activeWorkerRound);
    if (event === "session_start" && !activeWorker) refreshSkill();
    if (paused) return empty("guidance_disabled", client === "opencode" || client === "pi" ? `${JSON.stringify({ disabled: true })}\n` : "{}\n");
    if (activeWorker) return empty("active_worker_terminal", suppressedPlain);

    let confirmPlans = false;
    try { const pol = loadPolicy(repoRoot, { env }); confirmPlans = pol.ok && resolveOracleConfig(pol.policy).confirm_plans; } catch {}
    const CONFIRM_NOTE = "Plan confirmation is on (oracle.confirm_plans): before any edit, even a small one, write a plan, run `owlgate oracle plan`, show the owner the result and stop until the owner approves. When Oracle approves, `oracle plan` returns CONFIRM (exit 3): show the owner the plan and stop.";
    const debKey = createHash("sha256").update(`${stdin.sessionId ?? callerHandle ?? "default"}:${normalizeWorktreePath(repoRoot)}`).digest("hex").slice(0, 24);
    const debPath = join(resolveV1StateDir(ctx), "remind-state", `${debKey}.json`);
    if (event === "session_start") {
      const source = stdin.source ?? "startup";
      if (source === "startup" && isRunningCaseFresh(dbState?.latestRunningCaseUpdatedAt, nowMs, STARTUP_SUPPRESSION_WINDOW_MS)) return empty("running_case_startup_window");
      if (source === "compact") writeDebounceAtomic(debPath, { planReminded: {}, reviewReminded: {}, updatedAt: nowMs }, nowMs);
      let note = "";
      try {
        if (trustedPlanRules(repoRoot)) note = "\n- This project requires plan evidence on selected paths. Check `owlgate policy test --explain` and include the approved OwlGate-Plan trailer on each covered commit.";
      } catch { note = "\n- " + PLAN_UNAVAILABLE; }
      try {
        const scope = readProjectScope(repoRoot);
        if (scopeProblem(scope)) note += `\n- The Project Scope on the default branch ${scope.status === "invalid" ? "is invalid" : "cannot be read"} and is not used. \`owlgate doctor --json\` shows the reason in \`data.scope\`.`;
      } catch {}
      if (confirmPlans) note += `\n- ${CONFIRM_NOTE}`;
      return emit(buildSessionStartPrimerText() + note, { kind: "primer", source });
    }

    const debounce = readDebounceState(debPath), dirtyPaths = collectDirtyPaths(repoRoot);
    const reviewing = dbState?.runningReviewUpdatedAt && isRunningCaseFresh(
      dbState.runningReviewUpdatedAt, nowMs, resolveWorkerLivenessMaxAgeMs([repoRoot], env),
    );
    const covered = reviewing || (headSha && dbState?.latestReviewedSha === headSha);
    const committedFiles = covered ? [] : headSha ? committedChanges(repoRoot, branch, headSha) : null;
    const hasDirty = dirtyPaths && hasNonExemptChanges(repoRoot, dirtyPaths.map((p) => ({ path: p, added: 1, deleted: 0 })), env);
    const hasCommitted = committedFiles && hasNonExemptChanges(repoRoot, committedFiles, env);
    const branchKey = branch || "HEAD";
    const turnEmit = (text: string, extra: Record<string, unknown>) => emit(confirmPlans ? `${text}\n${CONFIRM_NOTE}` : text, { ...extra, confirmPlans });
    if ((hasDirty || hasCommitted) && !dbState?.approvedPlanCaseId && !debounce.planReminded[branchKey]) {
      debounce.planReminded[branchKey] = nowMs; writeDebounceAtomic(debPath, debounce, nowMs);
      return turnEmit(buildMissingPlanReminderText(branch), { kind: "missing_plan", branch });
    }
    if (headSha && hasCommitted && !debounce.reviewReminded[headSha]) {
      debounce.reviewReminded[headSha] = nowMs; writeDebounceAtomic(debPath, debounce, nowMs);
      return turnEmit(buildUnreviewedCommitsReminderText(branch, headSha.slice(0, 7)), { kind: "unreviewed_commits", headSha });
    }
    if (confirmPlans) return emit(CONFIRM_NOTE, { kind: "confirm_plans", branch });
    return empty(dirtyPaths === null || committedFiles === null ? "git_state_unknown" : "nothing_to_remind");
  } catch { return empty("error_fail_open"); }
}
