import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export interface ReleaseCheckEntry {
  readonly name?: string;
  readonly context?: string;
  readonly status?: string;
  readonly conclusion?: string | null;
  readonly state?: string;
  readonly checkSuite?: {
    readonly app: { readonly slug: string } | null;
    readonly commit: { readonly oid: string };
    readonly matchingPullRequests: { readonly nodes: readonly { readonly number: number }[] } | null;
    readonly workflowRun: {
      readonly event: string;
      readonly runNumber: number;
      readonly file: { readonly path: string } | null;
      readonly workflow: { readonly id: string };
    } | null;
  } | null;
}

export interface ReleasePullRequestInfo {
  readonly number: number;
  readonly headRefOid: string;
  readonly headRefName: string;
  readonly baseRefName: string;
  readonly updatedAt: string;
  readonly mergeable: string;
  readonly isDraft: boolean;
  readonly isCrossRepository: boolean;
  readonly headRepositoryFullName: string;
  readonly statusCheckRollup: readonly ReleaseCheckEntry[];
}

export interface QuietWindowInput {
  readonly repo: string;
  readonly pr: ReleasePullRequestInfo | null;
  readonly mainHeadCommitAt: string | null;
  readonly prBehindMain: number;
  readonly activeReleaseRuns: number;
  readonly latestReleaseRunUpdatedAt: string | null;
  /** Link to the last macOS failure on a release head, or null when macOS has passed since or never ran. */
  readonly macosFailureUrl: string | null;
  readonly quietMinutes: number;
  readonly nowMs: number;
  readonly requiredChecks?: readonly string[];
}

export type QuietWindowDecision =
  | { readonly shouldMerge: true; readonly reason: string; readonly prNumber: number; readonly headRefOid: string }
  | { readonly shouldMerge: false; readonly code: string; readonly reason: string };

export interface ReleaseWorkflowRunSummary {
  readonly id: number;
  readonly head_sha?: string | null;
  readonly status?: string | null;
  readonly conclusion?: string | null;
  readonly run_attempt?: number | null;
}

export type FailedReleaseCiAction =
  | { readonly action: "wait"; readonly reason: string }
  | { readonly action: "rerun_failed"; readonly runId: number; readonly attempt: number; readonly maxAttempts: number; readonly reason: string }
  | { readonly action: "exhausted"; readonly runId: number; readonly attempt: number; readonly maxAttempts: number; readonly failWorkflow: boolean; readonly reason: string }
  | { readonly action: "fail_non_ci"; readonly failWorkflow: boolean; readonly reason: string };

const ACTIVE_RUN_STATUSES = new Set(["IN_PROGRESS", "QUEUED", "WAITING", "PENDING", "REQUESTED"]);
const FAILING_RUN_CONCLUSIONS = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "STARTUP_FAILURE", "ACTION_REQUIRED"]);

export function decideFailedReleaseCiAction(input: {
  readonly runs: readonly ReleaseWorkflowRunSummary[];
  readonly headRefOid: string;
  readonly maxAttempts?: number | undefined;
  readonly eventName?: string | undefined;
}): FailedReleaseCiAction {
  const maxAttempts = Math.max(1, input.maxAttempts ?? 2);
  const failWorkflow = (input.eventName ?? "").trim().toLowerCase() !== "schedule";
  const matching = input.runs.filter(
    (r) => typeof r.id === "number" && Number.isInteger(r.id) && r.id > 0 && r.head_sha === input.headRefOid,
  );
  const active = matching.find((r) => ACTIVE_RUN_STATUSES.has(normalizeState(r.status)));
  if (active) {
    return {
      action: "wait",
      reason: `CI run ${active.id} for ${input.headRefOid.slice(0, 7)} is still ${normalizeState(active.status).toLowerCase()}.`,
    };
  }
  const completed = matching
    .filter((r) => normalizeState(r.status) === "COMPLETED")
    .sort((a, b) => b.id - a.id);
  const latest = completed[0];
  if (!latest || !FAILING_RUN_CONCLUSIONS.has(normalizeState(latest.conclusion))) {
    return {
      action: "fail_non_ci",
      failWorkflow,
      reason: latest
        ? `Latest CI run ${latest.id} concluded ${normalizeState(latest.conclusion)}; failing check is outside ci.yml.`
        : `No completed failing ci.yml run found for ${input.headRefOid.slice(0, 7)}; failing check is outside ci.yml.`,
    };
  }
  const attempt = typeof latest.run_attempt === "number" && latest.run_attempt >= 1 ? latest.run_attempt : 1;
  if (attempt < maxAttempts) {
    return {
      action: "rerun_failed",
      runId: latest.id,
      attempt,
      maxAttempts,
      reason: `CI run ${latest.id} failed on attempt ${attempt}/${maxAttempts}; requesting automatic rerun of failed jobs.`,
    };
  }
  return {
    action: "exhausted",
    runId: latest.id,
    attempt,
    maxAttempts,
    failWorkflow,
    reason: `CI run ${latest.id} still failed after ${attempt}/${maxAttempts} attempt(s); manual investigation required.`,
  };
}

