import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runGit } from "../../src/adapters/git/index.js";
import { normalizeWorktreePath } from "../../src/adapters/fs/path.js";
import { readRemindDbState } from "../../src/adapters/sqlite/readonly.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { makeCaseRecord, makeRoundRecord } from "../../src/usecases/records.js";
import { resolveRepoContext } from "../../src/usecases/repo.js";

function parsePlain(plainText: string | undefined): Record<string, any> {
  return JSON.parse(plainText ?? "") as Record<string, any>;
}

function initGitRepo(baseDir: string, branch = "feat/demo"): string {
  const repoDir = join(baseDir, "repo");
  mkdirSync(repoDir, { recursive: true });
  runGit(repoDir, ["init", "-b", "main"]);
  runGit(repoDir, ["config", "user.name", "OwlGate Test"]);
  runGit(repoDir, ["config", "user.email", "test@owlgate.local"]);
  writeFileSync(join(repoDir, "README.md"), "# Demo\n", "utf8");
  writeFileSync(join(repoDir, "src.ts"), "export const a = 1;\n", "utf8");
  runGit(repoDir, ["add", "."]);
  runGit(repoDir, ["commit", "-m", "initial"]);
  if (branch !== "main") {
    runGit(repoDir, ["checkout", "-b", branch]);
  }
  return repoDir;
}

// Repository rules win over the user's; neither lifts plan confirmation or evidence.
const PLAN_THRESHOLD = "repo > user > default";

