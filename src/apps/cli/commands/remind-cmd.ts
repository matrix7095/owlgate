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
import { decide, type ChangedFileStat } from "../../../kernel/policy.js";
import {
  isRunningCaseFresh,
  STARTUP_SUPPRESSION_WINDOW_MS,
} from "../../../kernel/review-loop.js";
import { assessRisk } from "../../../kernel/risk.js";
import { okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { resolveWorkerLivenessMaxAgeMs } from "./guidance-cmd.js";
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

function emptyRemindResult(
  client: GuidanceClient,
  event: GuidanceEvent,
  reason: string,
  plainText = "{}\n",
) {
  return { ...okOutput("remind", { client, event, emitted: false, reason }), plainText };
}

function emitRemindResult(
  client: GuidanceClient,
  event: GuidanceEvent,
  text: string,
  extra: Record<string, unknown>,
) {
  return {
    ...okOutput("remind", { client, event, emitted: true, ...extra }),
    plainText: formatHookRemindOutput(client, event, text),
  };
}

function parseClientFlag(raw: string | undefined): GuidanceClient | null {
  const v = raw?.trim().toLowerCase();
  return v === "claude" || v === "codex" || v === "agy" || v === "opencode" ? v : v === "antigravity" ? "agy" : null;
}

function parseEventFlag(raw: string | undefined): GuidanceEvent | null {
  const v = raw?.trim().toLowerCase();
  return v === "session_start" || v === "turn_start" ? v : null;
}

function parseHookStdin(stdinText: string | undefined): ParsedHookStdin {
  if (!stdinText?.trim()) return {};
  try {
    const raw = JSON.parse(stdinText) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const str = (...keys: string[]) => {
      for (const k of keys) {
        if (typeof raw[k] === "string" && (raw[k] as string).trim()) return (raw[k] as string).trim();
      }
      return undefined;
    };
    const cwd = str("cwd");
    const sessionId = str("session_id", "conversationId");
    const source = str("source")?.toLowerCase();
    const inv = raw["invocationNum"];
    const invocationNum = typeof inv === "number" && Number.isFinite(inv) ? inv : undefined;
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
    const p = JSON.parse(readFileSync(filePath, "utf8")) as Partial<RemindDebounceState>;
    return {
      planReminded: p.planReminded && typeof p.planReminded === "object" ? { ...p.planReminded } : {},
      reviewReminded: p.reviewReminded && typeof p.reviewReminded === "object" ? { ...p.reviewReminded } : {},
      updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : 0,
    };
  } catch {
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
    try {
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        const p = join(dir, name);
        if (p !== filePath && nowMs - statSync(p).mtimeMs > DEBOUNCE_TTL_MS) unlinkSync(p);
      }
    } catch {
    }
  } catch {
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
      if (pathPart.startsWith('"') && pathPart.endsWith('"')) pathPart = pathPart.slice(1, -1);
      if (pathPart) paths.push(pathPart.replace(/\\/g, "/"));
    }
    return paths;
  } catch {
    return [];
  }
}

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
    riskTier = assessRisk({ changedPaths: files.map((f) => f.path) }, loadBundledL2Rules(repoRoot), glob).tier;
  } catch {
  }
  return (
    decide(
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
    ).action !== "skip"
  );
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
    if (env["OWLGATE_ACTIVE"] === "1") return emptyRemindResult(client, event, "owlgate_active");

    const stdin = parseHookStdin(ctx.stdinText);
    if (client === "agy" && event === "turn_start" && stdin.invocationNum !== undefined && stdin.invocationNum !== 0) {
      return emptyRemindResult(client, event, "non_zero_invocation");
    }
    if (isOwlgateSpecPrompt(stdin.promptText)) {
      return emptyRemindResult(client, event, "owlgate_spec_prompt");
    }

    let repoRoot: string;
    try {
      repoRoot = resolveRepoRoot(stdin.cwd ?? ctx.cwd);
    } catch {
      return emptyRemindResult(client, event, "not_git_repo");
    }

    const worktreePath = normalizeWorktreePath(repoRoot);
    const repo = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
    const branch = resolveCurrentBranch(repoRoot);
    const terminalHandle = env["ORCA_TERMINAL_HANDLE"]?.trim() || null;
    const dbState = readRemindDbState(ctx.v1DbPath ?? defaultV1DbPath(), {
      repo,
      branch,
      worktreePath,
      terminalHandle,
    });
    if (dbState?.guidanceSetting === "0") {
      return emptyRemindResult(
        client,
        event,
        "guidance_disabled",
        client === "opencode" ? `${JSON.stringify({ disabled: true })}\n` : "{}\n",
      );
    }

    if (dbState?.activeWorkerRound) {
      const refTs = dbState.activeWorkerRound.updatedAt || dbState.activeWorkerRound.startedAt;
      const maxAgeMs = resolveWorkerLivenessMaxAgeMs([dbState.activeWorkerRound.worktreePath, repoRoot], env);
      if (isRunningCaseFresh(refTs, nowMs, maxAgeMs)) {
        return emptyRemindResult(client, event, "active_worker_terminal");
      }
    }

    const debPath = debounceFilePath(
      ctx.stateDir ?? defaultV1StateDir(),
      stdin.sessionId ?? terminalHandle ?? "default",
      repoRoot,
    );
    if (event === "session_start") {
      const source = stdin.source ?? "startup";
      if (
        source === "startup" &&
        isRunningCaseFresh(dbState?.latestRunningCaseUpdatedAt, nowMs, STARTUP_SUPPRESSION_WINDOW_MS)
      ) {
        return emptyRemindResult(client, event, "running_case_startup_window");
      }
      if (source === "compact") {
        writeDebounceStateAtomic(debPath, { planReminded: {}, reviewReminded: {}, updatedAt: nowMs }, nowMs);
      }
      return emitRemindResult(client, event, buildSessionStartPrimerText(), { kind: "primer", source });
    }

    const debounce = readDebounceState(debPath);
    const defaultBranch = resolveDefaultBranch(repoRoot, branch);
    const isNonDefaultBranch = Boolean(branch && branch !== "HEAD" && branch !== defaultBranch);
    const dirtyPaths = collectDirtyPaths(repoRoot);
    let headSha: string | null = null;
    try {
      headSha = runGit(repoRoot, ["rev-parse", "HEAD"]);
    } catch {
    }
    let committedFiles: readonly ChangedFileStat[] = [];
    if (headSha) {
      try {
        const base = resolveReviewBaseDetails(repoRoot, headSha, undefined, branch);
        if (base.baseSha && base.baseSha !== headSha) {
          committedFiles = collectRangeChangedFiles(repoRoot, base.baseSha, headSha);
        }
      } catch {
      }
    }

    const dirtyStats = dirtyPaths.map((p) => ({ path: p, added: 1, deleted: 0 }));
    const hasDirtySource = hasNonExemptChanges(repoRoot, dirtyStats, env);
    const hasCommittedSource = hasNonExemptChanges(repoRoot, committedFiles, env);
    const shouldRemindMissingPlan =
      dirtyPaths.length > 0 || committedFiles.length > 0 ? hasDirtySource || hasCommittedSource : isNonDefaultBranch;
    const branchKey = branch || "HEAD";

    if (shouldRemindMissingPlan && !dbState?.approvedPlanCaseId && !debounce.planReminded[branchKey]) {
      debounce.planReminded[branchKey] = nowMs;
      writeDebounceStateAtomic(debPath, debounce, nowMs);
      return emitRemindResult(client, event, buildMissingPlanReminderText(branch), { kind: "missing_plan", branch });
    }
    if (headSha && hasCommittedSource && dbState?.latestReviewedSha !== headSha && !debounce.reviewReminded[headSha]) {
      debounce.reviewReminded[headSha] = nowMs;
      writeDebounceStateAtomic(debPath, debounce, nowMs);
      return emitRemindResult(client, event, buildUnreviewedCommitsReminderText(branch, headSha.slice(0, 7)), {
        kind: "unreviewed_commits",
        headSha,
      });
    }
    return emptyRemindResult(client, event, "nothing_to_remind");
  } catch {
    return emptyRemindResult(client, event, "error_fail_open");
  }
}
