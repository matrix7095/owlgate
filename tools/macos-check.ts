import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** The one job in `.github/workflows/macos.yml` that runs on a macOS machine. */
export const MACOS_JOB = "macOS tests (Node 24)";

/** A little under a day, so a pass that finished late does not push the next daily run back a slot. */
const RETEST_AFTER_MS = 22 * 60 * 60 * 1000;

export interface MacosJob {
  readonly id: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly runner_id?: number | null;
  readonly steps?: readonly unknown[];
  readonly head_sha: string;
  readonly html_url: string;
  readonly completed_at: string | null;
}

export interface MacosResult {
  readonly passed: boolean;
  readonly sha: string;
  readonly url: string;
  readonly finishedAt: string;
}

/**
 * GitHub cancels a job it finds no machine for, and such a job has no runner and no steps. A job that did start and
 * then failed, timed out or was cancelled is a failure: a test that hangs also ends as "cancelled".
 */
export function macosJobOutcome(job: MacosJob): "passed" | "failed" | "no_result" {
  const started = Boolean(job.runner_id) || (job.steps?.length ?? 0) > 0;
  if (job.status !== "completed" || !started) return "no_result";
  return job.conclusion === "success" ? "passed" : "failed";
}

/** The newest run whose tests really ran. Skipped slots and jobs without a machine say nothing about the code. */
export function lastMacosResult(
  runIdsNewestFirst: readonly number[],
  jobsOf: (runId: number) => readonly MacosJob[],
): MacosResult | null {
  for (const runId of runIdsNewestFirst) {
    const attempts = jobsOf(runId).filter((job) => job.name === MACOS_JOB).sort((a, b) => b.id - a.id);
    for (const job of attempts) {
      const outcome = macosJobOutcome(job);
      if (outcome === "no_result") continue;
      return { passed: outcome === "passed", sha: job.head_sha, url: job.html_url, finishedAt: job.completed_at ?? "" };
    }
  }
  return null;
}

/** Test again a day after a pass. After a failure, or without any result, use every slot. */
export function isMacosDue(last: MacosResult | null, nowMs: number): boolean {
  return !last?.passed || !(nowMs - Date.parse(last.finishedAt) < RETEST_AFTER_MS);
}

function ghApi<T>(path: string): T {
  // 100 runs are well over Node's default 1 MiB output limit.
  return JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as T;
}

export function readLastMacosResult(repo: string): MacosResult | null {
  const { workflow_runs: runs } = ghApi<{ workflow_runs: ReadonlyArray<{ id: number }> }>(
    `repos/${repo}/actions/workflows/macos.yml/runs?branch=main&per_page=100`,
  );
  return lastMacosResult(
    runs.map((run) => run.id),
    (runId) => ghApi<{ jobs: readonly MacosJob[] }>(`repos/${repo}/actions/runs/${runId}/jobs?filter=all&per_page=100`).jobs,
  );
}

/** Turns this run red only when the tests really failed, so a red macOS run always means a macOS problem. */
function report(repo: string): number {
  const runId = process.env["GITHUB_RUN_ID"] ?? "";
  const attempt = process.env["GITHUB_RUN_ATTEMPT"] ?? "1";
  const { jobs } = ghApi<{ jobs: readonly MacosJob[] }>(`repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`);
  const job = jobs.find((j) => j.name === MACOS_JOB);
  if (job?.status !== "completed") throw new Error(`"${MACOS_JOB}" has not completed in run ${runId}.`);
  const outcome = macosJobOutcome(job);
  if (outcome === "failed") {
    console.log(`::error title=macOS tests failed::No release goes out until macOS passes. See ${job.html_url}`);
    return 1;
  }
  console.log(
    outcome === "passed"
      ? "macOS tests passed."
      : "::notice title=No macOS machine::GitHub had no macOS machine free, so nothing was tested. The next slot tries again.",
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const repo = process.env["GITHUB_REPOSITORY"] ?? "";
  if (process.argv[2] === "report") {
    process.exitCode = report(repo);
  } else {
    // A run started by hand always tests; only the schedule skips slots.
    const due = process.env["GITHUB_EVENT_NAME"] !== "schedule" || isMacosDue(readLastMacosResult(repo), Date.now());
    console.log(`macOS tests due: ${due}`);
    if (process.env["GITHUB_OUTPUT"]) appendFileSync(process.env["GITHUB_OUTPUT"], `due=${due}\n`, "utf8");
  }
}
