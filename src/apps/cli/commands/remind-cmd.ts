import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { CliOutput } from "../../../contracts/index.js";
import { PicomatchGlobMatcher } from "../../../adapters/fs/l2-rules.js";
import { normalizeWorktreePath } from "../../../adapters/fs/path.js";
import { loadBundledL2Rules, loadPolicy } from "../../../adapters/fs/policy.js";
import {
  parseRepoSlugFromUrl,
  resolveCurrentBranch,
  resolveDefaultBranch,
  resolveOriginUrl,
  resolvePrimaryRepoName,
  resolveRepoRoot,
  runGit,
} from "../../../adapters/git/index.js";
import { readRemindDbState } from "../../../adapters/sqlite/readonly.js";
import { defaultV1DbPath, defaultV1StateDir } from "../../../adapters/sqlite/store.js";
import {
  buildMissingPlanReminderText,
  buildSessionStartPrimerText,
  buildUnreviewedCommitsReminderText,
  formatHookRemindOutput,
  isOwlgateSpecPrompt,
  type GuidanceClient,
  type GuidanceEvent,
} from "../../../kernel/guidance.js";
import { decide, DEFAULT_REVIEW_CONFIG, resolveReviewConfig, type ChangedFileStat } from "../../../kernel/policy.js";
import {
  DEFAULT_WORKER_LIVENESS_MARGIN_MS,
  isRunningCaseFresh,
  STARTUP_SUPPRESSION_WINDOW_MS,
} from "../../../kernel/review-loop.js";
import { assessRisk } from "../../../kernel/risk.js";
import { okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { collectRangeChangedFiles, resolveReviewBaseDetails } from "./review-helpers.js";

const DEBOUNCE_TTL_MS = 24 * 60 * 60 * 1000;

interface RemindDebounceState {
  planReminded: Record<string, number>;
  reviewReminded: Record<string, number>;
  updatedAt: number;
}

interface ParsedHookStdin {
  readonly cwd?: string;
  readonly sessionId?: string;
  readonly source?: string;
  readonly invocationNum?: number;
  readonly promptText?: string;
}

function emptyRemindResult(client: GuidanceClient, event: GuidanceEvent, reason: string): {
  readonly exitCode: number;
  readonly output: CliOutput;
  readonly plainText: string;
} {
  const res = okOutput("remind", { client, event, emitted: false, reason });
  return { ...res, plainText: "{}\n" };
}

function parseClientFlag(raw: string | undefined): GuidanceClient | null {
  const v = raw?.trim().toLowerCase();
  if (v === "claude" || v === "codex" || v === "agy") return v;
  if (v === "antigravity") return "agy";
  return null;
}

function parseEventFlag(raw: string | undefined): GuidanceEvent | null {
  const v = raw?.trim().toLowerCase();
  if (v === "session_start" || v === "turn_start") return v;
  return null;
}

function parseHookStdin(stdinText: string | undefined): ParsedHookStdin {
  if (!stdinText?.trim()) return {};
  try {
    const raw = JSON.parse(stdinText) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const cwd = typeof raw["cwd"] === "string" && raw["cwd"].trim() ? raw["cwd"].trim() : undefined;
    const sessionId =
      typeof raw["session_id"] === "string" && raw["session_id"].trim()
        ? raw["session_id"].trim()
        : typeof raw["conversationId"] === "string" && raw["conversationId"].trim()
          ? raw["conversationId"].trim()
          : undefined;
    const source =
      typeof raw["source"] === "string" && raw["source"].trim()
        ? raw["source"].trim().toLowerCase()
        : undefined;
    const invocationNum =
      typeof raw["invocationNum"] === "number" && Number.isFinite(raw["invocationNum"])
        ? raw["invocationNum"]
        : undefined;
    const promptText =
      typeof raw["prompt"] === "string"
        ? raw["prompt"]
        : typeof raw["lastUserInput"] === "string"
          ? raw["lastUserInput"]
          : undefined;
    return {
      ...(cwd ? { cwd } : {}),
      ...(sessionId ? { sessionId } : {}),
      ...(source ? { source } : {}),
      ...(invocationNum !== undefined ? { invocationNum } : {}),
      ...(promptText !== undefined ? { promptText } : {}),
    };
  } catch {
    return {};
  }
}

function debounceFilePath(stateDir: string, sessionKey: string, repoRoot: string): string {
  const key = createHash("sha256")
    .update(`${sessionKey}:${normalizeWorktreePath(repoRoot)}`)
    .digest("hex")
    .slice(0, 24);
  return join(stateDir, "remind-state", `${key}.json`);
}

function readDebounceState(filePath: string): RemindDebounceState {
  const empty: RemindDebounceState = { planReminded: {}, reviewReminded: {}, updatedAt: 0 };
  if (!existsSync(filePath)) return empty;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<RemindDebounceState>;
    return {
      planReminded:
        parsed.planReminded && typeof parsed.planReminded === "object" ? { ...parsed.planReminded } : {},
      reviewReminded:
        parsed.reviewReminded && typeof parsed.reviewReminded === "object"
          ? { ...parsed.reviewReminded }
          : {},
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
    };
  } catch {
    // Treat corrupt debounce state as not debounced (fail-open).
    return empty;
  }
}