export function rerunFailedWorkflowRun(
  input: { readonly repo: string; readonly runId: number; readonly token?: string | undefined },
  runGh: (args: readonly string[], env?: NodeJS.ProcessEnv) => void = (args, env) => {
    execFileSync("gh", [...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      ...(env ? { env } : {}),
    });
  },
): "requested" | "already_running" {
  try {
    const token = input.token?.trim();
    const env = token ? { ...process.env, GH_TOKEN: token } : undefined;
    runGh(["run", "rerun", String(input.runId), "--failed", "--repo", input.repo], env);
    return "requested";
  } catch (err) {
    const msg = `${err instanceof Error ? err.message : String(err)} ${typeof (err as { stderr?: unknown })?.stderr === "string" ? (err as { stderr: string }).stderr : ""}`;
    if (/already|in progress|queued|cannot be rerun/i.test(msg)) {
      return "already_running";
    }
    throw err;
  }
}

export interface HandleFailedReleaseCiResult {
  readonly exitCode: 0 | 1;
  readonly outcome: "wait" | "rerun_requested" | "already_running" | "exhausted" | "fail_non_ci" | "error";
  readonly reason: string;
  readonly runId?: number;
  readonly error?: string;
}

export function handleFailedReleaseCiCheck(
  input: {
    readonly repo: string;
    readonly prNumber: number;
    readonly headRefOid: string;
    readonly eventName?: string | undefined;
    readonly rerunToken?: string | undefined;
    readonly maxAttempts?: number | undefined;
  },
  deps: {
    readonly listCiRuns: () => readonly ReleaseWorkflowRunSummary[];
    readonly rerunFailed?: (opts: { readonly repo: string; readonly runId: number; readonly token?: string | undefined }) => "requested" | "already_running";
  },
): HandleFailedReleaseCiResult {
  const isSchedule = (input.eventName ?? "").trim().toLowerCase() === "schedule";
  const rerunFn = deps.rerunFailed ?? rerunFailedWorkflowRun;
  let runs: readonly ReleaseWorkflowRunSummary[];
  try {
    runs = deps.listCiRuns();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      exitCode: isSchedule ? 0 : 1,
      outcome: "error",
      reason: `Failed to inspect ci.yml runs for Release PR #${input.prNumber} (${input.headRefOid.slice(0, 7)}): ${msg}`,
      error: msg,
    };
  }
  const retryDecision = decideFailedReleaseCiAction({
    runs,
    headRefOid: input.headRefOid,
    maxAttempts: input.maxAttempts,
    eventName: input.eventName,
  });
  if (retryDecision.action === "wait") {
    return { exitCode: 0, outcome: "wait", reason: retryDecision.reason };
  }
  if (retryDecision.action === "rerun_failed") {
    try {
      const rerunStatus = rerunFn({ repo: input.repo, runId: retryDecision.runId, token: input.rerunToken });
      return {
        exitCode: 0,
        outcome: rerunStatus === "requested" ? "rerun_requested" : "already_running",
        runId: retryDecision.runId,
        reason: retryDecision.reason,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        exitCode: isSchedule ? 0 : 1,
        outcome: "error",
        runId: retryDecision.runId,
        reason: `Failed to rerun ci.yml run ${retryDecision.runId} for Release PR #${input.prNumber}: ${msg}`,
        error: msg,
      };
    }
  }
  if (retryDecision.action === "exhausted") {
    return {
      exitCode: retryDecision.failWorkflow ? 1 : 0,
      outcome: "exhausted",
      runId: retryDecision.runId,
      reason: retryDecision.reason,
    };
  }
  return {
    exitCode: retryDecision.failWorkflow ? 1 : 0,
    outcome: "fail_non_ci",
    reason: retryDecision.reason,
  };
}