describe("CLI `owlgate remind` & read-only SQLite adapter", () => {
  beforeEach(() => {
    vi.stubEnv("GIT_CONFIG_GLOBAL", join(tmpdir(), "owlgate-no-global-gitconfig"));
    vi.stubEnv("GIT_CONFIG_COUNT", "0");
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("ignores inherited history without consuming the first real edit's reminder", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-remind-clean-"));
    try {
      const cwd = initGitRepo(tmp, "main");
      writeFileSync(join(cwd, "src.ts"), "export const a = 2;\n");
      runGit(cwd, ["commit", "-am", "update main"]);
      runGit(cwd, ["checkout", "-b", "research"]);
      const turn = () => runCli(["remind", "--client", "agy", "--event", "turn_start"], {
        cwd, stateDir: tmp, v1DbPath: join(tmp, "db"), env: {},
        stdinText: JSON.stringify({ conversationId: "one", invocationNum: 0 }),
      });
      expect((await turn()).output.data).toMatchObject({ emitted: false, reason: "nothing_to_remind" });
      writeFileSync(join(cwd, "src.ts"), "export const a = 3;\n");
      expect((await turn()).output.data).toMatchObject({ kind: "missing_plan" });
      expect((await turn()).output.data).toMatchObject({ emitted: false });
      runGit(cwd, ["switch", "--discard-changes", "--orphan", "unrelated"]);
      runGit(cwd, ["commit", "--allow-empty", "-m", "independent root"]);
      expect((await turn()).output.data).toMatchObject({ emitted: false, reason: "git_state_unknown" });
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });

  it("suppresses only the active worktree's fresh current review and still notices new edits", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-remind-running-"));
    try {
      const cwd = initGitRepo(tmp), v1DbPath = join(tmp, "owlgate.v1.sqlite");
      writeFileSync(join(cwd, "src.ts"), "export const a = 2;\n");
      runGit(cwd, ["commit", "-am", "update"]);
      const rc = resolveRepoContext(cwd), headSha = runGit(cwd, ["rev-parse", "HEAD"]);
      const turn = async (session_id: string) => (await runCli(["remind", "--client", "claude", "--event", "turn_start"], {
        cwd, stateDir: tmp, v1DbPath, env: {}, stdinText: JSON.stringify({ session_id }),
      })).output.data;
      const store = new SqliteV1Store(v1DbPath);
      try {
        const now = new Date().toISOString(), caseId = "rev-current";
        const running = makeCaseRecord({ ...rc, caseId, role: "reviewer", kind: "review", status: "running", round: 2 });
        const round = makeRoundRecord({ caseId, headSha, round: 2, trigger: "manual", startedAt: now, reason: "default" });
        store.upsertCase(running);
        store.upsertRound(round);
        expect(await turn("author")).toMatchObject({ emitted: false });
        writeFileSync(join(cwd, "edit.ts"), "export const b = 1;");
        expect(await turn("author")).toMatchObject({ kind: "missing_plan" });
        store.upsertCase(makeCaseRecord({ ...rc, caseId: "plan-ready", role: "oracle", kind: "plan", status: "approve", round: 1 }));
        expect(await turn("author")).toMatchObject({ emitted: false });
        for (const mismatch of [{ branch: "other" }, { repo: "other" }, { worktreePath: join(tmp, "other") }, { updatedAt: "2000-01-01T00:00:00Z" }]) {
          store.upsertCase({ ...running, ...mismatch });
          expect(await turn(JSON.stringify(mismatch))).toMatchObject({ kind: "unreviewed_commits" });
        }
        store.upsertCase(running);
        store.upsertRound({ ...round, round: 1, endedAt: now });
        store.upsertRound({ ...round, headSha: "other" });
        expect(await turn("author")).toMatchObject({ kind: "unreviewed_commits" });
      } finally { store.close(); }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });

  it("never creates SQLite DB when absent and defaults guidance to enabled", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-remind-nodb-"));
    try {
      const repoDir = initGitRepo(tmp);
      const dbPath = join(tmp, "missing", "owlgate.v1.sqlite");
      const stateDir = join(tmp, "state");

      expect(readRemindDbState(dbPath, {})).toBeNull();
      expect(existsSync(dbPath)).toBe(false);

      const res = await runCli(["remind", "--client", "claude", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s1", source: "startup" }),
        env: {},
      });
      expect(res.exitCode).toBe(0);
      expect(existsSync(dbPath)).toBe(false);
      const parsed = parsePlain(res.plainText) as {
        hookSpecificOutput?: { hookEventName?: string; additionalContext?: string };
      };
      expect(parsed.hookSpecificOutput?.hookEventName).toBe("SessionStart");
      expect(parsed.hookSpecificOutput?.additionalContext).toContain("owlgate oracle plan");
      expect(parsed.hookSpecificOutput?.additionalContext).toContain("owlgate review");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("suppresses when guidance=0, OWLGATE_ACTIVE=1, live worker terminal, spec marker, or agy invocationNum > 0", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-remind-guards-"));
    try {
      const repoDir = initGitRepo(tmp);
      const dbPath = join(tmp, "owlgate.v1.sqlite");
      const stateDir = join(tmp, "state");
      const nowIso = new Date().toISOString();
      const staleIso = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
      const store = new SqliteV1Store(dbPath);
      try {
        store.setSetting("guidance", "0");
      } finally {
        store.close();
      }

      const rOff = await runCli(["remind", "--client", "claude", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s1", source: "startup" }),
        env: {},
      });
      expect(rOff.exitCode).toBe(0);
      expect(parsePlain(rOff.plainText)).toEqual({});

      const store2 = new SqliteV1Store(dbPath);
      try {
        store2.setSetting("guidance", "1");
        store2.upsertCase({
          caseId: "rev-live",
          role: "reviewer",
          kind: "review",
          repo: `local/${basename(repoDir)}`,
          branch: "feat/demo",
          worktreePath: normalizeWorktreePath(repoDir),
          status: "running",
          round: 1,
          baseSha: "aaa",
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        store2.upsertRound({
          caseId: "rev-live",
          round: 1,
          headSha: "bbb",
          trigger: "manual",
          ruleIndex: null,
          reason: "default",
          agent: "codex",
          model: "gpt",
          effort: "high",
          family: "openai",
          orcaRunId: "run-1",
          orcaTaskId: "task-1",
          orcaDispatchId: "disp-1",
          terminalHandle: "term-live-worker",
          sessionId: null,
          result: null,
          startedAt: nowIso,
          endedAt: null,
        });

        store2.upsertCase({
          caseId: "rev-stale",
          role: "reviewer",
          kind: "review",
          repo: `local/${basename(repoDir)}`,
          branch: "feat/other",
          worktreePath: normalizeWorktreePath(join(tmp, "other-wt")),
          status: "running",
          round: 1,
          baseSha: "aaa",
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: staleIso,
          updatedAt: staleIso,
        });
        store2.upsertRound({
          caseId: "rev-stale",
          round: 1,
          headSha: "ccc",
          trigger: "manual",
          ruleIndex: null,
          reason: "default",
          agent: "codex",
          model: "gpt",
          effort: "high",
          family: "openai",
          orcaRunId: "run-2",
          orcaTaskId: "task-2",
          orcaDispatchId: "disp-2",
          terminalHandle: "term-stale-worker",
          sessionId: null,
          result: null,
          startedAt: staleIso,
          endedAt: null,
        });
      } finally {
        store2.close();
      }

      const rActiveEnv = await runCli(["remind", "--client", "claude", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s1", source: "compact" }),
        env: { OWLGATE_ACTIVE: "1" },
      });
      expect(parsePlain(rActiveEnv.plainText)).toEqual({});

      const rLiveTerm = await runCli(["remind", "--client", "claude", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s1", source: "compact" }),
        env: { ORCA_TERMINAL_HANDLE: "term-live-worker" },
      });
      expect(parsePlain(rLiveTerm.plainText)).toEqual({});

      const chatStore = new SqliteV1Store(dbPath);
      try {
        const nowChatIso = new Date().toISOString();
        chatStore.upsertCase({
          caseId: "rev-live-chat-remind",
          role: "reviewer",
          kind: "review",
          repo: "local/repo",
          branch: "feat/x",
          worktreePath: repoDir,
          status: "running",
          round: 1,
          baseSha: null,
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: nowChatIso,
          updatedAt: nowChatIso,
        });
        chatStore.upsertRound({
          caseId: "rev-live-chat-remind",
          round: 1,
          headSha: "ccc",
          trigger: "manual",
          ruleIndex: 0,
          reason: "running chat worker",
          agent: "antigravity",
          model: "gemini-4-carbon",
          effort: "high",
          family: "gemini",
          orcaRunId: "run-chat",
          orcaTaskId: "task-chat",
          orcaDispatchId: "disp-chat",
          terminalHandle: "orca_session_id:chat-live-worker",
          sessionId: null,
          result: null,
          startedAt: nowChatIso,
          endedAt: null,
        });
      } finally {
        chatStore.close();
      }
      const rLiveChat = await runCli(["remind", "--client", "agy", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s-chat", source: "compact" }),
        env: { ORCA_AGENT_SESSION_ID: "chat-live-worker" },
      });
      expect(parsePlain(rLiveChat.plainText)).toEqual({});

      const rStaleTermLiveChat = await runCli(["remind", "--client", "agy", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s-chat-mixed", source: "compact" }),
        env: { ORCA_TERMINAL_HANDLE: "term-stale-worker", ORCA_AGENT_SESSION_ID: "chat-live-worker" },
      });
      expect(parsePlain(rStaleTermLiveChat.plainText)).toEqual({});

      const rStaleTerm = await runCli(["remind", "--client", "claude", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s1", source: "compact" }),
        env: { ORCA_TERMINAL_HANDLE: "term-stale-worker" },
      });
      expect(parsePlain(rStaleTerm.plainText).hookSpecificOutput?.additionalContext).toContain("owlgate oracle plan");

      const rStartupWin = await runCli(["remind", "--client", "claude", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s-new", source: "startup" }),
        env: {},
      });
      expect(parsePlain(rStartupWin.plainText)).toEqual({});

      const rCompact = await runCli(["remind", "--client", "claude", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "s-author", source: "compact" }),
        env: {},
      });
      expect(parsePlain(rCompact.plainText).hookSpecificOutput?.additionalContext).toContain("owlgate review");

      writeFileSync(join(repoDir, "src.ts"), "export const a = 2;\n", "utf8");
      const rSpec = await runCli(["remind", "--client", "codex", "--event", "turn_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({
          cwd: repoDir,
          session_id: "s-spec",
          prompt: "# OwlGate Reviewer\n请将结论写入 conclusion.json",
        }),
        env: {},
      });
      expect(parsePlain(rSpec.plainText)).toEqual({});

      const rAgyLoop = await runCli(["remind", "--client", "agy", "--event", "turn_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({
          cwd: repoDir,
          conversationId: "conv-1",
          invocationNum: 1,
          lastUserInput: "继续实现",
        }),
        env: {},
      });
      expect(parsePlain(rAgyLoop.plainText)).toEqual({});
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("isolates multi-worktree running cases, skips policy-exempt docs, reminds missing plan & unreviewed commits with debounce", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-remind-flow-"));
    try {
      const repoA = initGitRepo(tmp, "feat/work-a");
      const wtB = join(tmp, "wt-b");
      runGit(repoA, ["worktree", "add", "-b", "feat/work-b", wtB, "main"]);

      const dbPath = join(tmp, "owlgate.v1.sqlite");
      const stateDir = join(tmp, "state");
      const nowIso = new Date().toISOString();

      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "rev-a",
          role: "reviewer",
          kind: "review",
          repo: `local/${basename(repoA)}`,
          branch: "feat/work-a",
          worktreePath: normalizeWorktreePath(repoA),
          status: "running",
          round: 1,
          baseSha: "aaa",
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } finally {
        store.close();
      }

      const rWtBStart = await runCli(["remind", "--client", "codex", "--event", "session_start"], {
        cwd: wtB,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: wtB, session_id: "sess-b", source: "startup" }),
        env: {},
      });
      expect(parsePlain(rWtBStart.plainText).hookSpecificOutput?.additionalContext).toContain("owlgate oracle plan");

      writeFileSync(join(wtB, "README.md"), "# Demo updated\n", "utf8");
      const rDocsOnly = await runCli(["remind", "--client", "claude", "--event", "turn_start"], {
        cwd: wtB,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: wtB, session_id: "sess-b", prompt: "更新文档" }),
        env: {},
      });
      expect(parsePlain(rDocsOnly.plainText)).toEqual({});

      writeFileSync(join(wtB, "src.ts"), "export const a = 42;\n", "utf8");
      const rMissingPlan = await runCli(["remind", "--client", "agy", "--event", "turn_start"], {
        cwd: wtB,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({
          cwd: wtB,
          conversationId: "conv-b",
          invocationNum: 0,
          lastUserInput: "继续改代码",
        }),
        env: {},
      });
      const agyParsed = parsePlain(rMissingPlan.plainText) as {
        injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }>;
      };
      expect(agyParsed.injectSteps?.[0]?.systemMessage?.systemMessage).toContain("owlgate oracle plan");

      const rDebounced = await runCli(["remind", "--client", "agy", "--event", "turn_start"], {
        cwd: wtB,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({
          cwd: wtB,
          conversationId: "conv-b",
          invocationNum: 0,
          lastUserInput: "再改一点",
        }),
        env: {},
      });
      expect(parsePlain(rDebounced.plainText)).toEqual({});

      const debounceDir = join(stateDir, "remind-state");
      mkdirSync(debounceDir, { recursive: true });
      const { readdirSync } = await import("node:fs");
      for (const f of readdirSync(debounceDir)) {
        writeFileSync(join(debounceDir, f), "{ corrupt json", "utf8");
      }
      const rRecovered = await runCli(["remind", "--client", "agy", "--event", "turn_start"], {
        cwd: wtB,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({
          cwd: wtB,
          conversationId: "conv-b",
          invocationNum: 0,
          lastUserInput: "继续",
        }),
        env: {},
      });
      expect(parsePlain(rRecovered.plainText).injectSteps?.[0]?.systemMessage?.systemMessage).toContain(
        "owlgate oracle plan",
      );

      const storePlan = new SqliteV1Store(dbPath);
      try {
        storePlan.upsertCase({
          caseId: "plan-b",
          role: "oracle",
          kind: "plan",
          repo: `local/${basename(repoA)}`,
          branch: "feat/work-b",
          worktreePath: normalizeWorktreePath(wtB),
          status: "approve",
          round: 1,
          baseSha: null,
          lastReviewedSha: null,
          planPath: "/tmp/plan.md",
          planHash: "sha256-plan",
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } finally {
        storePlan.close();
      }
      const rAfterPlan = await runCli(["remind", "--client", "claude", "--event", "turn_start"], {
        cwd: wtB,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: wtB, session_id: "sess-b-new", prompt: "继续" }),
        env: {},
      });
      expect(parsePlain(rAfterPlan.plainText)).toEqual({});

      runGit(wtB, ["add", "."]);
      runGit(wtB, ["commit", "-m", "feat: add work"]);
      const headSha = runGit(wtB, ["rev-parse", "HEAD"]).trim();

      const rUnreviewed = await runCli(["remind", "--client", "claude", "--event", "turn_start"], {
        cwd: wtB,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: wtB, session_id: "sess-b-rev", prompt: "准备推代码" }),
        env: {},
      });
      expect(parsePlain(rUnreviewed.plainText).hookSpecificOutput?.additionalContext).toContain("owlgate review");

      const storePass = new SqliteV1Store(dbPath);
      try {
        storePass.upsertCase({
          caseId: "rev-b",
          role: "reviewer",
          kind: "review",
          repo: `local/${basename(repoA)}`,
          branch: "feat/work-b",
          worktreePath: normalizeWorktreePath(wtB),
          status: "pass",
          round: 1,
          baseSha: "main",
          lastReviewedSha: headSha,
          planPath: "/tmp/plan.md",
          planHash: "sha256-plan",
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } finally {
        storePass.close();
      }
      const rAfterPass = await runCli(["remind", "--client", "claude", "--event", "turn_start"], {
        cwd: wtB,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: wtB, session_id: "sess-b-after-pass", prompt: "推代码" }),
        env: {},
      });
      expect(parsePlain(rAfterPass.plainText)).toEqual({});
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports --client opencode output, spec-prompt suppression on session_start, and disabled signal", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-remind-opencode-"));
    try {
      const repoDir = initGitRepo(tmp, "feat/opencode");
      const dbPath = join(tmp, "owlgate.v1.sqlite");
      const stateDir = join(tmp, "state");

      const rStart = await runCli(["remind", "--client", "opencode", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "oc-1", source: "startup", prompt: "加个接口" }),
        env: {},
      });
      expect(rStart.exitCode).toBe(0);
      expect((parsePlain(rStart.plainText) as { text?: string }).text).toContain("[OwlGate Workflow Reminder]");
      expect((parsePlain(rStart.plainText) as { text?: string }).text).toContain(PLAN_THRESHOLD);
      expect((parsePlain(rStart.plainText) as { text?: string }).text).toContain("required confirmation or evidence");

      const rSpecStart = await runCli(["remind", "--client", "opencode", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({
          cwd: repoDir,
          session_id: "oc-spec",
          source: "startup",
          prompt: "# OwlGate Reviewer\nRead the case.",
        }),
        env: {},
      });
      expect(parsePlain(rSpecStart.plainText)).toEqual({});

      writeFileSync(join(repoDir, "api.ts"), "export const api = 1;");
      const rTurn = await runCli(["remind", "--client", "opencode", "--event", "turn_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "oc-1", prompt: "加个接口" }),
        env: {},
      });
      expect((parsePlain(rTurn.plainText) as { text?: string }).text).toContain("owlgate oracle plan");
      expect((parsePlain(rTurn.plainText) as { text?: string }).text).not.toContain(PLAN_THRESHOLD);

      const store = new SqliteV1Store(dbPath);
      try {
        store.setSetting("guidance", "0");
      } finally {
        store.close();
      }
      const rDisabled = await runCli(["remind", "--client", "opencode", "--event", "turn_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "oc-1", prompt: "加个接口" }),
        env: {},
      });
      expect(parsePlain(rDisabled.plainText)).toEqual({ disabled: true });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("supports --client pi output, spec-prompt suppression on session_start, and disabled signal", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-remind-pi-"));
    try {
      const repoDir = initGitRepo(tmp, "feat/pi");
      const dbPath = join(tmp, "owlgate.v1.sqlite");
      const stateDir = join(tmp, "state");

      const rStart = await runCli(["remind", "--client", "pi", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "pi-1", source: "startup", prompt: "实现 pi 支持" }),
        env: {},
      });
      expect(rStart.exitCode).toBe(0);
      expect((parsePlain(rStart.plainText) as { text?: string }).text).toContain("[OwlGate Workflow Reminder]");

      const rSpecStart = await runCli(["remind", "--client", "pi", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({
          cwd: repoDir,
          session_id: "pi-spec",
          source: "startup",
          prompt: "# OwlGate Oracle\nReview the plan.",
        }),
        env: {},
      });
      expect(parsePlain(rSpecStart.plainText)).toEqual({ suppressed: true });

      const rSpecTurn = await runCli(["remind", "--client", "pi", "--event", "turn_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({
          cwd: repoDir,
          session_id: "pi-1",
          prompt: "# OwlGate Reviewer\nInspect the diff.",
        }),
        env: {},
      });
      expect(parsePlain(rSpecTurn.plainText)).toEqual({ suppressed: true });

      const rActiveEnv = await runCli(["remind", "--client", "pi", "--event", "turn_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "pi-1", prompt: "normal prompt" }),
        env: { OWLGATE_ACTIVE: "1" },
      });
      expect(parsePlain(rActiveEnv.plainText)).toEqual({ suppressed: true });

      writeFileSync(join(repoDir, "pi.ts"), "export const pi = 3.14;");
      const rTurn = await runCli(["remind", "--client", "pi", "--event", "turn_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "pi-1", prompt: "实现 pi 支持" }),
        env: {},
      });
      expect((parsePlain(rTurn.plainText) as { text?: string }).text).toContain("owlgate oracle plan");

      const rOrdinaryEmpty = await runCli(["remind", "--client", "pi", "--event", "turn_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "pi-1", prompt: "继续实现" }),
        env: {},
      });
      expect(parsePlain(rOrdinaryEmpty.plainText)).toEqual({});

      const activeStore = new SqliteV1Store(dbPath);
      try {
        const nowIso = new Date().toISOString();
        activeStore.upsertCase({
          caseId: "rev-pi-active",
          role: "reviewer",
          kind: "review",
          repo: "local/repo",
          branch: "feat/pi",
          worktreePath: repoDir,
          status: "running",
          round: 1,
          baseSha: null,
          lastReviewedSha: null,
          planPath: null,
          planHash: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        activeStore.upsertRound({
          caseId: "rev-pi-active",
          round: 1,
          headSha: "a".repeat(40),
          trigger: "manual",
          ruleIndex: 0,
          reason: "review",
          agent: "pi",
          model: "magpie/codex/gpt-6.2-astra",
          effort: "high",
          family: "openai",
          orcaRunId: null,
          orcaTaskId: null,
          orcaDispatchId: null,
          terminalHandle: "term-pi-worker",
          sessionId: null,
          result: null,
          startedAt: nowIso,
          endedAt: null,
        });
      } finally {
        activeStore.close();
      }
      const rWorkerStart = await runCli(["remind", "--client", "pi", "--event", "session_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "pi-worker", source: "startup", prompt: "check" }),
        env: { ORCA_TERMINAL_HANDLE: "term-pi-worker" },
      });
      expect(parsePlain(rWorkerStart.plainText)).toEqual({ suppressed: true });
      const rWorkerTurn = await runCli(["remind", "--client", "pi", "--event", "turn_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "pi-1", prompt: "check" }),
        env: { ORCA_TERMINAL_HANDLE: "term-pi-worker" },
      });
      expect(parsePlain(rWorkerTurn.plainText)).toEqual({ suppressed: true });

      const store = new SqliteV1Store(dbPath);
      try {
        store.setSetting("guidance", "0");
      } finally {
        store.close();
      }
      const rDisabled = await runCli(["remind", "--client", "pi", "--event", "turn_start"], {
        cwd: repoDir,
        v1DbPath: dbPath,
        stateDir,
        stdinText: JSON.stringify({ cwd: repoDir, session_id: "pi-1", prompt: "实现 pi 支持" }),
        env: {},
      });
      expect(parsePlain(rDisabled.plainText)).toEqual({ disabled: true });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
