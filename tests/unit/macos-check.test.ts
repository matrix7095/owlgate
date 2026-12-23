import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { isMacosDue, lastMacosResult, MACOS_JOB, macosJobOutcome, type MacosJob } from "../../tools/macos-check.js";

const WORKFLOWS = join(resolve(import.meta.dirname, "../.."), ".github/workflows");

function job(overrides: Partial<MacosJob> = {}): MacosJob {
  return {
    id: 1,
    name: MACOS_JOB,
    status: "completed",
    conclusion: "success",
    runner_id: 1000008307,
    steps: [{ name: "Set up job" }],
    head_sha: "a".repeat(40),
    html_url: "https://github.com/matrix7095/owlgate/actions/runs/1/job/1",
    completed_at: "2026-12-23T03:00:00Z",
    ...overrides,
  };
}

// What GitHub returned for job 158298650127 (2026-12-23), which waited 15 minutes and never got a machine.
const noMachine = job({ conclusion: "cancelled", runner_id: 0, steps: [] });
const failed = job({ conclusion: "failure" });

describe("macosJobOutcome", () => {
  it("tells a job that never got a machine from one that ran and did not pass", () => {
    expect(macosJobOutcome(noMachine)).toBe("no_result");
    expect(macosJobOutcome(job({ conclusion: "skipped", runner_id: null, steps: [] }))).toBe("no_result");
    expect(macosJobOutcome(job({ status: "queued", conclusion: null, runner_id: 0, steps: [] }))).toBe("no_result");
    expect(macosJobOutcome(job({ status: "in_progress", conclusion: null }))).toBe("no_result");

    expect(macosJobOutcome(job())).toBe("passed");
    for (const conclusion of ["failure", "timed_out", "cancelled"]) {
      expect(macosJobOutcome(job({ conclusion }))).toBe("failed");
    }
  });
});

describe("lastMacosResult", () => {
  const read = (runs: Record<number, readonly MacosJob[]>, order: readonly number[]) =>
    lastMacosResult(order, (runId) => runs[runId] ?? []);

  it("keeps a failure until macOS passes, however many runs get no machine", () => {
    const runs = { 10: [failed], 11: [noMachine], 12: [noMachine], 13: [job()] };
    expect(read(runs, [12, 11, 10])).toMatchObject({ passed: false, url: failed.html_url });
    expect(read(runs, [13, 12, 11, 10])).toMatchObject({ passed: true });
  });

  it("reads the newest attempt of a run and ignores the workflow's other jobs", () => {
    expect(read({ 10: [job({ id: 5, conclusion: "failure" }), job({ id: 9 })] }, [10])).toMatchObject({ passed: true });
    expect(read({ 10: [job({ id: 5, conclusion: "failure" }), { ...noMachine, id: 9 }] }, [10])).toMatchObject({ passed: false });
    expect(read({ 10: [job({ name: "Check the last macOS result", conclusion: "failure" })] }, [10])).toBeNull();
    expect(read({}, [])).toBeNull();
  });
});

describe("isMacosDue", () => {
  const at = (hoursLater: number) => Date.parse("2026-12-23T03:00:00Z") + hoursLater * 3_600_000;
  const result = (passed: boolean) => ({ passed, sha: "a", url: "u", finishedAt: "2026-12-23T03:00:00Z" });

  it("tests at every slot until macOS passes, then waits for the next day", () => {
    expect(isMacosDue(null, at(0))).toBe(true);
    expect(isMacosDue(result(false), at(3))).toBe(true);
    expect(isMacosDue(result(true), at(3))).toBe(false);
    expect(isMacosDue(result(true), at(21))).toBe(false);
    expect(isMacosDue(result(true), at(24))).toBe(true);
  });
});

describe("macOS workflow wiring", () => {
  it("keeps macOS out of pull request CI and runs it on a schedule", () => {
    const ciYml = readFileSync(join(WORKFLOWS, "ci.yml"), "utf8");
    const macosYml = readFileSync(join(WORKFLOWS, "macos.yml"), "utf8");
    expect(ciYml).not.toContain("macos-");

    const doc = YAML.parse(macosYml) as {
      on: Record<string, unknown>;
      jobs: Record<string, { name?: string; if?: string; "runs-on"?: string }>;
    };
    expect(Object.keys(doc.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    // The scheduled run never asks for a macOS machine itself, so it is red only when the tests really failed.
    expect(doc.jobs["watch"]).toMatchObject({ "runs-on": "ubuntu-latest", if: "github.event_name == 'schedule'" });
    expect(doc.jobs["test"]).toMatchObject({ name: MACOS_JOB, "runs-on": "macos-latest", if: "github.event_name == 'workflow_dispatch'" });

    const actions = (yml: string) => new Set(yml.match(/[\w./-]+@[0-9a-f]{40}/g));
    for (const ref of actions(macosYml)) expect(actions(ciYml)).toContain(ref);
  });
});
