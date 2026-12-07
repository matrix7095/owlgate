import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FetchLike } from "../../src/adapters/forge/http.js";
import {
  GenericGitForgePort,
  GiteaForgePort,
  GitHubForgePort,
  GitLabForgePort,
  OWLGATE_REVIEW_CONTEXT,
} from "../../src/adapters/forge/status-port.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/transport.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";
import { matchGatedShellCommand } from "../../src/kernel/hook-match.js";
import type { CommitStatusInput, ForgePort } from "../../src/ports/forge.js";

const SHA_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function createTestRepo(): { dir: string; headSha: string } {
  const dir = mkdtempSync(join(tmpdir(), "owlgate-phase4-repo-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  writeFileSync(join(dir, "app.ts"), "export const v = 1;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["checkout", "-b", "feat/check"], { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "app.ts"), "export const v = 2;\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "code change"], { cwd: dir, stdio: "ignore" });
  const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  return { dir, headSha };
}

describe("Phase 4: Hook command matcher & local review gate (<500ms, zero network)", () => {
  it("matches git push, gh pr create, gh pr merge and ignores git status / echo git push", () => {
    expect(matchGatedShellCommand("git push")?.event).toBe("push");
    expect(matchGatedShellCommand("git push --force origin x")?.event).toBe("push");
    expect(matchGatedShellCommand("git -C /tmp/repo push origin main")?.event).toBe("push");
    expect(matchGatedShellCommand("gh pr create")?.event).toBe("pr_create");
    expect(matchGatedShellCommand("gh pr merge 12 --squash")?.event).toBe("pr_merge");
    expect(matchGatedShellCommand("cd /repo && git push origin feat")?.event).toBe("push");

    expect(matchGatedShellCommand("git status")).toBeNull();
    expect(matchGatedShellCommand("echo git push")).toBeNull();
    expect(matchGatedShellCommand('echo "gh pr create"')).toBeNull();
    expect(matchGatedShellCommand("# git push origin main")).toBeNull();
    expect(matchGatedShellCommand("rg 'git push' src/")).toBeNull();
  });

  it("enforces HEAD pass/change, enforce:false, invalid config pass+notify, zero network, and <500ms latency", () => {
    const { dir, headSha } = createTestRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-phase4-state-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const origFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error("Network call forbidden inside agent.tool.before hook!");
    }) as typeof fetch;

    try {
      const notifications: Array<{ title: string; body: string }> = [];
      const hookOpts = {
        repoRoot: dir,
        v1DbPath: dbPath,
        onNotify: (title: string, body: string) => notifications.push({ title, body }),
      };

      // 1. Safe commands pass
      expect(
        evaluateToolBeforeHook({ tool: "Bash", input: { command: "git status" } }, hookOpts),
      ).toBeUndefined();
      expect(
        evaluateToolBeforeHook({ tool: "Bash", input: { command: "echo git push" } }, hookOpts),
      ).toBeUndefined();

      // 2. Unreviewed HEAD denied for git push / gh pr create / gh pr merge (with --skip hint)
      for (const cmd of [
        "git push",
        "git push --force origin x",
        "gh pr create",
        "gh pr merge 12 --squash",
      ]) {
        const t0 = performance.now();
        const res = evaluateToolBeforeHook({ tool: "Bash", input: { command: cmd } }, hookOpts);
        const elapsed = performance.now() - t0;
        expect(res?.deny).toContain(headSha.slice(0, 7));
        expect(res?.deny).toContain("owlgate review --skip --reason");
        expect(elapsed).toBeLessThan(500);
      }

      // 3. Record PASS for current HEAD -> hook allows; latency < 500ms
      const store = new SqliteV1Store(dbPath);
      store.upsertCase({
        caseId: "rev-pass1",
        role: "reviewer",
        kind: "review",
        repo: dir.split("/").pop() ?? "repo",
        branch: "feat/check",
        worktreePath: dir,
        status: "pass",
        round: 1,
        baseSha: null,
        lastReviewedSha: headSha,
        planPath: null,
        planHash: null,
        createdAt: "2026-12-07T00:00:00Z",
        updatedAt: "2026-12-07T00:01:00Z",
      });
      store.close();

      const passGate = evaluateLocalReviewGate({ repoRoot: dir, event: "push", v1DbPath: dbPath });
      expect(passGate.decision).toBe("allow");
      expect(passGate.reason).toBe("head_reviewed");
      expect(passGate.elapsedMs).toBeLessThan(500);
      console.log(`[phase4-hook-latency] passed-head=${passGate.elapsedMs}ms`);

      expect(
        evaluateToolBeforeHook({ tool: "Bash", input: { command: "git push origin feat/check" } }, hookOpts),
      ).toBeUndefined();

      // 4. HEAD changes -> hook denies again
      writeFileSync(join(dir, "app.ts"), "export const v = 3;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["commit", "-m", "new commit"], { cwd: dir, stdio: "ignore" });
      const newHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      const afterChange = evaluateToolBeforeHook(
        { tool: "Bash", input: { command: "git push" } },
        hookOpts,
      );
      expect(afterChange?.deny).toContain(newHead.slice(0, 7));

      // 5. enforce: false -> allows & notifies
      mkdirSync(join(dir, ".owlgate"), { recursive: true });
      writeFileSync(
        join(dir, ".owlgate", "policy.yaml"),
        [
          "version: 1",
          "enforce: false",
          "roles:",
          "  oracle: [{ agent: claude, model: claude-opus-5-5 }]",
          "  reviewer: [{ agent: codex, model: gpt-6.2-astra }]",
          "rules:",
          "  - default:",
          "    then: { action: review }",
        ].join("\n"),
        "utf8",
      );
      notifications.length = 0;
      expect(
        evaluateToolBeforeHook({ tool: "Bash", input: { command: "git push" } }, hookOpts),
      ).toBeUndefined();
      expect(notifications).toHaveLength(1);
      expect(notifications[0]?.title).toContain("enforce=false");

      // 6. Invalid policy.yaml -> allows & notifies to fix config
      writeFileSync(join(dir, ".owlgate", "policy.yaml"), "version: 999\n", "utf8");
      notifications.length = 0;
      expect(
        evaluateToolBeforeHook({ tool: "Bash", input: { command: "git push" } }, hookOpts),
      ).toBeUndefined();
      expect(notifications).toHaveLength(1);
      expect(notifications[0]?.title).toContain("策略配置有误");
    } finally {
      globalThis.fetch = origFetch;
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});

describe("Phase 4: ForgePort commit status APIs (GitHub, GitLab, Gitea, Generic)", () => {
  it("GitHub uses POST /repos/{owner}/{repo}/statuses/{sha} (not check-runs) and handles 403 requireStatus gracefully", async () => {
    const calls: Array<{ url: string; method?: string; headers?: Record<string, string>; body?: string }> = [];
    const fakeFetch: FetchLike = async (url, init) => {
      calls.push({
        url,
        ...(init?.method ? { method: init.method } : {}),
        ...(init?.headers ? { headers: { ...init.headers } } : {}),
        ...(init?.body ? { body: init.body } : {}),
      });
      if (url.includes("/protection/required_status_checks")) {
        return { ok: false, status: 403, json: async () => ({}), text: async () => "Forbidden" };
      }
      if (init?.method === "GET") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            statuses: [{ context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "ok" }],
          }),
          text: async () => "",
        };
      }
      return { ok: true, status: 201, json: async () => ({}), text: async () => "" };
    };

    const gh = new GitHubForgePort({ repo: "matrix7095/owlgate", token: "gho_test", fetchFn: fakeFetch });
    const setRes = await gh.setCommitStatus({
      sha: SHA_A,
      context: OWLGATE_REVIEW_CONTEXT,
      state: "success",
      description: "All good (rev-1)",
    });
    expect(setRes.ok).toBe(true);
    expect(calls[0]?.url).toBe(`https://api.github.com/repos/matrix7095/owlgate/statuses/${SHA_A}`);
    expect(calls[0]?.url).not.toContain("check-runs");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.headers?.["Authorization"]).toBe("Bearer gho_test");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      state: "success",
      context: "owlgate/review",
      description: "All good (rev-1)",
    });

    const got = await gh.getCommitStatus(SHA_A, OWLGATE_REVIEW_CONTEXT);
    expect(got?.state).toBe("success");

    const req = await gh.requireStatus("main", OWLGATE_REVIEW_CONTEXT);
    expect(req.configured).toBe(false);
    expect(req.manualSteps.length).toBeGreaterThan(0);
  });

  it("GitLab uses POST /projects/{encoded}/statuses/{sha} and maps failure -> failed", async () => {
    const calls: Array<{ url: string; method?: string; headers?: Record<string, string>; body?: string }> = [];
    const fakeFetch: FetchLike = async (url, init) => {
      calls.push({
        url,
        ...(init?.method ? { method: init.method } : {}),
        ...(init?.headers ? { headers: { ...init.headers } } : {}),
        ...(init?.body ? { body: init.body } : {}),
      });
      if (init?.method === "GET") {
        return {
          ok: true,
          status: 200,
          json: async () => [{ name: OWLGATE_REVIEW_CONTEXT, status: "failed", description: "blocker" }],
          text: async () => "",
        };
      }
      return { ok: true, status: 201, json: async () => ({}), text: async () => "" };
    };

    const gl = new GitLabForgePort({ repo: "team/app", token: "glpat_test", fetchFn: fakeFetch });
    const setRes = await gl.setCommitStatus({
      sha: SHA_A,
      context: OWLGATE_REVIEW_CONTEXT,
      state: "failure",
      description: "BLOCK (rev-2)",
    });
    expect(setRes.ok).toBe(true);
    expect(calls[0]?.url).toBe(`https://gitlab.com/api/v4/projects/team%2Fapp/statuses/${SHA_A}`);
    expect(calls[0]?.headers?.["PRIVATE-TOKEN"]).toBe("glpat_test");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      state: "failed",
      name: "owlgate/review",
      description: "BLOCK (rev-2)",
    });

    const got = await gl.getCommitStatus(SHA_A, OWLGATE_REVIEW_CONTEXT);
    expect(got?.state).toBe("failure");
  });

  it("Gitea uses POST /repos/{owner}/{repo}/statuses/{sha} and GenericGit reports soft-only", async () => {
    const calls: Array<{ url: string; method?: string; headers?: Record<string, string>; body?: string }> = [];
    const fakeFetch: FetchLike = async (url, init) => {
      calls.push({
        url,
        ...(init?.method ? { method: init.method } : {}),
        ...(init?.headers ? { headers: { ...init.headers } } : {}),
        ...(init?.body ? { body: init.body } : {}),
      });
      return { ok: true, status: 201, json: async () => ({}), text: async () => "" };
    };

    const gt = new GiteaForgePort({
      apiBaseUrl: "https://git.local/api/v1",
      repo: "owner/repo",
      token: "gitea_tok",
      fetchFn: fakeFetch,
    });
    const setRes = await gt.setCommitStatus({
      sha: SHA_A,
      context: OWLGATE_REVIEW_CONTEXT,
      state: "success",
      description: "PASS (rev-3)",
    });
    expect(setRes.ok).toBe(true);
    expect(calls[0]?.url).toBe(`https://git.local/api/v1/repos/owner/repo/statuses/${SHA_A}`);
    expect(calls[0]?.headers?.["Authorization"]).toBe("token gitea_tok");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      state: "success",
      context: "owlgate/review",
      description: "PASS (rev-3)",
    });

    const gen = new GenericGitForgePort();
    const genRes = await gen.setCommitStatus({
      sha: SHA_A,
      context: OWLGATE_REVIEW_CONTEXT,
      state: "success",
      description: "test",
    });
    expect(genRes.ok).toBe(false);
    expect((await gen.requireStatus("main", OWLGATE_REVIEW_CONTEXT)).manualSteps[0]).toContain("只能软拦截");
  });
});

