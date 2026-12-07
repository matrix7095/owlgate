import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { REMOVED_COMMAND_HINTS, runCli, runCliMain } from "../../src/apps/cli/index.js";

const ALL_15_REMOVED_COMMANDS = [
  "submit",
  "plan-review",
  "decision",
  "show",
  "dismiss",
  "verify-push",
  "attest",
  "merge",
  "audit",
  "ketchup",
  "trail",
  "insights",
  "key",
  "forge",
  "self",
] as const;

describe("Phase 7: §11 removed v0 command hints, v1 status/report/config", () => {
  it("rejects all 15 removed v0 commands with 未知命令 and exact v1 replacement hint (no aliases)", async () => {
    expect(typeof runCliMain).toBe("function");
    expect(Object.keys(REMOVED_COMMAND_HINTS).sort()).toEqual([...ALL_15_REMOVED_COMMANDS].sort());

    for (const cmd of ALL_15_REMOVED_COMMANDS) {
      const resJson = await runCli([cmd, "--json"]);
      expect(resJson.exitCode, `command "${cmd}" should exit 1`).toBe(1);
      expect(resJson.output.ok).toBe(false);
      expect(resJson.output.error?.code).toBe("UNKNOWN_COMMAND");
      expect(resJson.output.error?.message).toContain("未知命令");
      expect(resJson.output.error?.message).toContain(REMOVED_COMMAND_HINTS[cmd]!);
      expect(resJson.output.error?.next_command).toBe(REMOVED_COMMAND_HINTS[cmd]);

      const resPlain = await runCli([cmd]);
      expect(resPlain.exitCode).toBe(1);
      expect(resPlain.plainText).toContain("未知命令");
      expect(resPlain.plainText).toContain(REMOVED_COMMAND_HINTS[cmd]!);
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
        expect.objectContaining({ total: 1, skipped: 1 }),
      );
      expect(rep.output.data?.["oracles"]).toEqual(
        expect.objectContaining({ total: 1, decisions: 1 }),
      );

      const cfgShow = await runCli(["config", "show", "--json"], { cwd: dir });
      expect(cfgShow.exitCode).toBe(0);
      expect(cfgShow.output.data?.["source"]).toBe("default");

      const cfgSet = await runCli(["config", "set", "enforce", "false", "--json"], { cwd: dir });
      expect(cfgSet.exitCode).toBe(0);
      expect(readFileSync(join(dir, ".owlgate", "policy.yaml"), "utf8")).toContain("enforce: false");

      const cfgBad = await runCli(
        ["config", "set", "review.reviewer_family", "invalid_mode", "--json"],
        { cwd: dir },
      );
      expect(cfgBad.exitCode).toBe(2);
      expect(cfgBad.output.error?.code).toBe("INVALID_POLICY_VALUE");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
