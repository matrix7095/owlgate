import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { handleCheckPush } from "../../src/apps/cli/commands/check-push-cmd.js";
import { executeDecideReview } from "../../src/apps/shared/delegation-ops.js";
import { validateOracleConclusionSemantics } from "../../src/kernel/oracle-roles.js";

const tempDirs: string[] = [];
afterEach(() => { while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true }); });

function createRepo(format: "sha1" | "sha256") {
  const root = mkdtempSync(join(tmpdir(), `owlgate-${format}-`)); tempDirs.push(root);
  const dir = join(root, "repo"), dbPath = join(root, "v1.sqlite");
  mkdirSync(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const commit = (file: string, message: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${message}\n`, "utf8");
    git("add", "."); git("commit", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", `--object-format=${format}`, "-b", "main");
  git("config", "user.name", "Test"); git("config", "user.email", "t@e.com"); git("config", "commit.gpgsign", "false");
  const env = { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: join(root, "missing-global.yaml") };
  const push = (stdinText: string) => handleCheckPush(
    { positionals: ["check-push", "elsewhere"], flags: new Map([["stdin", true]]), json: false }, { cwd: dir, v1DbPath: dbPath, env, stdinText },
  );
  return { dir, dbPath, git, commit, push };
}

describe.each([["sha1", 40], ["sha256", 64]] as const)("%s repository", (format, length) => {
  const zero = "0".repeat(length);

  it("lets a branch deletion through and checks a new branch from an empty tree", () => {
    const { commit, push } = createRepo(format);
    const docs = commit("docs/a.md", "docs only");
    expect(docs).toHaveLength(length);
    expect(push(`(delete) ${zero} refs/heads/old ${docs}\n`).output.data).toMatchObject({ allowed: true, reason: "branch_deletion_only" });
    expect(push(`refs/heads/main ${docs} refs/heads/main ${zero}\n`).output.data).toMatchObject({ allowed: true, reason: "policy_skip" });

    const code = commit("src/app.ts", "export const a = 1;");
    const reminded = push(`refs/heads/main ${code} refs/heads/main ${zero}\n`);
    expect(reminded.exitCode).toBe(0);
    expect(reminded.output.data?.["reminders"]).toMatchObject([{ code: "UNREVIEWED_HEAD", headSha: code }]);
  });

  it("accepts the full base commit in a delegated decision and rolls it back", () => {
    const { dir, dbPath, git, commit } = createRepo(format);
    const baseSha = commit("src/app.ts", "before");
    const compensation = { kind: "git_revert" as const, base_sha: baseSha, summary: "revert" };
    const conclusion = { kind: "decide", result: "DECIDE", option_id: "a", confidence: "high", rationale: "r", rollback_plan: "revert", compensation };
    expect(validateOracleConclusionSemantics(conclusion, { kind: "decide", validOptionIds: ["a", "b"] })).toMatchObject({ ok: true });

    commit("src/app.ts", "after\n\nOwlGate-Decision: dec-1");
    const store = new SqliteV1Store(dbPath), now = new Date().toISOString();
    store.upsertCase({
      caseId: "dec-1", role: "oracle", kind: "decide", repo: "", branch: "main", worktreePath: dir, status: "pass", round: 1,
      baseSha, lastReviewedSha: null, planPath: null, planHash: null, createdAt: now, updatedAt: now,
    });
    store.upsertDelegationDecision({
      caseId: "dec-1", leaseId: null, route: "lease", optionId: "a", confidence: "high", rationale: "r",
      compensationJson: JSON.stringify(compensation), reviewStatus: "pending", reviewedAt: null, createdAt: now,
    });
    store.close();
    const res = executeDecideReview({ caseId: "dec-1", accept: false, rollback: true, v1DbPath: dbPath });
    expect(res).toMatchObject({ ok: true, exitCode: 0, data: { reviewStatus: "rolled_back", executed: true } });
    expect(git("diff", "--stat", baseSha, "HEAD")).toBe("");
  });
});
