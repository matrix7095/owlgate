import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { OrcaToolBeforeEvent, OrcaWorkerApi } from "orca/worker";
import { describe, expect, it } from "vitest";
import { OWLGATE_REVIEW_CONTEXT, resolveRepoForgePort } from "../../src/adapters/forge/status-port.js";
import {
  hasExternalOriginOrUrlRewriteConfig,
  localBranchExists,
  parseRepoSlugFromUrl,
  resolveCurrentBranch,
  resolveDefaultBranchAndTarget,
  resolveHeadSha,
  resolveOriginUrl,
  resolvePrimaryRepoName,
  resolveRepoRoot,
  runGit,
} from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { resolveRepoContext } from "../../src/apps/cli/commands/review-helpers.js";
import { createPluginWorker } from "../../src/apps/plugin/worker.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";

describe("git adapter fast paths (resolveRepoRoot & resolveOriginUrl)", () => {
  it("resolves root, nested subdirs, linked worktrees, and origin URL without regressions", () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-git-fast-"));
    try {
      const repo = join(base, "repo");
      mkdirSync(repo, { recursive: true });
      runGit(repo, ["init", "-b", "main"]);
      runGit(repo, ["config", "user.email", "test@example.com"]);
      runGit(repo, ["config", "user.name", "Tester"]);
      runGit(repo, ["remote", "add", "origin", "https://github.com/example/fast-path.git"]);
      writeFileSync(join(repo, "README.md"), "# hi\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);

      const nested = join(repo, "a", "b");
      mkdirSync(nested, { recursive: true });

      expect(resolveRepoRoot(repo)).toBe(resolve(repo));
      expect(resolveRepoRoot(nested)).toBe(resolve(repo));
      expect(resolveOriginUrl(repo)).toBe("https://github.com/example/fast-path.git");

      const wt = join(base, "wt");
      runGit(repo, ["worktree", "add", "-b", "feat/wt", wt]);
      expect(resolveRepoRoot(wt)).toBe(resolve(wt));
      expect(resolveOriginUrl(wt)).toBe("https://github.com/example/fast-path.git");

      const noOrigin = join(base, "no-origin");
      mkdirSync(noOrigin, { recursive: true });
      runGit(noOrigin, ["init", "-b", "main"]);
      expect(resolveOriginUrl(noOrigin)).toBeNull();
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("uses first fetch URL on multi-URL origin in primary and linked worktrees while keeping last-wins core options", async () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-git-multi-url-"));
    const prevToken = process.env["GITHUB_TOKEN"];
    try {
      const repo = join(base, "repo");
      mkdirSync(repo, { recursive: true });
      runGit(repo, ["init", "-b", "main"]);
      runGit(repo, ["config", "user.email", "test@example.com"]);
      runGit(repo, ["config", "user.name", "Tester"]);
      const primaryUrl = "https://github.com/primary-org/primary-repo.git";
      const mirrorUrl = "https://github.com/mirror-org/mirror-repo.git";
      runGit(repo, ["remote", "add", "origin", primaryUrl]);
      runGit(repo, ["config", "--add", "remote.origin.url", mirrorUrl]);
      runGit(repo, ["config", "--add", "core.bare", "true"]);
      runGit(repo, ["config", "--add", "core.bare", "false"]);
      writeFileSync(join(repo, "README.md"), "# multi-url\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);

      const wt = join(base, "wt");
      runGit(repo, ["worktree", "add", "-b", "feat/multi-url", wt]);

      expect(resolveRepoRoot(repo)).toBe(resolve(repo));
      expect(resolveOriginUrl(repo)).toBe(primaryUrl);
      expect(resolveOriginUrl(repo)).toBe(runGit(repo, ["remote", "get-url", "origin"]));
      expect(resolveOriginUrl(wt)).toBe(primaryUrl);
      expect(resolveOriginUrl(wt)).toBe(runGit(wt, ["remote", "get-url", "origin"]));

      process.env["GITHUB_TOKEN"] = "stub-token";
      const requestedUrls: string[] = [];
      const stubFetch = async (url: string) => {
        requestedUrls.push(url);
        return { ok: true, status: 201, text: async () => "", json: async () => ({}) };
      };
      const sha = runGit(wt, ["rev-parse", "HEAD"]);
      const { forge, remoteUrl } = await resolveRepoForgePort(wt, stubFetch);
      expect(remoteUrl).toBe(primaryUrl);
      const res = await forge.setCommitStatus({
        sha,
        context: OWLGATE_REVIEW_CONTEXT,
        state: "success",
        description: "review passed",
      });
      expect(res.ok).toBe(true);
      expect(requestedUrls).toEqual([`https://api.github.com/repos/primary-org/primary-repo/statuses/${sha}`]);
    } finally {
      if (prevToken === undefined) delete process.env["GITHUB_TOKEN"];
      else process.env["GITHUB_TOKEN"] = prevToken;
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("matches git rev-parse/show-ref for loose refs, detached HEAD, unborn branch, tag collision, packed-refs, linked worktrees, and GIT_DIR override", () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-git-head-fast-"));
    const prevGitDir = process.env["GIT_DIR"];
    try {
      // Unborn branch: resolveCurrentBranch must throw just like `git rev-parse --abbrev-ref HEAD`
      const unborn = join(base, "unborn");
      mkdirSync(unborn, { recursive: true });
      runGit(unborn, ["init", "-b", "main"]);
      expect(() => resolveCurrentBranch(unborn)).toThrow();
      expect(() => resolveHeadSha(unborn)).toThrow();
      expect(localBranchExists(unborn, "main")).toBe(false);

      // Normal repo with commits and nested subdir
      const repo = join(base, "repo");
      mkdirSync(repo, { recursive: true });
      runGit(repo, ["init", "-b", "main"]);
      runGit(repo, ["config", "user.email", "test@example.com"]);
      runGit(repo, ["config", "user.name", "Tester"]);
      writeFileSync(join(repo, "a.ts"), "export const a = 1;\n", "utf8");
      runGit(repo, ["add", "."]);
      runGit(repo, ["commit", "-m", "init"]);
      const mainSha = runGit(repo, ["rev-parse", "HEAD"]);
      const nested = join(repo, "nested", "sub");
      mkdirSync(nested, { recursive: true });

      expect(resolveHeadSha(repo)).toBe(mainSha);
      expect(resolveHeadSha(nested)).toBe(mainSha);
      expect(resolveCurrentBranch(repo)).toBe("main");
      expect(resolveCurrentBranch(nested)).toBe("main");
      expect(localBranchExists(repo, "main")).toBe(true);
      expect(localBranchExists(repo, "does-not-exist")).toBe(false);
      expect(resolveDefaultBranchAndTarget(repo)).toEqual({ defaultBranch: "main", targetRef: "main" });

      // Linked worktree
      const wt = join(base, "wt");
      runGit(repo, ["worktree", "add", "-b", "feat/linked", wt]);
      writeFileSync(join(wt, "a.ts"), "export const a = 2;\n", "utf8");
      runGit(wt, ["add", "."]);
      runGit(wt, ["commit", "-m", "wt commit"]);
      const wtSha = runGit(wt, ["rev-parse", "HEAD"]);
      expect(resolveHeadSha(wt)).toBe(wtSha);
      expect(resolveCurrentBranch(wt)).toBe("feat/linked");
      expect(localBranchExists(wt, "feat/linked")).toBe(true);
      expect(localBranchExists(repo, "feat/linked")).toBe(true);

      // Packed refs fallback
      runGit(repo, ["pack-refs", "--all"]);
      expect(resolveHeadSha(repo)).toBe(mainSha);
      expect(resolveCurrentBranch(repo)).toBe("main");
      expect(localBranchExists(repo, "main")).toBe(true);
      expect(localBranchExists(repo, "feat/linked")).toBe(true);
      expect(localBranchExists(repo, "missing-after-pack")).toBe(false);

      // Tag sharing name with branch -> git rev-parse --abbrev-ref HEAD prints "heads/<branch>"
      runGit(repo, ["checkout", "-b", "ambig"]);
      runGit(repo, ["tag", "ambig"]);
      expect(resolveCurrentBranch(repo)).toBe(runGit(repo, ["rev-parse", "--abbrev-ref", "HEAD"]));
      expect(resolveCurrentBranch(repo)).toBe("heads/ambig");

      // Detached HEAD
      runGit(repo, ["checkout", "--detach", mainSha]);
      expect(resolveHeadSha(repo)).toBe(mainSha);
      expect(resolveCurrentBranch(repo)).toBe("HEAD");

      // GIT_DIR override bypasses fast path
      process.env["GIT_DIR"] = join(repo, ".git");
      expect(resolveHeadSha(base)).toBe(mainSha);
      expect(resolveCurrentBranch(base)).toBe("HEAD");
    } finally {
      if (prevGitDir === undefined) delete process.env["GIT_DIR"];
      else process.env["GIT_DIR"] = prevGitDir;
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("matches git remote get-url origin for per-worktree config, global includeIf, nested insteadOf, and absent origin across forge/CLI/gate/plugin", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "owlgate-git-origin-ext-")));
    const prevHome = process.env["HOME"];
    const prevUserProfile = process.env["USERPROFILE"];
    const prevXdg = process.env["XDG_CONFIG_HOME"];
    const prevToken = process.env["GITHUB_TOKEN"];
    const fakeHome = join(base, "home");
    const fakeXdg = join(base, "xdg");
    mkdirSync(fakeHome, { recursive: true });
    mkdirSync(fakeXdg, { recursive: true });

    const assertOriginMatchesGitEverywhere = async (targetDir: string, expectedUrl: string | null, expectedSlug: string) => {
      const repoRoot = resolveRepoRoot(targetDir);
      let gitUrl: string | null = null;
      try {
        gitUrl = runGit(targetDir, ["remote", "get-url", "origin"]);
      } catch {}
      expect(resolveOriginUrl(targetDir)).toBe(gitUrl);
      expect(resolveOriginUrl(targetDir)).toBe(expectedUrl);

      const repoCtx = resolveRepoContext(targetDir);
      expect(repoCtx.repo).toBe(expectedSlug);
      expect(parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot))).toBe(expectedSlug);

      const dbPath = join(base, `state-${Math.random().toString(36).slice(2)}.sqlite`);
      const headSha = resolveHeadSha(repoRoot);
      const store = new SqliteV1Store(dbPath);
      try {
        store.upsertCase({
          caseId: "rev-origin-check",
          role: "reviewer",
          kind: "review",
          repo: expectedSlug,
          branch: repoCtx.branch,
          worktreePath: repoCtx.worktreePath,
          status: "pass",
          round: 1,
          baseSha: null,
          lastReviewedSha: headSha,
          planPath: null,
          planHash: null,
          createdAt: "2026-12-11T00:00:00.000Z",
          updatedAt: "2026-12-11T00:00:00.000Z",
        });
      } finally {
        store.close();
      }

      const statusRes = await runCli(["status", "--json"], { cwd: targetDir, v1DbPath: dbPath });
      expect(statusRes.exitCode).toBe(0);
      const statusReviewers = (statusRes.output.data?.["reviewers"] as Array<{ repo?: string }> | undefined) ?? [];
      expect(statusReviewers.map((r) => r.repo)).toContain(expectedSlug);

      const gateRes = evaluateLocalReviewGate({
        repoRoot,
        event: "push",
        v1DbPath: dbPath,
        targetHeadSha: headSha,
        targetBranch: repoCtx.branch,
      });
      expect(gateRes.decision).toBe("allow");

      const handlers = new Map<string, (req?: unknown) => Promise<unknown>>();
      const hooks = new Map<string, (ev: OrcaToolBeforeEvent) => unknown>();
      const fakeOrca: OrcaWorkerApi = {
        log: () => {},
        host: {
          call: async (method) => {
            if (method === "workspace.list") return { workspaces: [{ id: `ws::${repoRoot}`, path: repoRoot }] };
            if (method === "workspace.readContext") return { workspaceId: `ws::${repoRoot}` };
            if (method === "agent.listSessions") return { sessions: [] };
            return { ok: true };
          },
        },
        panels: {
          handle: (m, fn) => { handlers.set(m, fn as (req?: unknown) => Promise<unknown>); },
          post: () => {},
        },
        hooks: { on: (e, fn) => { hooks.set(e, fn as (ev: OrcaToolBeforeEvent) => unknown); } },
        events: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      };
      createPluginWorker({ v1DbPath: dbPath })(fakeOrca);
      await Promise.resolve();
      const hookDeny = hooks.get("agent.tool.before")!({
        tool: "Bash",
        workspaceId: `ws::${repoRoot}`,
        input: { command: `git push origin ${repoCtx.branch}` },
      }) as { deny?: string } | undefined;
      expect(hookDeny?.deny).toBeUndefined();
      const leaseRes = (await handlers.get("v1.delegation.grantLease")!({
        scopeType: "repo",
        repoRoot: targetDir,
        forDuration: "1h",
      })) as { ok?: boolean; lease?: { repo?: string | null } };
      expect(leaseRes.ok).toBe(true);
      expect(leaseRes.lease?.repo).toBe(expectedSlug);

      const requestedUrls: string[] = [];
      const stubFetch = async (url: string) => {
        requestedUrls.push(url);
        return { ok: true, status: 201, text: async () => "", json: async () => ({}) };
      };
      const { forge, remoteUrl } = await resolveRepoForgePort(targetDir, stubFetch);
      expect(remoteUrl).toBe(expectedUrl);
      if (expectedUrl && expectedUrl.includes("github.com")) {
        expect(forge.kind).toBe("github");
        const pub = await forge.setCommitStatus({ sha: headSha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "ok" });
        expect(pub.ok).toBe(true);
        expect(requestedUrls).toEqual([`https://api.github.com/repos/${expectedSlug}/statuses/${headSha}`]);
      } else {
        expect(forge.kind).toBe("generic-git");
      }
    };

    try {
      process.env["HOME"] = fakeHome;
      process.env["USERPROFILE"] = fakeHome;
      process.env["XDG_CONFIG_HOME"] = fakeXdg;
      process.env["GITHUB_TOKEN"] = "stub-token";

      // 1. Genuinely absent origin
      const noOriginRepo = join(base, "no-origin-repo");
      mkdirSync(noOriginRepo, { recursive: true });
      runGit(noOriginRepo, ["init", "-b", "main"]);
      runGit(noOriginRepo, ["config", "user.email", "test@example.com"]);
      runGit(noOriginRepo, ["config", "user.name", "Tester"]);
      writeFileSync(join(noOriginRepo, "a.ts"), "export const a = 1;\n", "utf8");
      runGit(noOriginRepo, ["add", "."]);
      runGit(noOriginRepo, ["commit", "-m", "init"]);
      await assertOriginMatchesGitEverywhere(noOriginRepo, null, "local/no-origin-repo");

      // 2. Per-worktree origin via extensions.worktreeConfig + config.worktree
      const wtPrimary = join(base, "wt-primary");
      const wtChild = join(base, "wt-child");
      mkdirSync(wtPrimary, { recursive: true });
      runGit(wtPrimary, ["init", "-b", "main"]);
      runGit(wtPrimary, ["config", "user.email", "test@example.com"]);
      runGit(wtPrimary, ["config", "user.name", "Tester"]);
      writeFileSync(join(wtPrimary, "a.ts"), "export const a = 1;\n", "utf8");
      runGit(wtPrimary, ["add", "."]);
      runGit(wtPrimary, ["commit", "-m", "init"]);
      runGit(wtPrimary, ["worktree", "add", "-b", "feat/wt-cfg", wtChild]);
      runGit(wtPrimary, ["config", "extensions.worktreeConfig", "true"]);
      const wtOrigin = "https://github.com/wt-org/wt-only-repo.git";
      runGit(wtChild, ["config", "--worktree", "remote.origin.url", wtOrigin]);
      await assertOriginMatchesGitEverywhere(wtChild, wtOrigin, "wt-org/wt-only-repo");

      // 3. Global conditional includeIf (both origin-only and includeIf insteadOf rewrite; matches `git remote get-url origin` on every Git version)
      const incDir = join(base, "inc-zone");
      const incRepo = join(incDir, "inc-repo");
      mkdirSync(incRepo, { recursive: true });
      runGit(incRepo, ["init", "-b", "main"]);
      runGit(incRepo, ["config", "user.email", "test@example.com"]);
      runGit(incRepo, ["config", "user.name", "Tester"]);
      writeFileSync(join(incRepo, "a.ts"), "export const a = 1;\n", "utf8");
      runGit(incRepo, ["add", "."]);
      runGit(incRepo, ["commit", "-m", "init"]);
      const incTarget = join(fakeHome, "inc-origin.gitconfig");
      const incOrigin = "https://github.com/inc-org/inc-repo.git";
      writeFileSync(incTarget, `[remote "origin"]\n\turl = ${incOrigin}\n`, "utf8");
      const incDirPosix = `${incDir.replace(/\\/g, "/")}/`;
      writeFileSync(
        join(fakeHome, ".gitconfig"),
        `[includeIf "gitdir:${incDirPosix}"]\n\tpath = ${incTarget.replace(/\\/g, "/")}\n`,
        "utf8",
      );
      let gitIncUrl: string | null = null;
      try { gitIncUrl = runGit(incRepo, ["remote", "get-url", "origin"]); } catch {}
      await assertOriginMatchesGitEverywhere(
        incRepo,
        gitIncUrl,
        gitIncUrl ? "inc-org/inc-repo" : "local/inc-repo",
      );

      // 3b. Global conditional includeIf supplying insteadOf rewrite on a repo origin (active on all Git versions)
      runGit(incRepo, ["remote", "add", "origin", "corp:inc-org/inc-repo.git"]);
      writeFileSync(incTarget, `[url "https://github.com/"]\n\tinsteadOf = corp:\n`, "utf8");
      await assertOriginMatchesGitEverywhere(incRepo, incOrigin, "inc-org/inc-repo");

      // 4. Nested-directory global insteadOf rewrite
      const rewriteRepo = join(base, "rewrite-repo");
      const rewriteNested = join(rewriteRepo, "packages", "sub");
      mkdirSync(rewriteNested, { recursive: true });
      runGit(rewriteRepo, ["init", "-b", "main"]);
      runGit(rewriteRepo, ["config", "user.email", "test@example.com"]);
      runGit(rewriteRepo, ["config", "user.name", "Tester"]);
      runGit(rewriteRepo, ["remote", "add", "origin", "gh:rewrite-org/rewrite-repo.git"]);
      writeFileSync(join(rewriteRepo, "a.ts"), "export const a = 1;\n", "utf8");
      runGit(rewriteRepo, ["add", "."]);
      runGit(rewriteRepo, ["commit", "-m", "init"]);
      writeFileSync(
        join(fakeHome, ".gitconfig"),
        `[url "https://github.com/"]\n\tinsteadOf = gh:\n`,
        "utf8",
      );
      await assertOriginMatchesGitEverywhere(rewriteNested, "https://github.com/rewrite-org/rewrite-repo.git", "rewrite-org/rewrite-repo");

      // 5. Plain [remote "origin"] in global ~/.gitconfig alongside a different local URL (both repo root and nested dir)
      const globalOriginRepo = join(base, "global-origin-repo");
      const globalOriginNested = join(globalOriginRepo, "src", "nested");
      mkdirSync(globalOriginNested, { recursive: true });
      runGit(globalOriginRepo, ["init", "-b", "main"]);
      runGit(globalOriginRepo, ["config", "user.email", "test@example.com"]);
      runGit(globalOriginRepo, ["config", "user.name", "Tester"]);
      runGit(globalOriginRepo, ["remote", "add", "origin", "https://github.com/local-org/local-repo.git"]);
      writeFileSync(join(globalOriginRepo, "a.ts"), "export const a = 1;\n", "utf8");
      runGit(globalOriginRepo, ["add", "."]);
      runGit(globalOriginRepo, ["commit", "-m", "init"]);
      const globalUrl = "https://github.com/global-org/global-repo.git";
      writeFileSync(
        join(fakeHome, ".gitconfig"),
        `[remote "origin"]\n\turl = ${globalUrl}\n`,
        "utf8",
      );
      expect(hasExternalOriginOrUrlRewriteConfig(process.platform, process.env)).toBe(true);
      const gitRootUrl = runGit(globalOriginRepo, ["remote", "get-url", "origin"]);
      const gitNestedUrl = runGit(globalOriginNested, ["remote", "get-url", "origin"]);
      await assertOriginMatchesGitEverywhere(
        globalOriginRepo,
        gitRootUrl,
        parseRepoSlugFromUrl(gitRootUrl, resolvePrimaryRepoName(globalOriginRepo)),
      );
      await assertOriginMatchesGitEverywhere(
        globalOriginNested,
        gitNestedUrl,
        parseRepoSlugFromUrl(gitNestedUrl, resolvePrimaryRepoName(globalOriginRepo)),
      );

      // 6. Git for Windows system-level insteadOf rewrite detection (install etc/gitconfig + ProgramData/Git/config + missing git.exe fail-closed)
      const winFake = join(base, "win-git-install");
      const winCmdDir = join(winFake, "cmd");
      const winEtcDir = join(winFake, "etc");
      const winProgData = join(base, "win-programdata");
      const winEmptyHome = join(base, "win-empty-home");
      mkdirSync(winCmdDir, { recursive: true });
      mkdirSync(winEtcDir, { recursive: true });
      mkdirSync(join(winProgData, "Git"), { recursive: true });
      mkdirSync(winEmptyHome, { recursive: true });
      writeFileSync(join(winCmdDir, "git.exe"), "", "utf8");
      const winBaseEnv: NodeJS.ProcessEnv = {
        HOME: winEmptyHome,
        USERPROFILE: winEmptyHome,
        PROGRAMDATA: winProgData,
        PATH: winCmdDir,
      };
      // Clean Git for Windows install -> fast path allowed
      writeFileSync(join(winEtcDir, "gitconfig"), "[core]\n\tautocrlf = true\n", "utf8");
      expect(hasExternalOriginOrUrlRewriteConfig("win32", winBaseEnv)).toBe(false);
      // System-level insteadOf rule in <git-prefix>/etc/gitconfig -> falls back to git
      writeFileSync(join(winEtcDir, "gitconfig"), '[url "https://github.com/"]\n\tinsteadOf = corp:\n', "utf8");
      expect(hasExternalOriginOrUrlRewriteConfig("win32", winBaseEnv)).toBe(true);
      // System-level insteadOf rule in ProgramData/Git/config -> falls back to git
      writeFileSync(join(winEtcDir, "gitconfig"), "[core]\n\tautocrlf = true\n", "utf8");
      writeFileSync(join(winProgData, "Git", "config"), '[url "https://github.com/"]\n\tinsteadOf = pd:\n', "utf8");
      expect(hasExternalOriginOrUrlRewriteConfig("win32", winBaseEnv)).toBe(true);
      // Missing git.exe on PATH -> fail closed to git
      expect(hasExternalOriginOrUrlRewriteConfig("win32", { ...winBaseEnv, PATH: winEmptyHome })).toBe(true);
      // Actual Git system config via GIT_CONFIG_SYSTEM also matches git remote get-url origin
      rmSync(join(fakeHome, ".gitconfig"), { force: true });
      const sysCfgPath = join(base, "system.gitconfig");
      writeFileSync(sysCfgPath, '[url "https://github.com/"]\n\tinsteadOf = sysgh:\n', "utf8");
      const sysRepo = join(base, "sys-rewrite-repo");
      const sysNested = join(sysRepo, "deep", "dir");
      mkdirSync(sysNested, { recursive: true });
      runGit(sysRepo, ["init", "-b", "main"]);
      runGit(sysRepo, ["config", "user.email", "test@example.com"]);
      runGit(sysRepo, ["config", "user.name", "Tester"]);
      runGit(sysRepo, ["remote", "add", "origin", "sysgh:sys-org/sys-repo.git"]);
      writeFileSync(join(sysRepo, "a.ts"), "export const a = 1;\n", "utf8");
      runGit(sysRepo, ["add", "."]);
      runGit(sysRepo, ["commit", "-m", "init"]);
      const prevSysCfg = process.env["GIT_CONFIG_SYSTEM"];
      process.env["GIT_CONFIG_SYSTEM"] = sysCfgPath;
      try {
        await assertOriginMatchesGitEverywhere(sysNested, "https://github.com/sys-org/sys-repo.git", "sys-org/sys-repo");
      } finally {
        if (prevSysCfg === undefined) delete process.env["GIT_CONFIG_SYSTEM"];
        else process.env["GIT_CONFIG_SYSTEM"] = prevSysCfg;
      }
    } finally {
      if (prevHome === undefined) delete process.env["HOME"];
      else process.env["HOME"] = prevHome;
      if (prevUserProfile === undefined) delete process.env["USERPROFILE"];
      else process.env["USERPROFILE"] = prevUserProfile;
      if (prevXdg === undefined) delete process.env["XDG_CONFIG_HOME"];
      else process.env["XDG_CONFIG_HOME"] = prevXdg;
      if (prevToken === undefined) delete process.env["GITHUB_TOKEN"];
      else process.env["GITHUB_TOKEN"] = prevToken;
      rmSync(base, { recursive: true, force: true });
    }
  });
});