function writeDebounceStateAtomic(filePath: string, state: RemindDebounceState, nowMs: number): void {
  try {
    const dir = join(filePath, "..");
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `.tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
    writeFileSync(tmp, JSON.stringify({ ...state, updatedAt: nowMs }), "utf8");
    renameSync(tmp, filePath);

    // Opportunistically prune stale debounce files (>24h old).
    try {
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        const p = join(dir, name);
        if (p === filePath) continue;
        const st = statSync(p);
        if (nowMs - st.mtimeMs > DEBOUNCE_TTL_MS) {
          unlinkSync(p);
        }
      }
    } catch {
      // ignore prune failures
    }
  } catch {
    // ignore debounce write failures (fail-open)
  }
}

function collectDirtyPaths(repoRoot: string): string[] {
  try {
    const raw = runGit(repoRoot, ["status", "--porcelain"]);
    if (!raw) return [];
    const paths: string[] = [];
    for (const line of raw.split(/\r?\n/)) {
      if (line.length < 4) continue;
      let pathPart = line.slice(3).trim();
      const arrow = pathPart.indexOf(" -> ");
      if (arrow !== -1) pathPart = pathPart.slice(arrow + 4).trim();
      if (pathPart.startsWith('"') && pathPart.endsWith('"')) {
        pathPart = pathPart.slice(1, -1);
      }
      if (pathPart) paths.push(pathPart.replace(/\\/g, "/"));
    }
    return paths;
  } catch {
    return [];
  }
}

/**
 * Pure policy-based source classification: reuses existing `decide(...)` + `assessRisk(...)`
 * so exempt paths match `owlgate review` without opening a writable SQLite store.
 */
function hasNonExemptChanges(
  repoRoot: string,
  files: readonly ChangedFileStat[],
  env?: Readonly<Record<string, string | undefined>>,
): boolean {
  if (files.length === 0) return false;
  const loaded = loadPolicy(repoRoot, env ? { env } : undefined);
  if (!loaded.ok) return true;
  const glob = new PicomatchGlobMatcher();
  let riskTier: "L0" | "L1" | "L2" = "L0";
  try {
    const l2Rules = loadBundledL2Rules(repoRoot);
    riskTier = assessRisk({ changedPaths: files.map((f) => f.path) }, l2Rules, glob).tier;
  } catch {
    riskTier = "L0";
  }
  const decision = decide(
    loaded.policy,
    {
      event: "push",
      changedFiles: files,
      risk: riskTier,
      authorAgent: null,
      authorFamily: null,
      available: [],
      reviewState: null,
    },
    glob,
  );
  return decision.action !== "skip";
}

export function handleRemind(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
  nowMs = Date.now(),
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText: string } {
  const client = parseClientFlag(stringFlag(args.flags, "client")) ?? "claude";
  const event = parseEventFlag(stringFlag(args.flags, "event")) ?? "session_start";

  try {
    const env = ctx.env ?? process.env;
    // Defensive check (note: OWLGATE_ACTIVE is not set by worker-start; primary guards are terminal_handle & spec marker).
    if (env["OWLGATE_ACTIVE"] === "1") {
      return emptyRemindResult(client, event, "owlgate_active");
    }

    const stdin = parseHookStdin(ctx.stdinText);
    if (client === "agy" && event === "turn_start" && stdin.invocationNum !== undefined && stdin.invocationNum !== 0) {
      return emptyRemindResult(client, event, "non_zero_invocation");
    }

    if (event === "turn_start" && isOwlgateSpecPrompt(stdin.promptText)) {
      return emptyRemindResult(client, event, "owlgate_spec_prompt");
    }

    const effectiveCwd = stdin.cwd ?? ctx.cwd;
    let repoRoot: string;
    try {
      repoRoot = resolveRepoRoot(effectiveCwd);
    } catch {
      return emptyRemindResult(client, event, "not_git_repo");
    }

    const worktreePath = normalizeWorktreePath(repoRoot);
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
    const branch = resolveCurrentBranch(repoRoot);
    const terminalHandle = env["ORCA_TERMINAL_HANDLE"]?.trim() || null;
    const dbPath = ctx.v1DbPath ?? defaultV1DbPath();
    const stateDir = ctx.stateDir ?? defaultV1StateDir();

    const dbState = readRemindDbState(dbPath, {
      repo,
      branch,
      worktreePath,
      terminalHandle,
    });

    // When DB does not exist yet (dbState === null), guidance defaults to enabled ('1').
    if (dbState?.guidanceSetting === "0") {
      return emptyRemindResult(client, event, "guidance_disabled");
    }

    const loadedPolicy = loadPolicy(repoRoot, env ? { env } : undefined);
    const timeoutMin = loadedPolicy.ok
      ? resolveReviewConfig(loadedPolicy.policy).timeout_minutes
      : DEFAULT_REVIEW_CONFIG.timeout_minutes;
    const workerMaxAgeMs = timeoutMin * 60_000 + DEFAULT_WORKER_LIVENESS_MARGIN_MS;

    // Guard 1: silence active OwlGate worker terminal (bounded by staleness window).
    if (dbState?.activeWorkerRound) {
      const refTs = dbState.activeWorkerRound.updatedAt || dbState.activeWorkerRound.startedAt;
      if (isRunningCaseFresh(refTs, nowMs, workerMaxAgeMs)) {
        return emptyRemindResult(client, event, "active_worker_terminal");
      }
    }

    const sessionKey = stdin.sessionId ?? terminalHandle ?? "default";
    const debPath = debounceFilePath(stateDir, sessionKey, repoRoot);

    if (event === "session_start") {
      const source = stdin.source ?? "startup";
      // Guard 3: only suppress fresh worker startups (<=120s), NEVER suppress post-compaction or resume.
      if (
        source === "startup" &&
        isRunningCaseFresh(dbState?.latestRunningCaseUpdatedAt, nowMs, STARTUP_SUPPRESSION_WINDOW_MS)
      ) {
        return emptyRemindResult(client, event, "running_case_startup_window");
      }
      if (source === "compact") {
        writeDebounceStateAtomic(debPath, { planReminded: {}, reviewReminded: {}, updatedAt: nowMs }, nowMs);
      }
      const primer = buildSessionStartPrimerText();
      const plainText = formatHookRemindOutput(client, event, primer);
      const res = okOutput("remind", { client, event, emitted: true, kind: "primer", source });
      return { ...res, plainText };
    }

    // event === "turn_start"
    const debounce = readDebounceState(debPath);
    const defaultBranch = resolveDefaultBranch(repoRoot, branch);
    const isNonDefaultBranch = Boolean(branch && branch !== "HEAD" && branch !== defaultBranch);

    const dirtyPaths = collectDirtyPaths(repoRoot);
    const dirtyStats: ChangedFileStat[] = dirtyPaths.map((p) => ({ path: p, added: 1, deleted: 0 }));

    let headSha: string | null = null;
    try {
      headSha = runGit(repoRoot, ["rev-parse", "HEAD"]);
    } catch {
      headSha = null;
    }

    let committedFiles: readonly ChangedFileStat[] = [];
    if (headSha) {
      try {
        const base = resolveReviewBaseDetails(repoRoot, headSha, undefined, branch);
        if (base.baseSha && base.baseSha !== headSha) {
          committedFiles = collectRangeChangedFiles(repoRoot, base.baseSha, headSha);
        }
      } catch {
        committedFiles = [];
      }
    }

    const hasDirtySource = hasNonExemptChanges(repoRoot, dirtyStats, env);
    const hasCommittedSource = hasNonExemptChanges(repoRoot, committedFiles, env);
    const hasAnyChanges = dirtyPaths.length > 0 || committedFiles.length > 0;
    const shouldRemindMissingPlan = hasAnyChanges
      ? hasDirtySource || hasCommittedSource
      : isNonDefaultBranch;
    const branchKey = branch || "HEAD";

    // Reminder 1: missing approved Oracle plan on active branch / dirty source work.
    if (
      shouldRemindMissingPlan &&
      !dbState?.approvedPlanCaseId &&
      !debounce.planReminded[branchKey]
    ) {
      debounce.planReminded[branchKey] = nowMs;
      writeDebounceStateAtomic(debPath, debounce, nowMs);
      const text = buildMissingPlanReminderText(branch);
      const plainText = formatHookRemindOutput(client, event, text);
      const res = okOutput("remind", { client, event, emitted: true, kind: "missing_plan", branch });
      return { ...res, plainText };
    }

    // Reminder 2: unreviewed committed source changes on HEAD.
    if (
      headSha &&
      hasCommittedSource &&
      dbState?.latestReviewedSha !== headSha &&
      !debounce.reviewReminded[headSha]
    ) {
      debounce.reviewReminded[headSha] = nowMs;
      writeDebounceStateAtomic(debPath, debounce, nowMs);
      const text = buildUnreviewedCommitsReminderText(branch, headSha.slice(0, 7));
      const plainText = formatHookRemindOutput(client, event, text);
      const res = okOutput("remind", { client, event, emitted: true, kind: "unreviewed_commits", headSha });
      return { ...res, plainText };
    }

    return emptyRemindResult(client, event, "nothing_to_remind");
  } catch {
    return emptyRemindResult(client, event, "error_fail_open");
  }
}
