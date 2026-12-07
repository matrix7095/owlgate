import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export interface ReleaseCheckEntry {
  readonly name?: string;
  readonly status?: string;
  readonly conclusion?: string | null;
  readonly state?: string;
}

export interface ReleasePullRequestInfo {
  readonly number: number;
  readonly headRefOid: string;
  readonly updatedAt: string;
  readonly mergeable: string;
  readonly isDraft: boolean;
  readonly statusCheckRollup: readonly ReleaseCheckEntry[];
}

export interface QuietWindowInput {
  readonly pr: ReleasePullRequestInfo | null;
  readonly mainHeadCommitAt: string | null;
  readonly activeReleaseRuns: number;
  readonly quietMinutes: number;
  readonly nowMs: number;
}

export type QuietWindowDecision =
  | { readonly shouldMerge: true; readonly reason: string; readonly prNumber: number; readonly headRefOid: string }
  | { readonly shouldMerge: false; readonly code: string; readonly reason: string };

const FAILING_STATES = new Set([
  "FAILURE",
  "ERROR",
  "TIMED_OUT",
  "CANCELLED",
  "ACTION_REQUIRED",
  "STARTUP_FAILURE",
  "STALE",
]);

const PENDING_STATES = new Set([
  "PENDING",
  "IN_PROGRESS",
  "QUEUED",
  "WAITING",
  "REQUESTED",
  "EXPECTED",
]);

function normalizeState(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

export function evaluateQuietWindowMerge(input: QuietWindowInput): QuietWindowDecision {
  if (!input.pr) {
    return { shouldMerge: false, code: "NO_RELEASE_PR", reason: "No open release PR found." };
  }
  if (input.pr.isDraft) {
    return { shouldMerge: false, code: "PR_DRAFT", reason: `Release PR #${input.pr.number} is a draft.` };
  }
  if (input.activeReleaseRuns > 0) {
    return {
      shouldMerge: false,
      code: "RELEASE_WORKFLOW_ACTIVE",
      reason: `${input.activeReleaseRuns} active Release workflow run(s) still running.`,
    };
  }
  if (normalizeState(input.pr.mergeable) !== "MERGEABLE") {
    return {
      shouldMerge: false,
      code: "NOT_MERGEABLE",
      reason: `Release PR #${input.pr.number} mergeable state is "${input.pr.mergeable}".`,
    };
  }

  for (const check of input.pr.statusCheckRollup) {
    const conclusion = normalizeState(check.conclusion);
    const status = normalizeState(check.status);
    const state = normalizeState(check.state);
    if (FAILING_STATES.has(conclusion) || FAILING_STATES.has(state)) {
      return {
        shouldMerge: false,
        code: "CHECK_FAILED",
        reason: `Check "${check.name ?? "unknown"}" failed (${conclusion || state}).`,
      };
    }
    if (PENDING_STATES.has(status) || PENDING_STATES.has(state)) {
      return {
        shouldMerge: false,
        code: "CHECK_PENDING",
        reason: `Check "${check.name ?? "unknown"}" is still pending (${status || state}).`,
      };
    }
  }

  const quietMs = Math.max(1, input.quietMinutes) * 60_000;
  const prUpdatedMs = Date.parse(input.pr.updatedAt);
  if (!Number.isFinite(prUpdatedMs)) {
    return { shouldMerge: false, code: "INVALID_PR_TIMESTAMP", reason: "Invalid release PR updatedAt timestamp." };
  }
  const prIdleMs = input.nowMs - prUpdatedMs;
  if (prIdleMs < quietMs) {
    const remainMin = Math.ceil((quietMs - prIdleMs) / 60_000);
    return {
      shouldMerge: false,
      code: "PR_QUIET_WINDOW_ACTIVE",
      reason: `Release PR #${input.pr.number} updated recently; waiting ${remainMin}m more.`,
    };
  }

  if (input.mainHeadCommitAt) {
    const mainCommitMs = Date.parse(input.mainHeadCommitAt);
    if (!Number.isFinite(mainCommitMs)) {
      return { shouldMerge: false, code: "INVALID_MAIN_TIMESTAMP", reason: "Invalid main head commit timestamp." };
    }
    const mainIdleMs = input.nowMs - mainCommitMs;
    if (mainIdleMs < quietMs) {
      const remainMin = Math.ceil((quietMs - mainIdleMs) / 60_000);
      return {
        shouldMerge: false,
        code: "MAIN_QUIET_WINDOW_ACTIVE",
        reason: `Default branch main received a commit recently; waiting ${remainMin}m more.`,
      };
    }
  }

  return {
    shouldMerge: true,
    reason: `Release PR #${input.pr.number} passed quiet window (${input.quietMinutes}m) and checks.`,
    prNumber: input.pr.number,
    headRefOid: input.pr.headRefOid,
  };
}

function ghJson<T>(args: readonly string[]): T {
  const out = execFileSync("gh", [...args], { encoding: "utf8" });
  return JSON.parse(out) as T;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const quietMinutes = Number.parseInt(process.env["RELEASE_QUIET_MINUTES"] ?? "20", 10) || 20;
  const currentRunId = Number.parseInt(process.env["GITHUB_RUN_ID"] ?? "0", 10) || 0;
  const prs = ghJson<ReleasePullRequestInfo[]>([
    "pr",
    "list",
    "--head",
    "changeset-release/main",
    "--base",
    "main",
    "--state",
    "open",
    "--json",
    "number,headRefOid,updatedAt,mergeable,isDraft,statusCheckRollup",
  ]);
  const pr = prs[0] ?? null;
  let mainHeadCommitAt: string | null = null;
  let activeReleaseRuns = 0;

  if (pr) {
    const repo = process.env["GITHUB_REPOSITORY"];
    if (repo) {
      const headCommit = ghJson<{ commit?: { committer?: { date?: string } } }>([
        "api",
        `repos/${repo}/commits/main`,
      ]);
      mainHeadCommitAt = headCommit.commit?.committer?.date ?? null;
      const runs = ghJson<{ workflow_runs?: Array<{ id?: number; status?: string; event?: string }> }>([
        "api",
        `repos/${repo}/actions/workflows/release.yml/runs?per_page=10`,
      ]);
      activeReleaseRuns = (runs.workflow_runs ?? []).filter(
        (r) =>
          r.id !== currentRunId &&
          r.event === "push" &&
          (r.status === "in_progress" || r.status === "queued" || r.status === "waiting"),
      ).length;
    }
  }

  const decision = evaluateQuietWindowMerge({
    pr,
    mainHeadCommitAt,
    activeReleaseRuns,
    quietMinutes,
    nowMs: Date.now(),
  });
  console.log(JSON.stringify(decision));
  if (decision.shouldMerge) {
    execFileSync(
      "gh",
      [
        "pr",
        "merge",
        String(decision.prNumber),
        "--squash",
        "--delete-branch",
        "--match-head-commit",
        decision.headRefOid,
      ],
      { stdio: "inherit" },
    );
  }
}