const GOVERNANCE_CHECK = "PR Governance (ADR & Changeset)";

export const DEFAULT_REQUIRED_CHECKS: readonly string[] = [
  "Verify (ubuntu-latest · Node 24)",
  "Verify (ubuntu-latest · Node 26)",
  "verify-release (windows-latest)",
  GOVERNANCE_CHECK,
];

/** Not required, because GitHub often has no macOS machine free and then cancels the job. */
export const MACOS_CHECK = "verify-release (macos-latest)";

/** Reads release runs newest first. A cancelled macOS job got no machine or was replaced, so it says nothing. */
export function lastMacosFailure(
  runIds: readonly number[],
  macosJobsNewestFirst: (runId: number) => ReadonlyArray<{ readonly conclusion: string | null; readonly html_url: string }>,
): string | null {
  for (const runId of runIds) {
    const finished = macosJobsNewestFirst(runId).find((job) => job.conclusion === "success" || job.conclusion === "failure");
    if (finished) return finished.conclusion === "failure" ? finished.html_url : null;
  }
  return null;
}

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

const SKIPPED_CONCLUSIONS = new Set(["SKIPPED", "NEUTRAL"]);

function normalizeState(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function checkLabel(check: ReleaseCheckEntry): string {
  return check.name ?? check.context ?? "unknown";
}

// Each PR edit creates a new suite on the same commit. Run numbers increase within
// one workflow and stay fixed on rerun, even when older jobs start or finish later.
function currentReleaseChecks(pr: ReleasePullRequestInfo): readonly ReleaseCheckEntry[] | null {
  const checks = pr.statusCheckRollup;
  const governance = checks.filter((check) => checkLabel(check) === GOVERNANCE_CHECK);
  if (governance.length < 2) return checks;

  const workflowId = governance[0]?.checkSuite?.workflowRun?.workflow?.id;
  if (typeof workflowId !== "string" || !workflowId.trim()) return null;
  const seen = new Set<number>();
  let latest: ReleaseCheckEntry | undefined;
  let highest = 0;
  for (const check of governance) {
    const suite = check.checkSuite;
    const matches = suite?.matchingPullRequests?.nodes;
    const run = suite?.workflowRun;
    if (
      check.name !== GOVERNANCE_CHECK || suite?.app?.slug !== "github-actions" ||
      suite.commit?.oid !== pr.headRefOid || matches?.length !== 1 || matches[0]?.number !== pr.number ||
      run?.event !== "pull_request" || run.file?.path !== ".github/workflows/pr-governance.yml" ||
      run.workflow?.id !== workflowId || !Number.isSafeInteger(run.runNumber) ||
      run.runNumber < 1 || seen.has(run.runNumber)
    ) return null;
    seen.add(run.runNumber);
    if (run.runNumber > highest) {
      latest = check;
      highest = run.runNumber;
    }
  }
  return checks.filter((check) => checkLabel(check) !== GOVERNANCE_CHECK || check === latest);
}

export function evaluateQuietWindowMerge(input: QuietWindowInput): QuietWindowDecision {
  const repo = input.repo.trim().toLowerCase();
  if (!repo) {
    return { shouldMerge: false, code: "MISSING_REPOSITORY", reason: "Target repository could not be resolved." };
  }
  if (!input.pr) {
    return { shouldMerge: false, code: "NO_RELEASE_PR", reason: "No open release PR found." };
  }
  if (input.pr.isCrossRepository) {
    return {
      shouldMerge: false,
      code: "CROSS_REPOSITORY_PR",
      reason: `Release PR #${input.pr.number} originates from a cross-repository fork.`,
    };
  }
  if (input.pr.headRepositoryFullName.trim().toLowerCase() !== repo) {
    return {
      shouldMerge: false,
      code: "UNTRUSTED_HEAD_REPOSITORY",
      reason: `Release PR #${input.pr.number} head repository "${input.pr.headRepositoryFullName}" does not match "${input.repo}".`,
    };
  }
  if (input.pr.headRefName !== "changeset-release/main" || input.pr.baseRefName !== "main") {
    return {
      shouldMerge: false,
      code: "UNEXPECTED_PR_REFS",
      reason: `Release PR #${input.pr.number} refs (${input.pr.headRefName} -> ${input.pr.baseRefName}) do not match rolling release refs.`,
    };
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
  if (input.prBehindMain !== 0) {
    return {
      shouldMerge: false,
      code: "PR_BEHIND_MAIN",
      reason: `Release PR #${input.pr.number} is behind main by ${input.prBehindMain} commit(s); waiting for refresh.`,
    };
  }
  if (normalizeState(input.pr.mergeable) !== "MERGEABLE") {
    return {
      shouldMerge: false,
      code: "NOT_MERGEABLE",
      reason: `Release PR #${input.pr.number} mergeable state is "${input.pr.mergeable}".`,
    };
  }

  if (input.pr.statusCheckRollup.length === 0) {
    return {
      shouldMerge: false,
      code: "NO_CHECKS_REPORTED",
      reason: `Release PR #${input.pr.number} has no reported CI checks.`,
    };
  }

  const checks = currentReleaseChecks(input.pr);
  if (!checks) {
    return {
      shouldMerge: false,
      code: "CHECK_NOT_PASSED",
      reason: `Cannot identify the latest "${GOVERNANCE_CHECK}" run on Release PR #${input.pr.number}.`,
    };
  }
  const passedCheckNames: string[] = [];
  for (const check of checks) {
    const label = checkLabel(check);
    const conclusion = normalizeState(check.conclusion);
    const status = normalizeState(check.status);
    const state = normalizeState(check.state);
    if (label === MACOS_CHECK && (conclusion === "CANCELLED" || status === "QUEUED")) continue;
    if (FAILING_STATES.has(conclusion) || FAILING_STATES.has(state)) {
      return {
        shouldMerge: false,
        code: "CHECK_FAILED",
        reason: `Check "${label}" failed (${conclusion || state}).`,
      };
    }
    if (PENDING_STATES.has(status) || PENDING_STATES.has(state)) {
      return {
        shouldMerge: false,
        code: "CHECK_PENDING",
        reason: `Check "${label}" is still pending (${status || state}).`,
      };
    }
    const isPassingCheckRun = status === "COMPLETED" && conclusion === "SUCCESS";
    const isPassingStatus = !status && state === "SUCCESS";
    const isSkippedCheckRun = status === "COMPLETED" && SKIPPED_CONCLUSIONS.has(conclusion);
    if (isPassingCheckRun || isPassingStatus) {
      passedCheckNames.push(label);
      continue;
    }
    if (isSkippedCheckRun) {
      continue;
    }
    return {
      shouldMerge: false,
      code: "CHECK_NOT_PASSED",
      reason: `Check "${label}" did not report a passing state (status="${status}", conclusion="${conclusion}", state="${state}").`,
    };
  }

  if (passedCheckNames.length === 0) {
    return {
      shouldMerge: false,
      code: "NO_PASSING_CHECKS",
      reason: `Release PR #${input.pr.number} has no passing CI checks.`,
    };
  }

  const requiredChecks = input.requiredChecks ?? DEFAULT_REQUIRED_CHECKS;
  const passedSet = new Set(passedCheckNames);
  for (const required of requiredChecks) {
    if (!passedSet.has(required)) {
      return {
        shouldMerge: false,
        code: "MISSING_REQUIRED_CHECK",
        reason: `Required CI check "${required}" has not passed on Release PR #${input.pr.number}.`,
      };
    }
  }

  if (input.macosFailureUrl) {
    return {
      shouldMerge: false,
      code: "MACOS_FAILED",
      reason: `macOS tests last failed and have not passed since: ${input.macosFailureUrl}`,
    };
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

  if (!input.mainHeadCommitAt) {
    return { shouldMerge: false, code: "MISSING_MAIN_TIMESTAMP", reason: "Missing main head commit timestamp." };
  }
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

  if (input.latestReleaseRunUpdatedAt) {
    const releaseRunMs = Date.parse(input.latestReleaseRunUpdatedAt);
    if (!Number.isFinite(releaseRunMs)) {
      return {
        shouldMerge: false,
        code: "INVALID_RELEASE_RUN_TIMESTAMP",
        reason: "Invalid latest Release workflow timestamp.",
      };
    }
    const releaseRunIdleMs = input.nowMs - releaseRunMs;
    if (releaseRunIdleMs < quietMs) {
      const remainMin = Math.ceil((quietMs - releaseRunIdleMs) / 60_000);
      return {
        shouldMerge: false,
        code: "RELEASE_RUN_QUIET_WINDOW_ACTIVE",
        reason: `Release workflow completed recently; waiting ${remainMin}m more.`,
      };
    }
  }

  return {
    shouldMerge: true,
    reason: `Release PR #${input.pr.number} passed quiet window (${input.quietMinutes}m) and ${passedCheckNames.length} passing check(s).`,
    prNumber: input.pr.number,
    headRefOid: input.pr.headRefOid,
  };
}

interface RawGhPullRequest {
  readonly number: number;
  readonly headRefOid: string;
  readonly headRefName: string;
  readonly baseRefName: string;
  readonly updatedAt: string;
  readonly mergeable: string;
  readonly isDraft: boolean;
  readonly isCrossRepository: boolean;
  readonly headRepository?: { readonly name?: string } | null;
  readonly headRepositoryOwner?: { readonly login?: string } | null;
}

function ghJson<T>(args: readonly string[]): T {
  const out = execFileSync("gh", [...args], { encoding: "utf8" });
  return JSON.parse(out) as T;
}

function resolveRepository(): string {
  const fromEnv = process.env["GITHUB_REPOSITORY"]?.trim();
  if (fromEnv) return fromEnv;
  const view = ghJson<{ nameWithOwner?: string }>(["repo", "view", "--json", "nameWithOwner"]);
  return view.nameWithOwner?.trim() ?? "";
}

function writeGithubOutput(key: string, value: string): void {
  const outputPath = process.env["GITHUB_OUTPUT"];
  if (outputPath) {
    appendFileSync(outputPath, `${key}=${value}\n`, "utf8");
  }
}

// gh pr list flattens the rollup and omits the workflow run number. Read the
// contexts directly on the same head SHA that the eventual merge must match.
export function readReleaseChecks(repo: string, headRefOid: string): readonly ReleaseCheckEntry[] {
  const [owner, name] = repo.split("/");
  const query = `query($owner: String!, $name: String!, $sha: GitObjectID!) {
    repository(owner: $owner, name: $name) {
      object(oid: $sha) {
        ... on Commit {
          statusCheckRollup {
            contexts(first: 100) {
              pageInfo { hasNextPage }
              nodes {
                ... on StatusContext { context state }
                ... on CheckRun {
                  name status conclusion
                  checkSuite {
                    app { slug }
                    commit { oid }
                    matchingPullRequests(first: 2) { nodes { number } }
                    workflowRun { event runNumber file { path } workflow { id } }
                  }
                }
              }
            }
          }
        }
      }
    }
  }`;
  const page = ghJson<{ nodes: ReleaseCheckEntry[]; pageInfo: { hasNextPage: boolean } } | null>([
    "api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`,
    "-f", `sha=${headRefOid}`, "--jq", ".data.repository.object.statusCheckRollup.contexts",
  ]);
  if (!page) return [];
  if (page.pageInfo?.hasNextPage !== false) throw new Error("Incomplete release check rollup.");
  return page.nodes;
}

function normalizePullRequest(raw: RawGhPullRequest): Omit<ReleasePullRequestInfo, "statusCheckRollup"> {
  const owner = raw.headRepositoryOwner?.login?.trim() ?? "";
  const name = raw.headRepository?.name?.trim() ?? "";
  return {
    number: raw.number,
    headRefOid: raw.headRefOid,
    headRefName: raw.headRefName,
    baseRefName: raw.baseRefName,
    updatedAt: raw.updatedAt,
    mergeable: raw.mergeable,
    isDraft: raw.isDraft,
    isCrossRepository: raw.isCrossRepository,
    headRepositoryFullName: owner && name ? `${owner}/${name}` : "",
  };
}

function countActiveReleaseRuns(repo: string, currentRunId: number): number {
  let count = 0;
  for (const status of ["in_progress", "queued", "waiting"]) {
    const runs = ghJson<{ workflow_runs?: Array<{ id?: number }> }>([
      "api",
      `repos/${repo}/actions/workflows/release.yml/runs?status=${status}&per_page=100`,
    ]);
    count += (runs.workflow_runs ?? []).filter((r) => r.id !== currentRunId).length;
  }
  return count;
}

export function mergeReleasePrWithQueueFallback(
  input: { readonly repo: string; readonly prNumber: number; readonly headRefOid: string },
  runGh: (args: readonly string[]) => void = (args) => {
    try {
      const out = execFileSync("gh", [...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      if (out) process.stdout.write(out);
    } catch (err) {
      const stderr = typeof (err as { stderr?: unknown })?.stderr === "string" ? (err as { stderr: string }).stderr : "";
      if (stderr) process.stderr.write(stderr);
      throw err;
    }
  },
): "direct" | "merge_queue" {
  const baseArgs = [
    "pr", "merge", String(input.prNumber), "--repo", input.repo, "--squash", "--delete-branch",
    "--match-head-commit", input.headRefOid,
  ];
  try {
    runGh(baseArgs);
    return "direct";
  } catch (err) {
    const msg = `${err instanceof Error ? err.message : String(err)} ${typeof (err as { stderr?: unknown })?.stderr === "string" ? (err as { stderr: string }).stderr : ""}`;
    if (!/merge queue|enqueue/i.test(msg)) throw err;
    runGh(["pr", "merge", String(input.prNumber), "--repo", input.repo, "--auto", "--squash", "--delete-branch", "--match-head-commit", input.headRefOid]);
    return "merge_queue";
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const quietMinutes = Number.parseInt(process.env["RELEASE_QUIET_MINUTES"] ?? "20", 10) || 20;
  const currentRunId = Number.parseInt(process.env["GITHUB_RUN_ID"] ?? "0", 10) || 0;
  const repo = resolveRepository();
  const rawPrs = ghJson<RawGhPullRequest[]>([
    "pr",
    "list",
    "--repo",
    repo,
    "--head",
    "changeset-release/main",
    "--base",
    "main",
    "--state",
    "open",
    "--json",
    "number,headRefOid,headRefName,baseRefName,updatedAt,mergeable,isDraft,isCrossRepository,headRepository,headRepositoryOwner",
  ]);
  const trustedPrs = rawPrs
    .map(normalizePullRequest)
    .filter(
      (candidate) =>
        !candidate.isCrossRepository &&
        candidate.headRepositoryFullName.toLowerCase() === repo.toLowerCase() &&
        candidate.headRefName === "changeset-release/main" &&
        candidate.baseRefName === "main",
    );
  const candidate = trustedPrs[0];
  const pr = candidate ? { ...candidate, statusCheckRollup: readReleaseChecks(repo, candidate.headRefOid) } : null;

  let mainHeadCommitAt: string | null = null;
  let prBehindMain = 0;
  let activeReleaseRuns = 0;
  let latestReleaseRunUpdatedAt: string | null = null;
  let macosFailureUrl: string | null = null;

  if (pr && repo) {
    const headCommit = ghJson<{ sha?: string; commit?: { committer?: { date?: string } } }>([
      "api",
      `repos/${repo}/commits/main`,
    ]);
    mainHeadCommitAt = headCommit.commit?.committer?.date ?? null;
    const mainSha = headCommit.sha ?? "";
    if (!mainSha) {
      throw new Error(`Unable to resolve HEAD SHA for main in ${repo}.`);
    }
    const compare = ghJson<{ behind_by?: number }>([
      "api",
      `repos/${repo}/compare/${mainSha}...${pr.headRefOid}`,
    ]);
    prBehindMain = typeof compare.behind_by === "number" ? compare.behind_by : -1;
    activeReleaseRuns = countActiveReleaseRuns(repo, currentRunId);
    const completed = ghJson<{ workflow_runs?: Array<{ updated_at?: string }> }>([
      "api",
      `repos/${repo}/actions/workflows/release.yml/runs?status=completed&per_page=1`,
    ]);
    latestReleaseRunUpdatedAt = completed.workflow_runs?.[0]?.updated_at ?? null;
    macosFailureUrl = lastMacosFailure(
      ghJson<number[]>([
        "api",
        `repos/${repo}/actions/workflows/ci.yml/runs?branch=changeset-release/main&event=pull_request&per_page=50`,
        "--jq",
        "[.workflow_runs[].id]",
      ]),
      (runId) =>
        ghJson([
          "api",
          `repos/${repo}/actions/runs/${runId}/jobs?filter=all&per_page=100`,
          "--jq",
          `[.jobs[] | select(.name == "${MACOS_CHECK}")] | sort_by(-.id) | map({conclusion, html_url})`,
        ]),
    );
  }

  const decision = evaluateQuietWindowMerge({
    repo,
    pr,
    mainHeadCommitAt,
    prBehindMain,
    activeReleaseRuns,
    latestReleaseRunUpdatedAt,
    macosFailureUrl,
    quietMinutes,
    nowMs: Date.now(),
  });
  console.log(JSON.stringify(decision));
  if (decision.shouldMerge) {
    const mergeMode = mergeReleasePrWithQueueFallback({ repo, prNumber: decision.prNumber, headRefOid: decision.headRefOid });
    writeGithubOutput("merged", mergeMode === "direct" ? "true" : "false");
  } else {
    writeGithubOutput("merged", "false");
    if ((decision.code === "CHECK_FAILED" || decision.code === "MACOS_FAILED") && pr && repo) {
      const retryResult = handleFailedReleaseCiCheck(
        {
          repo,
          prNumber: pr.number,
          headRefOid: pr.headRefOid,
          eventName: process.env["GITHUB_EVENT_NAME"],
          rerunToken: process.env["ACTIONS_RERUN_TOKEN"],
          // After an earlier macOS failure the release needs a macOS result, so keep asking for a machine.
          maxAttempts: decision.code === "MACOS_FAILED" ? 5 : undefined,
        },
        {
          listCiRuns: () => {
            const ciRunsRes = ghJson<{ workflow_runs?: readonly ReleaseWorkflowRunSummary[] }>([
              "api",
              `repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${pr.headRefOid}&per_page=10`,
            ]);
            return ciRunsRes.workflow_runs ?? [];
          },
        },
      );
      console.log(JSON.stringify({ releaseRetry: retryResult }));
      if (retryResult.exitCode !== 0) {
        console.error(`Release PR #${pr.number} is blocked by failed CI: ${retryResult.reason}`);
        process.exit(retryResult.exitCode);
      }
    }
  }
}
