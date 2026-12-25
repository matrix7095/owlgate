import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { readRemindDbState } from "../../src/adapters/sqlite/readonly.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli, runCliMain } from "../../src/apps/cli/index.js";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { handleV1Report, type ReportGitDeps } from "../../src/apps/cli/commands/status-report-cmd.js";
import { CLI_ARGS } from "../helpers/bundles.js";

describe("CLI unknown commands, status/report/config", () => {
  it("separates current attention from past blocks and deduplicates opt-in session estimates", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "owlgate-insights-"));
    const v1DbPath = join(cwd, "report.sqlite"), store = new SqliteV1Store(v1DbPath);
    const since = "2026-12-11T12:00:00Z", end = "2026-12-11T12:00:03Z";
    const ctx = { cwd, v1DbPath, env: { HOME: cwd } };
    try {
      for (const [id, status] of [["a", "pass"], ["b", "block"], ["c", "human"], ["d", "skipped"], ["e", "pass"]] as const) {
        store.upsertCase({ caseId: id, role: "reviewer", kind: "review", repo: "org/app", branch: id,
          worktreePath: cwd, status, round: id === "a" ? 3 : 1, baseSha: null, lastReviewedSha: null, planPath: null,
          planHash: null, createdAt: since, updatedAt: end });
      }
      const insert = store.db.prepare("INSERT INTO rounds(case_id,round,trigger,reason,agent,model,session_id,result,started_at,ended_at) VALUES (?,?,'manual','test',?,?,?,?,?,?)");
      insert.run("a", 1, "codex", "one", "shared-session", '{"verdict":"BLOCK"}', since, end);
      insert.run("a", 2, "codex", "one", "shared-session", '{"verdict":"BLOCK"}', since, end);
      insert.run("a", 3, "codex", "one", "shared-session", '{"verdict":"PASS"}', since, end);
      insert.run("b", 1, "codex", "one", "shared-session", '{"verdict":"BLOCK"}', since, end);
      insert.run("c", 1, "codex", "other", null, null, "2026-12-10T10:00:00Z", end);
      insert.run("d", 1, null, null, null, '{"skipped":true,"policySkip":true}', since, since);
      insert.run("e", 1, null, null, null, '{"verdict":"PASS","carried_forward_from":"a"}', since, since);
      const home = join(cwd, ".codex", "sessions", "2026", "12", "11");
      mkdirSync(home, { recursive: true });
      writeFileSync(join(home, "rollout-test.jsonl"), [
        JSON.stringify({ timestamp: since, type: "session_meta", payload: { cwd, id: "shared-session" } }),
        JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 765 } } } }),
      ].join("\n"));
      const args = ["report", "--since", since];
      const summary = await runCli(args, ctx);
      expect(summary.plainText?.split("\n")[1]).toContain("Needs attention");
      expect(summary.output.data?.["attention"]).toEqual([
        expect.objectContaining({ caseId: "c", status: "human" }), expect.objectContaining({ caseId: "b", status: "block" }),
      ]);
      expect(summary.output.data?.["activity"]).toMatchObject({
        dispatchedReviewerRounds: 4, reusedSessions: 2, carriedForward: 1, policySkips: 1,
        repeatedBlocks: [{ caseId: "a", blocks: 2, status: "pass" }],
        models: [{ model: "codex/one", timedRounds: 4, durationMs: 12000 }],
      });
      expect(summary.output.data?.["usage"]).toBeUndefined();
      const estimate = await runCli([...args, "--usage", "--json"], ctx);
      expect(estimate.output.data?.["usage"]).toMatchObject({ sessions: 1, totalTokens: 765 });
      expect(JSON.stringify(estimate.output)).not.toContain("shared-session");
      store.db.exec("UPDATE rounds SET model='two' WHERE case_id='b'");
      const mixed = await runCli([...args, "--usage"], ctx);
      expect(mixed.output.data?.["usage"]).toMatchObject({ sessions: 0, totalTokens: null, ambiguousModelSessions: 1 });
      expect(mixed.plainText).toContain("unknown");
      store.db.exec("UPDATE rounds SET started_at='2026-12-10T10:00:00Z' WHERE case_id='b'");
      const before = await runCli([...args, "--usage"], ctx);
      expect(before.output.data?.["usage"]).toMatchObject({ sessions: 0, totalTokens: null, ambiguousModelSessions: 1 });
      expect(before.output.data?.["activity"]).toMatchObject({ dispatchedReviewerRounds: 3 });
      expect(before.plainText).toContain("3 dispatched reviewer rounds");
      insert.run("c", 2, "codex", null, "missing-model", null, since, end);
      const incomplete = await runCli([...args, "--usage"], ctx);
      expect(incomplete.output.data?.["usage"]).toMatchObject({ sessions: 0, totalTokens: null, ambiguousModelSessions: 2 });
      expect(incomplete.plainText).toContain("2 sessions with mixed or missing models");
      expect((await runCli([...args, "--usage=yes"], ctx)).exitCode).toBe(2);
    } finally { store.close(); rmSync(cwd, { recursive: true, force: true }); }
  });

  it("keeps approval lineage and the last reviewed round across skips and escalation", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "owlgate-lineage-"));
    const v1DbPath = join(cwd, "report.sqlite"), store = new SqliteV1Store(v1DbPath);
    const since = "2026-10-01T00:00:00Z";
    try {
      runGit(cwd, ["init", "-b", "old"]);
      runGit(cwd, ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "--allow-empty", "-m", "initial"]);
      const head = runGit(cwd, ["rev-parse", "HEAD"]);
      runGit(cwd, ["branch", "-m", "renamed"]);
      const base = { repo: "test/project", worktreePath: cwd, baseSha: null, lastReviewedSha: head,
        planHash: "shared", planPath: "/shared", createdAt: since, updatedAt: since };
      const insert = store.db.prepare("INSERT INTO rounds(case_id,round,head_sha,trigger,reason,result,started_at,ended_at) VALUES (?,?,?,'manual',?,?,?,?)");
      for (const [branch, minute] of [["old", 0], ["A", 1], ["B", 2], ["A", 4]] as const) {
        const caseId = "plan-" + minute, ts = "2026-10-01T00:0" + minute + ":00Z";
        store.upsertCase({ ...base, caseId, role: "oracle", kind: "plan", status: "approve", branch, round: 1,
          worktreePath: branch === "old" ? cwd : join(cwd, branch), updatedAt: ts });
        insert.run(caseId, 1, head, "plan", '{"result":"APPROVE","plan_hash":"shared"}', ts, ts);
      }
      for (const [branch, status] of [["A", "skipped"], ["A", "human"], ["renamed", "pass"], ["other", "block"]] as const) {
        const extra = status === "skipped" || status === "human";
        const ts = "2026-10-01T00:03:00Z", end = "2026-10-01T00:05:00Z";
        store.upsertCase({ ...base, caseId: status, role: "reviewer", kind: "review", status, branch, round: extra ? 2 : 1,
          worktreePath: branch === "renamed" ? cwd : join(cwd, branch), updatedAt: end });
        insert.run(status, 1, head, "review", status === "pass" ? '{"verdict":"PASS"}' : '{"verdict":"BLOCK"}', ts, ts);
        if (extra) insert.run(status, 2, head, "later action", status === "skipped" ? '{"skipped":true}' : null, end, end);
      }
      const report = await runCli(["report", "--since", since], { cwd, v1DbPath });
      expect(report.output.data?.["reviews"]).toMatchObject({ total: 4, withApprovedPlan: 3, unconfirmed: 1, skipped: 1 });
      expect(report.output.data?.["skips"]).toEqual([expect.objectContaining({ reason: "later action" })]);
      expect(report.output.data?.["planCoverage"]).toEqual(expect.arrayContaining([
        ...["skipped", "human"].map((caseId) => expect.objectContaining({ caseId, planCaseId: "plan-1" })),
        expect.objectContaining({ caseId: "pass", planCaseId: "plan-0" }),
        expect.objectContaining({ caseId: "block", planCaseId: null }),
      ]));
      expect(report.plainText?.match(/A: planned plan-1/g)).toHaveLength(2);
      expect(report.plainText).toContain("renamed: planned plan-0");
      expect(report.plainText).toContain("other: unconfirmed");
    } finally { store.close(); rmSync(cwd, { recursive: true, force: true }); }
  });

  it("counts all in-window cases and decisions and uses only plans approved when the review began", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "owlgate-period-"));
    const v1DbPath = join(cwd, "report.db");
    const store = new SqliteV1Store(v1DbPath);
    const since = "2026-10-01T00:00:00.000Z";
    try {
      const base = {
        role: "reviewer", kind: "review", repo: "local/demo", branch: "feature", worktreePath: cwd,
        status: "pass", round: 1, baseSha: null, lastReviewedSha: null, planPath: null, planHash: null,
        createdAt: since, updatedAt: since,
      } as const;
      const addRound = store.db.prepare("INSERT INTO rounds(case_id, round, trigger, reason, result, started_at, ended_at) VALUES (?, 1, 'manual', 'test', ?, ?, ?)");
      store.db.exec("BEGIN");
      for (let i = 0; i < 501; i++) {
        const caseId = "r-" + i;
        store.upsertCase({ ...base, caseId, ...(i < 4 ? { planHash: "abc", planPath: "/p" } : {}), ...(i === 3 ? { round: 2 } : {}) });
        addRound.run(caseId, '{"verdict":"PASS"}', i === 1 ? "2026-09-01T00:00:00Z" : since, since);
      }
      for (const [caseId, hash, ended] of [
        ["earlier", "abc", "2026-09-30T23:59:59Z"],
        ["different", "def", "2026-09-30T23:59:59.900Z"],
        ["future", "abc", "2026-10-02T00:00:00Z"],
      ] as const) {
        store.upsertCase({ ...base, caseId, kind: "plan", role: "oracle", status: "approve", planHash: hash, planPath: "/p", updatedAt: ended });
        addRound.run(caseId, JSON.stringify({ result: "APPROVE", plan_hash: hash }), ended, ended);
      }
      store.upsertCase({ ...base, caseId: "offset", updatedAt: "2026-10-01T00:30:00+01:00" });
      for (let i = 0; i < 101; i++) {
        const caseId = "d-" + i;
        store.upsertCase({ ...base, caseId, role: "oracle", kind: "decide", status: "decided" });
        store.upsertDelegationDecision({ caseId, leaseId: null, route: "oracle", optionId: "A", confidence: null, rationale: null,
          compensationJson: null, reviewStatus: "pending", reviewedAt: null, createdAt: since });
      }
      store.db.exec("COMMIT");
      const report = await runCli(["report", "--since", since], { cwd, v1DbPath });
      expect(report.output.data?.["totalCases"]).toBe(603);
      expect(report.output.data?.["delegationDecisions"]).toHaveLength(101);
      expect(report.output.data?.["attention"]).toHaveLength(101);
      expect(report.output.data?.["reviews"]).toMatchObject({ total: 501, withApprovedPlan: 2, withoutApprovedPlan: 499, unconfirmed: 2 });
      expect(report.output.data?.["planCoverage"]).toEqual(expect.arrayContaining([
        expect.objectContaining({ caseId: "r-0", planCaseId: "earlier" }),
        expect.objectContaining({ caseId: "r-1", planCaseId: null }),
        expect.objectContaining({ caseId: "r-3", planCaseId: null }),
      ]));
      expect(report.plainText).toContain("101 total (101 pending review)");
    } finally { store.close(); rmSync(cwd, { recursive: true, force: true }); }
  });

  it("shows help before dispatch and validates pause, resume and report before opening the ledger", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "owlgate-help-"));
    const ctx = { cwd, v1DbPath: join(cwd, "test.sqlite") };
    try {
      for (const args of [["pause", "--help"], ["resume", "-h"], ["init", "--help"], ["review", "-h"],
        ["policy", "test", "--help"], ["oracle", "plan", "--help"], ["report", "--since", "--help"]]) {
        expect((await runCli(args, ctx)).output, args.join(" ")).toMatchObject({ command: "help", ok: true });
      }
      for (const args of [["pause", "--typo"], ["resume", "now"], ["report", "--sinc", "today"],
        ["report", "--since"], ["report", "--since="], ["report", "--since=--help"], ["report", "--since", "--since=2026-10-01"],
        ["report", "--since", "not-a-date"], ["report", "--days"], ["report", "--days", "0"], ["report", "--days", "abc"],
        ["report", "--days", "4000"], ["report", "--days=7", "--days=30"], ["report", "--since=2026-10-01", "--days=7"],
        ["report", "--project=yes"], ["report", "--project", "--project"], ["report", "--project=no", "--project"],
        ["report", "--usage", "--usage"], ["report", "--usage=no", "--usage"],
        ["report", "--repo-root"], ["report", "--repo-root="], ["report", "--repo-root=a", "--repo-root=b"], ["report", "--project"]]) {
        expect((await runCli(args, ctx)).exitCode, args.join(" ")).toBe(2);
      }
      for (const value of ["2026-02-30", "2025-02-29T03:00:00Z", "2026-04-31T23:00:00-04:00", "04/05/2026", "2026-01-01T12:60Z"]) {
        const result = await runCli(["report", "--since", value], ctx);
        expect(result.exitCode, value).toBe(2);
        expect(result.output.error?.code, value).toBe("INVALID_SINCE");
      }
      expect(existsSync(ctx.v1DbPath)).toBe(false);
      const gitDir = join(cwd, "valid-git");
      mkdirSync(gitDir, { recursive: true });
      runGit(gitDir, ["init", "-b", "main"]);
      const gitCtx = { cwd: gitDir, v1DbPath: join(cwd, "git-no-open.sqlite") };
      for (const dupArgs of [
        ["report", "--project", "--project"],
        ["report", "--project=no", "--project"],
        ["report", "--usage", "--usage"],
        ["report", "--usage=0", "--usage"],
      ]) {
        expect((await runCli(dupArgs, gitCtx)).exitCode, dupArgs.join(" ")).toBe(2);
      }
      expect(existsSync(gitCtx.v1DbPath)).toBe(false);
      expect(existsSync(join(cwd, ".owlgate"))).toBe(false);
      expect(parseCliArgs(["review", "--reason=-h"]).flags.get("reason")).toBe("-h");
      expect((await runCli(["--version"], ctx)).output).toEqual((await runCli(["version"], ctx)).output);
      expect((await runCli(["report", "--since=2026-10-01"], ctx)).exitCode).toBe(0);
      const leap = await runCli(["report", "--since", "2024-02-29T00:30:00.123+01:00"], ctx);
      expect(leap.output.data?.["since"]).toBe("2024-02-28T23:30:00.123Z");
      await runCli(["pause"], ctx);
      await runCli(["resume", "--help"], ctx);
      const store = new SqliteV1Store(ctx.v1DbPath);
      try { expect(store.getSetting("paused")).toBe("1"); } finally { store.close(); }
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  it("rejects unknown commands with exit code 1 and UNKNOWN_COMMAND", async () => {
    expect(typeof runCliMain).toBe("function");

    for (const cmd of ["submit", "unknown-cmd"]) {
      const resJson = await runCli([cmd, "--json"]);
      expect(resJson.exitCode, `command "${cmd}" should exit 1`).toBe(1);
      expect(resJson.output.ok).toBe(false);
      expect(resJson.output.error?.code).toBe("UNKNOWN_COMMAND");
      expect(resJson.output.error?.message).toContain("Unknown command");

      const resPlain = await runCli([cmd]);
      expect(resPlain.exitCode).toBe(1);
      expect(resPlain.plainText).toContain("Unknown command");
    }
  });

  it("runs v1 `status`, `report --since`, and `config show|set|path` against owlgate.v1.sqlite and .owlgate/policy.yaml", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-v1-cli-"));
    try {
      runGit(dir, ["init", "-b", "feat/demo"]);
      runGit(dir, ["config", "user.name", "OwlGate Test"]);
      runGit(dir, ["config", "user.email", "test@owlgate.local"]);
      writeFileSync(join(dir, "index.ts"), "export const ok = true;\n", "utf8");
      runGit(dir, ["add", "."]);
      runGit(dir, ["commit", "-m", "init"]);

      const dbPath = join(dir, "owlgate.v1.sqlite");
      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "rev-101",
          role: "reviewer",
          kind: "review",
          repo: `local/${basename(dir)}`,
          branch: "feat/demo",
          worktreePath: dir,
          status: "skipped",
          round: 1,
          baseSha: "aaa",
          lastReviewedSha: "bbb",
          planPath: null,
          planHash: null,
          createdAt: "2026-12-07T08:00:00Z",
          updatedAt: "2026-12-07T08:05:00Z",
        });
        store.upsertRound({
          caseId: "rev-101",
          round: 1,
          headSha: "bbb",
          trigger: "manual",
          ruleIndex: null,
          reason: "用户跳过：urgent hotfix",
          agent: null,
          model: null,
          effort: null,
          family: null,
          orcaRunId: null,
          orcaTaskId: null,
          orcaDispatchId: null,
          terminalHandle: null,
          sessionId: null,
          result: JSON.stringify({ skipped: true }),
          startedAt: "2026-12-07T08:00:00Z",
          endedAt: "2026-12-07T08:05:00Z",
        });
        store.upsertCase({
          caseId: "dec-202",
          role: "oracle",
          kind: "decide",
          repo: `local/${basename(dir)}`,
          branch: "feat/demo",
          worktreePath: dir,
          status: "decided",
          round: 1,
          baseSha: null,
          lastReviewedSha: null,
          planPath: "options.yaml",
          planHash: null,
          createdAt: "2026-12-07T08:10:00Z",
          updatedAt: "2026-12-07T08:12:00Z",
        });
      } finally {
        store.close();
      }

      const st = await runCli(["status", "--json"], { cwd: dir, v1DbPath: dbPath });
      expect(st.exitCode).toBe(0);
      expect((st.output.data?.["reviewers"] as unknown[]).length).toBe(1);
      expect((st.output.data?.["oracles"] as unknown[]).length).toBe(1);

      const rep = await runCli(["report", "--since", "2026-12-07T00:00:00Z", "--json"], {
        cwd: dir,
        v1DbPath: dbPath,
      });
      expect(rep.exitCode).toBe(0);
      expect(rep.output.data?.["reviews"]).toEqual(
        expect.objectContaining({ total: 1, skipped: 1, withApprovedPlan: 0, withoutApprovedPlan: 1 }),
      );
      expect(rep.output.data?.["oracles"]).toEqual(
        expect.objectContaining({ total: 1, decisions: 1 }),
      );
      const repPlain = await runCli(["report", "--since", "2026-12-07T00:00:00Z"], {
        cwd: dir,
        v1DbPath: dbPath,
      });
      expect(repPlain.plainText).toContain("unplanned");

      const cfgShow = await runCli(["config", "show", "--json"], { cwd: dir });
      expect(cfgShow.exitCode).toBe(0);
      expect(cfgShow.output.data?.["source"]).toBe("default");

      const cfgSet = await runCli(["config", "set", "review.max_rounds", "4", "--json"], { cwd: dir });
      expect(cfgSet.exitCode).toBe(0);
      expect(readFileSync(join(dir, ".owlgate", "policy.yaml"), "utf8")).toContain("max_rounds: 4");

      const cfgBad = await runCli(
        ["config", "set", "review.reviewer_family", "invalid_mode", "--json"],
        { cwd: dir },
      );
      expect(cfgBad.exitCode).toBe(2);
      expect(cfgBad.output.error?.code).toBe("INVALID_POLICY_VALUE");

      const cfgRetiredEnforce = await runCli(["config", "set", "enforce", "false", "--json"], { cwd: dir });
      expect(cfgRetiredEnforce.exitCode).toBe(2);
      expect(cfgRetiredEnforce.output.error?.code).toBe("INVALID_POLICY_VALUE");

      const patchPayload = JSON.stringify({
        roles: {
          oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh" }],
          reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }],
        },
        cross_family: {
          reviewer: "require_cross",
        },
        review: {
          arbitrate_after: 2,
          max_rounds: 5,
          rotate_after_rounds: 2,
          rotate_after_tokens: 250000,
        },
      });
      const cfgPatch = await runCli(
        ["config", "set", "--repo-root", dir, "--patch", patchPayload, "--json"],
        { cwd: tmpdir() },
      );
      expect(cfgPatch.exitCode).toBe(0);
      const patchedYaml = readFileSync(join(dir, ".owlgate", "policy.yaml"), "utf8");
      expect(patchedYaml).toContain("cross_family:");
      expect(patchedYaml).toContain("reviewer: require_cross");
      expect(patchedYaml).not.toContain("reviewer_family:");
      expect(patchedYaml).toContain("arbitrate_after: 2");
      expect(patchedYaml).toContain("rotate_after_tokens: 250000");

      const cfgBadPatch = await runCli(
        ["config", "set", "--patch", "{bad-json", "--json"],
        { cwd: dir },
      );
      expect(cfgBadPatch.exitCode).toBe(2);
      expect(cfgBadPatch.output.error?.code).toBe("INVALID_PATCH_JSON");

      const stFull = await runCli(
        ["status", "--all", "--include-policy", "--repo-root", dir, "--json"],
        { cwd: tmpdir(), v1DbPath: dbPath },
      );
      expect(stFull.exitCode).toBe(0);
      expect(typeof stFull.output.data?.["cliVersion"]).toBe("string");
      const stPolicy = stFull.output.data?.["policy"] as {
        ok?: boolean;
        source?: string;
        fieldSources?: Record<string, string>;
        layers?: { repo?: string };
        hashes?: { repo?: string | null };
      };
      expect(stPolicy?.ok).toBe(true);
      expect(stPolicy?.source).toBe("repo");
      expect(stPolicy?.fieldSources?.["cross_family.reviewer"]).toBe("repo");
      expect(stPolicy?.layers?.repo).toBe(join(dir, ".owlgate", "policy.yaml"));
      expect(stPolicy?.hashes?.repo).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(["version", "why", "check-push", "remind"])("does not wait for an open pipe on %s version/help", async (cmd) => {
    const result = await new Promise<{ readonly code: number | null; readonly stdout: string; readonly timedOut: boolean }>(
      (resolvePromise) => {
        const child = spawn(process.execPath, [...CLI_ARGS, cmd, ...(cmd === "version" ? [] : ["--help"]), "--json"], {
          cwd: process.cwd(),
          stdio: ["pipe", "pipe", "pipe"],
        });
        let stdout = "";
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
          stdout += chunk;
        });
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          child.kill("SIGKILL");
          resolvePromise({ code: null, stdout, timedOut: true });
        }, 12_000); // A busy computer needs more than five seconds to start the CLI from its sources.
        child.once("close", (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolvePromise({ code, stdout, timedOut: false });
        });
      },
    );
    expect(result.timedOut).toBe(false);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout) as { ok?: boolean; command?: string };
    expect(parsed.ok).toBe(true);
    expect(parsed.command).toBe(cmd === "version" ? "version" : "help");
  });

  it("supports config show/set/unset/promote, --expect-hash conflict, OWLGATE_ACTIVE block, and minimal init inheritance", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-b3b-cli-"));
    const globalPath = join(dir, "global", "policy.yaml");
    const repo = join(dir, "repo");
    const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };
    try {
      runGit(dir, ["init", "-b", "main", repo]);
      runGit(repo, ["config", "user.email", "t@e.com"]);
      runGit(repo, ["config", "user.name", "T"]);
      writeFileSync(join(repo, "a.ts"), "export const a = 1;\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);

      const gSet = await runCli(
        [
          "config", "set", "--scope", "global", "--expect-hash", "absent",
          "--patch", JSON.stringify({ cross_family: { oracle: "require_cross" }, review: { max_rounds: 9 } }),
          "--json",
        ],
        { cwd: repo, env },
      );
      expect(gSet.exitCode).toBe(0);

      const initRes = await runCli(["init", "--json"], {
        cwd: repo,
        env,
        forge: {
          kind: "github",
          setCommitStatus: async () => ({ ok: true }),
          getPullRequest: async () => null,
        },
      });
      expect(initRes.exitCode).toBe(0);
      expect(existsSync(join(repo, ".owlgate", "policy.yaml"))).toBe(false);
      mkdirSync(join(repo, ".owlgate"));
      writeFileSync(join(repo, ".owlgate", "policy.yaml"), "version: 1\n", "utf8");
      const showEff = await runCli(["config", "show", "--json"], { cwd: repo, env });
      expect(showEff.exitCode).toBe(0);
      const hashes = showEff.output.data?.["hashes"] as { global: string; repo: string };
      expect(hashes.global).toMatch(/^[0-9a-f]{64}$/);
      expect(hashes.repo).toMatch(/^[0-9a-f]{64}$/);
      expect((showEff.output.data?.["fieldSources"] as Record<string, string>)["review.max_rounds"]).toBe("global");
      expect((showEff.output.data?.["policy"] as { review?: { max_rounds?: number } }).review?.max_rounds).toBe(9);

      const conflict = await runCli(
        ["config", "set", "--scope", "repo", "--expect-hash", "badhash", "review.max_rounds", "4", "--json"],
        { cwd: repo, env },
      );
      expect(conflict.exitCode).toBe(2);
      expect(conflict.output.error?.code).toBe("POLICY_CONFLICT");

      const rSet = await runCli(
        ["config", "set", "--scope", "repo", "--expect-hash", hashes.repo, "review.max_rounds", "4", "--json"],
        { cwd: repo, env },
      );
      expect(rSet.exitCode).toBe(0);
      expect(existsSync(join(repo, ".owlgate", "policy.yaml.bak"))).toBe(true);

      const prom = await runCli(["config", "promote", "--repo-root", repo, "review.max_rounds", "--json"], {
        cwd: tmpdir(),
        env,
      });
      expect(prom.exitCode).toBe(0);
      const showGlobal = await runCli(["config", "show", "--scope", "global", "--json"], { cwd: repo, env });
      expect((showGlobal.output.data?.["layer"] as { review?: { max_rounds?: number } }).review?.max_rounds).toBe(4);
      const showRepo = await runCli(["config", "show", "--scope", "repo", "--json"], { cwd: repo, env });
      expect((showRepo.output.data?.["layer"] as { review?: { max_rounds?: number } }).review?.max_rounds).toBeUndefined();

      await runCli(["config", "set", "--scope", "repo", "review.max_rounds", "4", "--json"], { cwd: repo, env });
      const showRedundant = await runCli(["config", "show", "--json"], { cwd: repo, env });
      expect(showRedundant.output.data?.["redundantRepoKeys"]).toContain("review.max_rounds");
      const unsetRes = await runCli(["config", "unset", "--scope", "repo", "review.max_rounds", "--json"], { cwd: repo, env });
      expect(unsetRes.exitCode).toBe(0);
      const afterUnset = await runCli(["config", "show", "--json"], { cwd: repo, env });
      expect((afterUnset.output.data?.["fieldSources"] as Record<string, string>)["review.max_rounds"]).toBe("global");

      const blocked = await runCli(["config", "set", "review.max_rounds", "4", "--json"], {
        cwd: repo,
        env: { ...env, OWLGATE_ACTIVE: "1" },
      });
      expect(blocked.exitCode).toBe(2);
      expect(blocked.output.error?.code).toBe("RECURSIVE_GATE_BLOCKED");

      const nonGit = mkdtempSync(join(tmpdir(), "owlgate-nongit-"));
      try {
        expect((await runCli(["config", "path", "--scope", "global", "--json"], { cwd: nonGit, env })).exitCode).toBe(0);
        expect((await runCli(["config", "set", "--scope", "global", "review.max_rounds", "7", "--json"], { cwd: nonGit, env })).exitCode).toBe(0);
        const ngShow = await runCli(["config", "show", "--scope", "global", "--json"], { cwd: nonGit, env });
        expect(ngShow.exitCode).toBe(0);
        expect((ngShow.output.data?.["layer"] as { review?: { max_rounds?: number } }).review?.max_rounds).toBe(7);
        expect((await runCli(["config", "unset", "--scope", "global", "review.max_rounds", "--json"], { cwd: nonGit, env })).exitCode).toBe(0);
      } finally {
        rmSync(nonGit, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("backfills pre-#60 SQLite columns (cli_version, prompt_hash, acceptance_criteria, rubric_id) cleanly for SqliteV1Store and readonly readers", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-sqlite-backfill-"));
    const dbPath = join(dir, "owlgate.v1.sqlite");
    try {
      const legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        CREATE TABLE cases (
          case_id TEXT PRIMARY KEY, role TEXT NOT NULL, kind TEXT NOT NULL, repo TEXT NOT NULL,
          branch TEXT, worktree_path TEXT NOT NULL, status TEXT NOT NULL, round INTEGER NOT NULL DEFAULT 0,
          base_sha TEXT, last_reviewed_sha TEXT, plan_path TEXT, plan_hash TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE rounds (
          case_id TEXT NOT NULL, round INTEGER NOT NULL, head_sha TEXT, trigger TEXT NOT NULL,
          rule_index INTEGER, reason TEXT NOT NULL, agent TEXT, model TEXT, effort TEXT, family TEXT,
          orca_run_id TEXT, orca_task_id TEXT, orca_dispatch_id TEXT, terminal_handle TEXT,
          session_id TEXT, result TEXT, started_at TEXT NOT NULL, ended_at TEXT, PRIMARY KEY (case_id, round)
        );
        CREATE TABLE findings (
          case_id TEXT NOT NULL, finding_id TEXT NOT NULL, first_round INTEGER NOT NULL, last_round INTEGER NOT NULL,
          severity TEXT NOT NULL, file TEXT, line INTEGER, claim TEXT NOT NULL,
          status TEXT NOT NULL, dispute TEXT, ruling_reason TEXT, PRIMARY KEY (case_id, finding_id)
        );
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      `);
      legacyDb.close();

      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "rev-legacy-db", role: "reviewer", kind: "review", repo: "local/repo", branch: "main",
          worktreePath: dir, status: "block", round: 1, baseSha: "a".repeat(40), lastReviewedSha: "b".repeat(40),
          planPath: null, planHash: null, createdAt: "2026-12-08T00:00:00Z", updatedAt: "2026-12-08T00:01:00Z",
        });
        store.upsertRound({
          caseId: "rev-legacy-db", round: 1, headSha: "b".repeat(40), trigger: "manual", ruleIndex: 0,
          reason: "check", agent: "codex", model: "gpt-6.2-astra", effort: "high", family: "openai",
          cliVersion: "4.0.0", promptHash: "p-hash", orcaRunId: null, orcaTaskId: null, orcaDispatchId: null,
          terminalHandle: null, sessionId: null, result: "{}", startedAt: "2026-12-08T00:00:00Z", endedAt: "2026-12-08T00:01:00Z",
        });
        store.upsertFinding({
          caseId: "rev-legacy-db", findingId: "F1", firstRound: 1, lastRound: 1, severity: "blocker",
          file: "src/a.ts", line: 10, claim: "Fix bug", acceptanceCriteria: "Add test",
          rubricId: "owlgate/reviewer-lean-diff", status: "open", dispute: null, rulingReason: null,
        });
        expect(store.listRounds("rev-legacy-db")[0]?.cliVersion).toBe("4.0.0");
        expect(store.listFindings("rev-legacy-db")[0]?.rubricId).toBe("owlgate/reviewer-lean-diff");
      } finally {
        store.close();
      }

      const roState = readRemindDbState(dbPath, { repo: "local/repo", branch: "main", worktreePath: dir });
      expect(roState).not.toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("scopes `report --project` and `--repo-root` by verified worktree ancestry across reviews, plans, decisions, activity, usage, rubrics, and quality", async () => {
    const root = mkdtempSync(join(tmpdir(), "owlgate-proj-report-"));
    const repoA = join(root, "ws-a", "demo");
    const repoALinked = join(root, "ws-a", "demo-wt");
    const repoAUnprunedRemoved = join(root, "ws-a", "demo-unpruned-gone");
    const nestedOtherRepo = join(repoA, "vendor", "other");
    const nestedSameNameRepo = join(repoA, "vendor", "demo");
    const unrelatedDeletedSameName = join(root, "old-deleted", "demo");
    const repoB = join(root, "ws-b", "demo");
    const dbPath = join(root, "owlgate.v1.sqlite");
    const homeDir = join(root, "home");
    try {
      for (const r of [repoA, repoB, nestedOtherRepo, nestedSameNameRepo]) {
        mkdirSync(r, { recursive: true });
        runGit(r, ["init", "-b", "main"]);
        runGit(r, ["config", "user.name", "Tester"]);
        runGit(r, ["config", "user.email", "test@owlgate.local"]);
        writeFileSync(join(r, "index.ts"), "export const v = 1;\n", "utf8");
        runGit(r, ["add", "."]);
        runGit(r, ["commit", "-m", "init"]);
      }
      runGit(repoA, ["worktree", "add", "-b", "feat/linked", repoALinked]);
      runGit(repoA, ["worktree", "add", "-b", "feat/unpruned", repoAUnprunedRemoved]);
      rmSync(repoAUnprunedRemoved, { recursive: true, force: true });

      const nowMs = Date.now(); // `--days 30` counts back from the real clock
      const isoDaysAgo = (d: number, addSec = 0) => new Date(nowMs - d * 86_400_000 + addSec * 1000).toISOString();
      const codexSessionDir = join(homeDir, ".codex", "sessions", ...isoDaysAgo(5).slice(0, 10).split("-"));
      mkdirSync(codexSessionDir, { recursive: true });
      writeFileSync(
        join(codexSessionDir, "rollout-a1.jsonl"),
        [
          JSON.stringify({ timestamp: isoDaysAgo(5), type: "session_meta", payload: { cwd: repoA, id: "sess-a1" } }),
          JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 1500 } } } }),
        ].join("\n"),
        "utf8",
      );
      writeFileSync(
        join(codexSessionDir, "rollout-nested.jsonl"),
        [
          JSON.stringify({ timestamp: isoDaysAgo(5), type: "session_meta", payload: { cwd: nestedOtherRepo, id: "sess-nested" } }),
          JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 8800 } } } }),
        ].join("\n"),
        "utf8",
      );

      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "rev-a1", role: "reviewer", kind: "review", repo: "local/demo", branch: "feat/one",
          worktreePath: repoA, status: "pass", round: 1, baseSha: "111", lastReviewedSha: "222",
          planPath: "/tmp/plan-a.md", planHash: "hash-a", createdAt: isoDaysAgo(5), updatedAt: isoDaysAgo(5, 40),
        });
        store.upsertRound({
          caseId: "rev-a1", round: 1, headSha: "222", trigger: "manual", ruleIndex: 1, reason: "r1",
          agent: "codex", model: "gpt-6.2", effort: "high", family: "openai",
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: "sess-a1",
          result: JSON.stringify({ verdict: "PASS", summary: "clean" }),
          startedAt: isoDaysAgo(5), endedAt: isoDaysAgo(5, 40),
        });
        store.upsertFinding({
          caseId: "rev-a1", findingId: "F1", firstRound: 1, lastRound: 1, severity: "minor",
          file: "src/alpha.ts", line: 12, claim: "alpha minor", acceptanceCriteria: null,
          rubricId: "owlgate/reviewer-r1", status: "open", dispute: null, rulingReason: null,
        });
        store.upsertFinding({
          caseId: "rev-a1", findingId: "F2", firstRound: 1, lastRound: 1, severity: "blocker",
          file: "src/zeta.ts", line: 8, claim: "zeta b1", acceptanceCriteria: "fix",
          rubricId: "owlgate/reviewer-r2", status: "resolved", dispute: null, rulingReason: null,
        });
        for (const [fid, rid, st] of [
          ["R3", "owlgate/reviewer-r3", "overruled"],
          ["R4", "owlgate/reviewer-r4", "open"],
          ["R5", "owlgate/reviewer-r5", "open"],
          ["R6", "owlgate/reviewer-r6", "open"],
        ] as const) {
          store.upsertFinding({
            caseId: "rev-a1", findingId: fid, firstRound: 1, lastRound: 1, severity: "minor",
            file: "src/single.ts", line: 1, claim: fid, acceptanceCriteria: null,
            rubricId: rid, status: st, dispute: st === "overruled" ? "d" : null, rulingReason: st === "overruled" ? "ok" : null,
          });
        }

        store.upsertCase({
          caseId: "rev-a2", role: "reviewer", kind: "review", repo: "local/demo", branch: "feat/linked",
          worktreePath: repoALinked, status: "pass", round: 2, baseSha: "111", lastReviewedSha: "333",
          planPath: null, planHash: null, createdAt: isoDaysAgo(40), updatedAt: isoDaysAgo(2, 60),
        });
        store.upsertRound({
          caseId: "rev-a2", round: 1, headSha: "223", trigger: "manual", ruleIndex: 1, reason: "r1",
          agent: "codex", model: "gpt-6.2", effort: "high", family: "openai",
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
          result: JSON.stringify({ verdict: "BLOCK", summary: "1 blocker" }),
          startedAt: isoDaysAgo(40), endedAt: isoDaysAgo(40, 50),
        });
        store.upsertRound({
          caseId: "rev-a2", round: 2, headSha: "333", trigger: "manual", ruleIndex: 1, reason: "r2",
          agent: "codex", model: "gpt-6.2", effort: "high", family: "openai",
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
          result: JSON.stringify({ verdict: "PASS", summary: "fixed" }),
          startedAt: isoDaysAgo(2), endedAt: isoDaysAgo(2, 60),
        });
        store.upsertFinding({
          caseId: "rev-a2", findingId: "B1", firstRound: 1, lastRound: 2, severity: "blocker",
          file: "src/zeta.ts", line: 30, claim: "unhandled null", acceptanceCriteria: "guard null",
          rubricId: "owlgate/reviewer-r1", status: "resolved", dispute: null, rulingReason: null,
        });
        store.upsertFinding({
          caseId: "rev-a2", findingId: "M1", firstRound: 1, lastRound: 1, severity: "minor",
          file: "src/alpha.ts", line: 4, claim: "alpha second", acceptanceCriteria: null,
          rubricId: "owlgate/reviewer-r2", status: "open", dispute: null, rulingReason: null,
        });

        store.upsertCase({
          caseId: "rev-a3-unpruned", role: "reviewer", kind: "review", repo: "local/demo", branch: "feat/unpruned",
          worktreePath: repoAUnprunedRemoved, status: "pass", round: 1, baseSha: "111", lastReviewedSha: "334",
          planPath: null, planHash: null, createdAt: isoDaysAgo(3), updatedAt: isoDaysAgo(3, 50),
        });
        store.upsertRound({
          caseId: "rev-a3-unpruned", round: 1, headSha: "334", trigger: "manual", ruleIndex: 1, reason: "r1",
          agent: "codex", model: "gpt-6.2", effort: "high", family: "openai",
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
          result: JSON.stringify({ verdict: "PASS", summary: "unpruned linked worktree" }),
          startedAt: isoDaysAgo(3), endedAt: isoDaysAgo(3, 50),
        });

        store.upsertCase({
          caseId: "plan-a1", role: "oracle", kind: "plan", repo: "local/demo", branch: "feat/one",
          worktreePath: repoA, status: "approve", round: 1, baseSha: null, lastReviewedSha: null,
          planPath: "/tmp/plan-a.md", planHash: "hash-a", createdAt: isoDaysAgo(6), updatedAt: isoDaysAgo(6, 20),
        });
        store.upsertRound({
          caseId: "plan-a1", round: 1, headSha: null, trigger: "manual", ruleIndex: 1, reason: "plan",
          agent: "claude", model: "opus", effort: "high", family: "claude",
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
          result: JSON.stringify({ result: "APPROVE", effective_result: "APPROVE", plan_hash: "hash-a" }),
          startedAt: isoDaysAgo(6), endedAt: isoDaysAgo(6, 20),
        });
        store.upsertFinding({
          caseId: "plan-a1", findingId: "P1", firstRound: 1, lastRound: 1, severity: "major",
          file: "3. Design", line: null, claim: "plan section", acceptanceCriteria: null,
          rubricId: "owlgate/oracle-plan-sharpen", status: "open", dispute: null, rulingReason: null,
        });

        store.upsertCase({
          caseId: "dec-a1", role: "oracle", kind: "decide", repo: "local/demo", branch: "feat/linked",
          worktreePath: repoALinked, status: "decided", round: 1, baseSha: null, lastReviewedSha: null,
          planPath: null, planHash: null, createdAt: isoDaysAgo(2), updatedAt: isoDaysAgo(2, 10),
        });
        store.upsertDelegationDecision({
          caseId: "dec-a1", leaseId: null, route: "lease", optionId: "opt_a", confidence: "high",
          rationale: "reversible", compensationJson: JSON.stringify({ command: "git revert HEAD" }),
          reviewStatus: "pending", reviewedAt: null, createdAt: isoDaysAgo(2, 10),
        });

        for (const [cid, rp, wt, sess] of [
          ["rev-nested-other", "vendor/other", nestedOtherRepo, "sess-nested"],
          ["rev-nested-same", "local/demo", nestedSameNameRepo, null],
          ["rev-deleted-unrelated", "local/demo", unrelatedDeletedSameName, null],
          ["rev-b1", "local/demo", repoB, null],
        ] as const) {
          store.upsertCase({
            caseId: cid, role: "reviewer", kind: "review", repo: rp, branch: "feat/one",
            worktreePath: wt, status: "block", round: 1, baseSha: "999", lastReviewedSha: "888",
            planPath: "/tmp/plan-a.md", planHash: "hash-a", createdAt: isoDaysAgo(5), updatedAt: isoDaysAgo(5, 30),
          });
          store.upsertRound({
            caseId: cid, round: 1, headSha: "888", trigger: "manual", ruleIndex: 1, reason: "r1",
            agent: "codex", model: "gpt-6.2", effort: "high", family: "openai",
            orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: sess,
            result: JSON.stringify({ verdict: "BLOCK", summary: "excluded" }),
            startedAt: isoDaysAgo(5), endedAt: isoDaysAgo(5, 30),
          });
          store.upsertFinding({
            caseId: cid, findingId: "FX", firstRound: 1, lastRound: 1, severity: "blocker",
            file: "src/foreign.ts", line: 1, claim: "foreign bug", acceptanceCriteria: "fix",
            rubricId: "owlgate/reviewer-foreign", status: "overruled", dispute: "no", rulingReason: "ok",
          });
          const planId = `plan-${cid}`;
          store.upsertCase({
            caseId: planId, role: "oracle", kind: "plan", repo: rp, branch: "feat/one",
            worktreePath: wt, status: "approve", round: 1, baseSha: null, lastReviewedSha: null,
            planPath: "/tmp/plan-a.md", planHash: "hash-a", createdAt: isoDaysAgo(7), updatedAt: isoDaysAgo(7, 10),
          });
          store.upsertRound({
            caseId: planId, round: 1, headSha: null, trigger: "manual", ruleIndex: 1, reason: "plan",
            agent: "claude", model: "opus", effort: "high", family: "claude",
            orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
            result: JSON.stringify({ result: "APPROVE", effective_result: "APPROVE", plan_hash: "hash-a" }),
            startedAt: isoDaysAgo(7), endedAt: isoDaysAgo(7, 10),
          });
          const decId = `dec-${cid}`;
          store.upsertCase({
            caseId: decId, role: "oracle", kind: "decide", repo: rp, branch: "feat/one",
            worktreePath: wt, status: "decided", round: 1, baseSha: null, lastReviewedSha: null,
            planPath: null, planHash: null, createdAt: isoDaysAgo(4), updatedAt: isoDaysAgo(4, 10),
          });
          store.upsertDelegationDecision({
            caseId: decId, leaseId: null, route: "lease", optionId: "opt_x", confidence: "low",
            rationale: "foreign", compensationJson: null, reviewStatus: "pending", reviewedAt: null, createdAt: isoDaysAgo(4, 10),
          });
        }
      } finally {
        store.close();
      }

      const customSince = isoDaysAgo(15);
      const env = { HOME: homeDir };
      const resFromLinked = await runCli(["report", "--project", "--since", customSince, "--usage"], { cwd: repoALinked, v1DbPath: dbPath, env });
      const resFromRepoRoot = await runCli(["report", "--repo-root", repoA, "--since", customSince, "--usage"], { cwd: root, v1DbPath: dbPath, env });
      for (const res of [resFromLinked, resFromRepoRoot]) {
        expect(res.exitCode).toBe(0);
        expect(res.output.warnings?.[0]).toContain("Excluded 1 removed worktree path(s)");
        expect(res.output.data?.["scope"]).toMatchObject({ mode: "project", repo: "local/demo", days: null });
        expect(res.output.data?.["reviews"]).toMatchObject({ total: 3, passed: 3, blocked: 0, withApprovedPlan: 1 });
        expect((res.output.data?.["planCoverage"] as readonly { caseId: string; planCaseId: string | null }[]).find((p) => p.caseId === "rev-a1")?.planCaseId).toBe("plan-a1");
        expect((res.output.data?.["delegationDecisions"] as readonly { caseId: string }[]).map((d) => d.caseId)).toEqual(["dec-a1"]);
        expect((res.output.data?.["activity"] as { dispatchedReviewerRounds: number }).dispatchedReviewerRounds).toBe(3);
        expect(res.output.data?.["usage"]).toMatchObject({ sessions: 1, totalTokens: 1500 });
        expect(res.output.data?.["quality"]).toEqual({
          reviewedCases: 3,
          firstPassCount: 2,
          averageRounds: 1.3,
          medianRoundDurationMs: 50_000,
          multiRoundBlockers: 1,
          hotspotFiles: [
            { file: "src/alpha.ts", casesCount: 2, findingsCount: 2, blockerCount: 0 },
            { file: "src/zeta.ts", casesCount: 2, findingsCount: 2, blockerCount: 2 },
          ],
          rubricStats: [
            { rubricId: "owlgate/reviewer-r3", total: 1, overruled: 1, effectiveFalsePositiveRate: 1 },
            { rubricId: "owlgate/reviewer-r1", total: 2, overruled: 0, effectiveFalsePositiveRate: 0 },
            { rubricId: "owlgate/reviewer-r2", total: 2, overruled: 0, effectiveFalsePositiveRate: 0 },
            { rubricId: "owlgate/reviewer-r4", total: 1, overruled: 0, effectiveFalsePositiveRate: 0 },
            { rubricId: "owlgate/reviewer-r5", total: 1, overruled: 0, effectiveFalsePositiveRate: 0 },
          ],
        });
        const allRoleRubrics = (res.output.data?.["rubricStats"] as readonly { rubricId: string }[]).map((r) => r.rubricId);
        expect(allRoleRubrics).toContain("owlgate/oracle-plan-sharpen");
        expect(allRoleRubrics).toContain("owlgate/reviewer-r6");
        expect(allRoleRubrics).not.toContain("owlgate/reviewer-foreign");
      }

      const trimStore = new SqliteV1Store(dbPath);
      try {
        for (const cid of ["rev-b1", "plan-rev-b1", "dec-rev-b1", "rev-nested-same", "plan-rev-nested-same", "dec-rev-nested-same"]) {
          trimStore.db.prepare("DELETE FROM delegation_decisions WHERE case_id = ?").run(cid);
          trimStore.db.prepare("DELETE FROM findings WHERE case_id = ?").run(cid);
          trimStore.db.prepare("DELETE FROM rounds WHERE case_id = ?").run(cid);
          trimStore.db.prepare("DELETE FROM cases WHERE case_id = ?").run(cid);
        }
      } finally {
        trimStore.close();
      }
      rmSync(repoB, { recursive: true, force: true });
      rmSync(nestedSameNameRepo, { recursive: true, force: true });

      const resNoOtherConflict = await runCli(["report", "--project", "--days", "30"], { cwd: repoA, v1DbPath: dbPath, env });
      expect(resNoOtherConflict.exitCode).toBe(0);
      expect(resNoOtherConflict.output.data?.["scope"]).toMatchObject({ mode: "project", repo: "local/demo", days: 30 });
      expect(resNoOtherConflict.output.warnings?.[0]).toContain("Excluded 1 removed worktree path(s)");
      expect((resNoOtherConflict.output.data?.["quality"] as { reviewedCases: number }).reviewedCases).toBe(3);

      runGit(repoA, ["remote", "add", "origin", "https://github.com/owner/demo.git"]);
      const resOriginBacked = await runCli(["report", "--repo-root", repoALinked, "--days", "30"], { cwd: root, v1DbPath: dbPath, env });
      expect(resOriginBacked.exitCode).toBe(0);
      expect(resOriginBacked.output.data?.["scope"]).toMatchObject({ mode: "project", repo: "owner/demo", days: 30 });
      expect(resOriginBacked.output.warnings?.[0]).toContain("Excluded 1 removed worktree path(s)");
      expect((resOriginBacked.output.data?.["quality"] as { reviewedCases: number }).reviewedCases).toBe(3);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("canonicalizes mixed-case Windows drive paths identically across `report --project` and `report --repo-root`", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-win-drive-report-"));
    const dbPath = join(dir, "win.sqlite");
    const homeDir = join(dir, "home");
    const winPrimaryUpper = "C:\\Work\\Demo";
    const winPrimaryLower = "c:/work/demo";
    const winLinkedLower = "c:/work/demo-link";
    const winLinkedMixed = "C:\\work\\DEMO-link";
    const winOtherLive = "C:/Other/Demo";
    const winNestedSub = "C:\\Work\\Demo\\vendor\\sub";
    const since = "2026-12-11T08:00:00Z";
    const started = "2026-12-11T09:00:00Z";
    const ended = "2026-12-11T09:00:30Z";
    try {
      const codexDir = join(homeDir, ".codex", "sessions", "2026", "12", "11");
      mkdirSync(codexDir, { recursive: true });
      writeFileSync(
        join(codexDir, "rollout-win-primary.jsonl"),
        [
          JSON.stringify({ timestamp: started, type: "session_meta", payload: { cwd: winPrimaryUpper, id: "win-sess-1" } }),
          JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 1234 } } } }),
        ].join("\n"),
        "utf8",
      );
      writeFileSync(
        join(codexDir, "rollout-win-other.jsonl"),
        [
          JSON.stringify({ timestamp: started, type: "session_meta", payload: { cwd: "C:\\Other\\Demo", id: "win-sess-other" } }),
          JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { total_tokens: 9999 } } } }),
        ].join("\n"),
        "utf8",
      );

      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "plan-win-1", role: "oracle", kind: "plan", repo: "local/demo", branch: "feat/old-name",
          worktreePath: winPrimaryLower, status: "approve", round: 1, baseSha: null, lastReviewedSha: "aaa111",
          planPath: "C:\\Temp\\win-plan.md", planHash: "win-ph", createdAt: since, updatedAt: "2026-12-11T08:10:00Z",
        });
        store.upsertRound({
          caseId: "plan-win-1", round: 1, headSha: null, trigger: "manual", ruleIndex: 1, reason: "plan",
          agent: "claude", model: "opus", effort: "high", family: "claude",
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
          result: JSON.stringify({ result: "APPROVE", effective_result: "APPROVE", plan_hash: "win-ph" }),
          startedAt: since, endedAt: "2026-12-11T08:10:00Z",
        });

        store.upsertCase({
          caseId: "rev-win-primary", role: "reviewer", kind: "review", repo: "local/demo", branch: "feat/new-name",
          worktreePath: winPrimaryUpper, status: "pass", round: 1, baseSha: "000", lastReviewedSha: "bbb222",
          planPath: "c:/temp/win-plan.md", planHash: "win-ph", createdAt: started, updatedAt: ended,
        });
        store.upsertRound({
          caseId: "rev-win-primary", round: 1, headSha: "bbb222", trigger: "manual", ruleIndex: 1, reason: "r1",
          agent: "codex", model: "gpt-6.2", effort: "high", family: "openai",
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: "win-sess-1",
          result: JSON.stringify({ verdict: "PASS", summary: "ok" }),
          startedAt: started, endedAt: ended,
        });
        store.upsertFinding({
          caseId: "rev-win-primary", findingId: "W1", firstRound: 1, lastRound: 1, severity: "minor",
          file: "src\\win.ts", line: 10, claim: "win finding 1", acceptanceCriteria: null,
          rubricId: "owlgate/reviewer-lean-diff", status: "open", dispute: null, rulingReason: null,
        });

        store.upsertCase({
          caseId: "rev-win-linked", role: "reviewer", kind: "review", repo: "local/demo", branch: "feat/link",
          worktreePath: winLinkedLower, status: "pass", round: 1, baseSha: "000", lastReviewedSha: "ccc333",
          planPath: null, planHash: null, createdAt: started, updatedAt: ended,
        });
        store.upsertRound({
          caseId: "rev-win-linked", round: 1, headSha: "ccc333", trigger: "manual", ruleIndex: 1, reason: "r1",
          agent: "codex", model: "gpt-6.2", effort: "high", family: "openai",
          orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: null,
          result: JSON.stringify({ verdict: "PASS", summary: "ok link" }),
          startedAt: started, endedAt: ended,
        });
        store.upsertFinding({
          caseId: "rev-win-linked", findingId: "W2", firstRound: 1, lastRound: 1, severity: "minor",
          file: "src/win.ts", line: 22, claim: "win finding 2", acceptanceCriteria: null,
          rubricId: "owlgate/reviewer-lean-diff", status: "open", dispute: null, rulingReason: null,
        });

        store.upsertCase({
          caseId: "dec-win-linked", role: "oracle", kind: "decide", repo: "local/demo", branch: "feat/link",
          worktreePath: winLinkedMixed, status: "decided", round: 1, baseSha: null, lastReviewedSha: null,
          planPath: null, planHash: null, createdAt: started, updatedAt: ended,
        });
        store.upsertDelegationDecision({
          caseId: "dec-win-linked", leaseId: null, route: "lease", optionId: "opt_win", confidence: "high",
          rationale: "ok", compensationJson: null, reviewStatus: "pending", reviewedAt: null, createdAt: ended,
        });

        for (const [cid, wt, sess] of [
          ["rev-win-other", winOtherLive, "win-sess-other"],
          ["rev-win-nested", winNestedSub, null],
        ] as const) {
          store.upsertCase({
            caseId: cid, role: "reviewer", kind: "review", repo: "local/demo", branch: "main",
            worktreePath: wt, status: "block", round: 1, baseSha: "999", lastReviewedSha: "888",
            planPath: null, planHash: null, createdAt: started, updatedAt: ended,
          });
          store.upsertRound({
            caseId: cid, round: 1, headSha: "888", trigger: "manual", ruleIndex: 1, reason: "r1",
            agent: "codex", model: "gpt-6.2", effort: "high", family: "openai",
            orcaRunId: null, orcaTaskId: null, orcaDispatchId: null, terminalHandle: null, sessionId: sess,
            result: JSON.stringify({ verdict: "BLOCK", summary: "foreign" }),
            startedAt: started, endedAt: ended,
          });
          store.upsertFinding({
            caseId: cid, findingId: "WF", firstRound: 1, lastRound: 1, severity: "blocker",
            file: "src/win.ts", line: 1, claim: "foreign", acceptanceCriteria: "fix",
            rubricId: "owlgate/reviewer-new-comments", status: "open", dispute: null, rulingReason: null,
          });
          const decId = `dec-${cid}`;
          store.upsertCase({
            caseId: decId, role: "oracle", kind: "decide", repo: "local/demo", branch: "main",
            worktreePath: wt, status: "decided", round: 1, baseSha: null, lastReviewedSha: null,
            planPath: null, planHash: null, createdAt: started, updatedAt: ended,
          });
          store.upsertDelegationDecision({
            caseId: decId, leaseId: null, route: "lease", optionId: "opt_bad", confidence: "low",
            rationale: "foreign", compensationJson: null, reviewStatus: "pending", reviewedAt: null, createdAt: ended,
          });
        }
      } finally {
        store.close();
      }

      const normWin = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      const fakeWinDeps: ReportGitDeps = {
        isDirectory: (d) => ["c:/work/demo", "c:/work/demo-link", "c:/other/demo", "c:/work/demo/vendor/sub"].includes(normWin(d)),
        pathExists: (d) => ["c:/work/demo", "c:/work/demo-link", "c:/other/demo", "c:/work/demo/vendor/sub"].includes(normWin(d)),
        resolveRepoRoot: (d) => {
          const n = normWin(d);
          if (n === "c:/work/demo") return "C:/Work/Demo";
          if (n === "c:/work/demo-link") return "C:/Work/demo-link";
          if (n === "c:/other/demo") return "C:/Other/Demo";
          if (n === "c:/work/demo/vendor/sub") return "C:/Work/Demo/vendor/sub";
          throw new Error(`Unknown repo ${d}`);
        },
        resolveOriginUrl: () => null,
        resolvePrimaryRepoName: () => "demo",
        resolveEffectivePrimaryRoot: (d) => {
          const n = normWin(d);
          if (n === "c:/work/demo" || n === "c:/work/demo-link") return "C:\\Work\\Demo";
          if (n === "c:/other/demo") return "C:\\Other\\Demo";
          if (n === "c:/work/demo/vendor/sub") return "C:\\Work\\Demo\\vendor\\sub";
          return null;
        },
        readRegisteredLinkedWorktreePaths: (p) => (normWin(p) === "c:/work/demo" ? ["C:\\Work\\demo-link"] : []),
        isRenamedWorktreeLineage: (wt, plan, headSha) => normWin(wt) === "c:/work/demo" && plan.branch === "feat/old-name" && headSha === "bbb222",
      };

      const byProject = handleV1Report(
        parseCliArgs(["report", "--project", "--since", since, "--usage"]),
        { cwd: winPrimaryUpper, v1DbPath: dbPath, env: { HOME: homeDir } },
        fakeWinDeps,
      );
      const byRepoRoot = handleV1Report(
        parseCliArgs(["report", "--repo-root", winLinkedLower, "--since", since, "--usage"]),
        { cwd: "D:\\Scratch", v1DbPath: dbPath, env: { HOME: homeDir } },
        fakeWinDeps,
      );

      expect(byProject.exitCode).toBe(0);
      expect(byRepoRoot.exitCode).toBe(0);
      expect(byProject.output.data).toEqual(byRepoRoot.output.data);
      expect(byProject.output.data?.["reviews"]).toMatchObject({ total: 2, passed: 2, blocked: 0, withApprovedPlan: 1 });
      expect((byProject.output.data?.["planCoverage"] as readonly { caseId: string; planCaseId: string | null }[])).toEqual(
        expect.arrayContaining([
          { caseId: "rev-win-primary", branch: "feat/new-name", planCaseId: "plan-win-1", unconfirmed: false },
          { caseId: "rev-win-linked", branch: "feat/link", planCaseId: null, unconfirmed: false },
        ]),
      );
      expect((byProject.output.data?.["delegationDecisions"] as readonly { caseId: string }[]).map((d) => d.caseId)).toEqual(["dec-win-linked"]);
      expect((byProject.output.data?.["activity"] as { dispatchedReviewerRounds: number }).dispatchedReviewerRounds).toBe(2);
      expect(byProject.output.data?.["usage"]).toMatchObject({ sessions: 1, totalTokens: 1234 });
      expect((byProject.output.data?.["rubricStats"] as readonly { rubricId: string; total: number }[])).toEqual([
        expect.objectContaining({ rubricId: "owlgate/reviewer-lean-diff", total: 2 }),
      ]);
      expect(byProject.output.data?.["quality"]).toEqual({
        reviewedCases: 2,
        firstPassCount: 2,
        averageRounds: 1,
        medianRoundDurationMs: 30_000,
        multiRoundBlockers: 0,
        hotspotFiles: [{ file: "src/win.ts", casesCount: 2, findingsCount: 2, blockerCount: 0 }],
        rubricStats: [{ rubricId: "owlgate/reviewer-lean-diff", total: 2, overruled: 0, effectiveFalsePositiveRate: 0 }],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