describe("Phase 4: CLI `check-push`, `init`, `doctor`, and `review` status writes", () => {
  it("runs `init`, `check-push --stdin`, `review --skip` status write, and `doctor`", async () => {
    const { dir, headSha } = createTestRepo();
    const stateDir = mkdtempSync(join(tmpdir(), "owlgate-phase4-cli-"));
    const dbPath = join(stateDir, "owlgate.v1.sqlite");
    const writtenStatuses: CommitStatusInput[] = [];
    const fakeForge: ForgePort = {
      kind: "github",
      setCommitStatus: async (input) => {
        writtenStatuses.push(input);
        return { ok: true };
      },
      getCommitStatus: async () => null,
      requireStatus: async () => ({
        configured: false,
        manualSteps: ["Manually require owlgate/review on main"],
      }),
      getPullRequest: async () => null,
    };

    try {
      // 1. `owlgate init` generates .owlgate/policy.yaml and installs pre-push -> check-push --stdin
      const initRes = await runCli(["init", "--json"], { cwd: dir, forge: fakeForge });
      expect(initRes.exitCode).toBe(0);
      expect(existsSync(join(dir, ".owlgate", "policy.yaml"))).toBe(true);
      const hookContent = readFileSync(join(dir, ".git", "hooks", "pre-push"), "utf8");
      expect(hookContent).toContain("owlgate check-push --stdin");
      expect(initRes.output.warnings?.[0]).toContain("owlgate/review");

      // 2. `owlgate check-push --stdin` denies unreviewed HEAD
      const stdinLine = `refs/heads/feat/check ${headSha} refs/heads/feat/check 0000000000000000000000000000000000000000\n`;
      const denyPush = await runCli(["check-push", "--stdin", "--json"], {
        cwd: dir,
        v1DbPath: dbPath,
        stdinText: stdinLine,
      });
      expect(denyPush.exitCode).toBe(1);
      expect(denyPush.output.error?.message).toContain("owlgate review --skip --reason");

      // 3. `owlgate review --skip --reason ok` writes commit status success + allows check-push
      const skipRes = await runCli(["review", "--skip", "--reason", "phase4-unit", "--json"], {
        cwd: dir,
        v1DbPath: dbPath,
        forge: fakeForge,
      });
      expect(skipRes.exitCode).toBe(0);
      expect(writtenStatuses[0]).toEqual({
        sha: headSha,
        context: "owlgate/review",
        state: "success",
        description: "用户跳过：phase4-unit",
      });

      const allowPush = await runCli(["check-push", "--stdin", "--json"], {
        cwd: dir,
        v1DbPath: dbPath,
        stdinText: stdinLine,
      });
      expect(allowPush.exitCode).toBe(0);
      expect(allowPush.output.data?.["allowed"]).toBe(true);

      // 4. `owlgate doctor` reports generic-git soft-only and legacy ledger hint
      const legacyLedger = join(stateDir, "ledger.v1.sqlite");
      writeFileSync(legacyLedger, "legacy", "utf8");
      const docRes = await runCli(["doctor", "--json"], {
        cwd: dir,
        ledgerPath: legacyLedger,
        forge: new GenericGitForgePort(),
        orca: {
          version: async () => "1.4.292",
          listInstalledAgents: async () => [{ id: "codex", name: "Codex" }, { id: "claude", name: "Claude" }],
          listModels: async (a) =>
            a === "codex"
              ? [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }]
              : [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
        },
      });
      expect(docRes.exitCode).toBe(0);
      expect(docRes.output.warnings?.some((w) => w.includes("只能软拦截"))).toBe(true);
      expect(docRes.output.warnings?.some((w) => w.includes("ledger.v1.sqlite"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
