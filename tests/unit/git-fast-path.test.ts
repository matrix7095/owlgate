import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { OrcaToolBeforeEvent, OrcaWorkerApi } from "orca/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OWLGATE_REVIEW_CONTEXT, resolveRepoForgePort } from "../../src/adapters/forge/status-port.js";
import {
  hasExternalOriginOrUrlRewriteConfig,
  inspectPrePushHook,
  installPrePushHook,
  localBranchExists,
  parseRepoSlugFromUrl,
  resolveCurrentBranch,
  resolveDefaultBranchAndTarget,
  resolveHeadSha,
  resolveOriginUrl,
  resolvePrimaryRepoName,
  resolveRepoRoot,
  runGit,
  runGitRaw,
} from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import { resolveRepoContext } from "../../src/usecases/repo.js";
import { createPluginWorker } from "../../src/apps/plugin/worker.js";
import { evaluateLocalReviewGate } from "../../src/usecases/push/gate.js";
import {
  cloneGitRepoTemplate,
  createGitRepoTemplate,
  type GitRepoTemplate,
} from "../helpers/git-template.js";
import { seedJudgedRound } from "../helpers/judged-round.js";

let emptyRepoTpl: GitRepoTemplate;
let committedRepoTpl: GitRepoTemplate;

beforeAll(() => {
  emptyRepoTpl = createGitRepoTemplate({ prefix: "owlgate-git-fast-empty-tpl-" });
  committedRepoTpl = createGitRepoTemplate({
    prefix: "owlgate-git-fast-commit-tpl-",
    name: "Tester",
    files: { "a.ts": "export const a = 1;\n" },
  });
});

afterAll(() => {
  emptyRepoTpl?.cleanup();
  committedRepoTpl?.cleanup();
});

describe("git adapter fast paths (resolveRepoRoot & resolveOriginUrl)", () => {
  const configPath = (cwd: string, root: string) => runCli(
    ["config", "path", "--scope", "repo", "--repo-root", root, "--json"],
    { cwd, env: { HOME: cwd }, v1DbPath: join(cwd, "ledger.sqlite") },
  );

  it.each(["malformed", "dangling"])("rejects a %s gitfile without returning a policy path", async (kind) => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-gitfile-"));
    try {
      const dir = join(base, "checkout");
      mkdirSync(dir);
      writeFileSync(join(dir, ".git"), kind === "dangling" ? "gitdir: missing\n" : "not a gitfile\n");
      expect(() => runGit(dir, ["rev-parse", "--show-toplevel"])).toThrow();
      const result = await configPath(base, dir);
      expect(result).toMatchObject({ exitCode: 2, output: { ok: false, error: { code: "NOT_A_GIT_REPO" } } });
      expect(result.output.data).toBeUndefined();
      expect(() => resolveRepoRoot(dir)).toThrow();
    } finally { rmSync(base, { recursive: true, force: true }); }
  });

  it.each(["linked", "primary"])("follows Git when the %s worktree root is overridden and restored", async (kind) => {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-worktree-root-")));
    try {
      const primary = cloneGitRepoTemplate(committedRepoTpl, join(base, "primary"));
      const root = join(base, kind), elsewhere = join(base, "elsewhere");
      if (kind === "linked") runGit(primary, ["worktree", "add", "--detach", root]);
      mkdirSync(elsewhere);
      const gitRoot = () => realpathSync.native(runGit(root, ["rev-parse", "--show-toplevel"]));
      const checkPath = async () => {
        expect(gitRoot()).toBe(root);
        expect(resolveRepoRoot(root)).toBe(root);
        expect(await configPath(base, root)).toMatchObject({
          exitCode: 0, output: { ok: true, data: { repoRoot: root, path: join(primary, ".owlgate", "policy.yaml") } },
        });
      };
      await checkPath();
      runGit(primary, ["config", "extensions.worktreeConfig", "true"]);
      runGit(root, ["config", "--worktree", "core.worktree", elsewhere]);
      expect(gitRoot()).toBe(elsewhere);
      const redirected = await configPath(base, root);
      expect(redirected).toMatchObject({ exitCode: 2, output: { ok: false, error: { code: "NOT_A_GIT_ROOT" } } });
      expect(redirected.output.data).toBeUndefined();
      expect(realpathSync.native(resolveRepoRoot(root))).toBe(elsewhere);
      runGit(root, ["config", "--worktree", "--unset", "core.worktree"]);
      await checkPath();
    } finally { rmSync(base, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform === "win32")("preserves trailing spaces in checkout names reported by Git", async () => {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), "owlgate-root-space-")));
    try {
      const primary = cloneGitRepoTemplate(committedRepoTpl, join(base, "primary "));
      const linked = join(base, "linked ");
      runGit(primary, ["worktree", "add", "--detach", linked]);
      runGit(primary, ["config", "extensions.worktreeConfig", "true"]);
      runGit(primary, ["config", "--worktree", "core.worktree", primary]);
      for (const root of [primary, linked]) {
        expect(runGitRaw(root, ["rev-parse", "--show-toplevel"])).toBe(`${root}\n`);
        expect(resolveRepoRoot(root)).toBe(root);
        expect((await configPath(base, root)).output.data).toMatchObject({
          repoRoot: root, path: join(primary, ".owlgate", "policy.yaml"),
        });
      }
    } finally { rmSync(base, { recursive: true, force: true }); }
  });

  it("resolves root, nested subdirs, linked worktrees, and origin URL without regressions", () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-git-fast-"));
    try {
      const repo = cloneGitRepoTemplate(committedRepoTpl, join(base, "repo"));
      runGit(repo, ["remote", "add", "origin", "https://github.com/example/fast-path.git"]);

      const nested = join(repo, "a", "b");
      mkdirSync(nested, { recursive: true });

      expect(resolveRepoRoot(repo)).toBe(resolve(repo));
      expect(resolveRepoRoot(nested)).toBe(resolve(repo));
      expect(resolveOriginUrl(repo)).toBe("https://github.com/example/fast-path.git");

      const wt = join(base, "wt");
      runGit(repo, ["worktree", "add", "-b", "feat/wt", wt]);
      expect(resolveRepoRoot(wt)).toBe(resolve(wt));
      expect(resolveOriginUrl(wt)).toBe("https://github.com/example/fast-path.git");

      const primaryHook = installPrePushHook(wt);
      for (const root of [repo, wt]) {
        const hook = inspectPrePushHook(root);
        expect(hook.installed).toBe(true);
        expect(realpathSync.native(hook.path)).toBe(realpathSync.native(primaryHook.path));
      }
      runGit(repo, ["config", "core.hooksPath", "custom-hooks"]);
      const custom = installPrePushHook(wt);
      expect(realpathSync.native(custom.path)).toBe(realpathSync.native(join(wt, "custom-hooks", "pre-push")));
      expect(inspectPrePushHook(wt).installed).toBe(true);
      writeFileSync(custom.path, "#!/bin/sh\n# owlgate check-push\nexit 1\n");
      expect(inspectPrePushHook(wt).installed).toBe(false);
      expect(() => installPrePushHook(wt)).toThrow("Existing pre-push hook");
      expect(inspectPrePushHook(wt).installed).toBe(false);

      const noOrigin = cloneGitRepoTemplate(emptyRepoTpl, join(base, "no-origin"));
      expect(resolveOriginUrl(noOrigin)).toBeNull();
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("uses first fetch URL on multi-URL origin in primary and linked worktrees while keeping last-wins core options", async () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-git-multi-url-"));
    const prevToken = process.env["GITHUB_TOKEN"];
    try {
      const repo = cloneGitRepoTemplate(committedRepoTpl, join(base, "repo"));
      const primaryUrl = "https://github.com/primary-org/primary-repo.git";
      const mirrorUrl = "https://github.com/mirror-org/mirror-repo.git";
      runGit(repo, ["remote", "add", "origin", primaryUrl]);
      runGit(repo, ["config", "--add", "remote.origin.url", mirrorUrl]);
      runGit(repo, ["config", "--add", "core.bare", "true"]);
      runGit(repo, ["config", "--add", "core.bare", "false"]);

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

  it("reads presence before the first commit without adopting a lease or writing the ledger", async () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-unborn-presence-")), v1DbPath = join(home, "ledger.sqlite");
    const env = { ...process.env, HOME: home, OWLGATE_GLOBAL_POLICY_PATH: join(home, "policy.yaml"), OWLGATE_V1_DB_PATH: v1DbPath };
    const presence = (cwd: string, ...args: string[]) => runCli(["presence", ...args], { cwd, v1DbPath, env });
    try {
      const repo = cloneGitRepoTemplate(emptyRepoTpl, join(home, "new/app"));
      const other = cloneGitRepoTemplate(committedRepoTpl, join(home, "old/app"));
      const blocked = { presence: "online", route: "pep_blocked", allowOracleDecide: false, activeLease: null };
      const status = await presence(repo, "status", "--json");
      expect(status).toMatchObject({ exitCode: 0, output: { ok: true, data: blocked } });
      expect(status.output.data?.["reason"]).toContain("no commits");
      expect(existsSync(v1DbPath)).toBe(false);
      expect((await presence(home, "status", "--json")).output.data?.["route"]).toBe("default_online");
      const global = (await presence(other, "delegate", "--global", "--json")).output.data?.["lease"];
      const scoped = (await presence(other, "delegate", "--repo", "--json")).output.data?.["lease"];
      expect(global).toMatchObject({ scopeType: "global" });
      expect(scoped).toMatchObject({ scopeType: "repo" });

      const store = new SqliteV1Store(v1DbPath);
      try {
        const before = store.db.prepare("PRAGMA data_version").get();
        expect((await presence(repo)).plainText).toContain("no commits");
        expect((await presence(other, "show", "--repo-root", repo, "--json")).output.data).toMatchObject(blocked);
        for (const action of ["delegate", "revoke", "online"]) {
          expect((await presence(repo, action, "--repo", "--json")).exitCode).toBe(1);
        }
        writeFileSync(join(repo, "HEAD"), "untracked");
        expect((await presence(repo, "status", "--json")).output.data).toMatchObject(blocked);
        expect(store.db.prepare("PRAGMA data_version").get()).toEqual(before);

        store.setSetting("paused", "1");
        const paused = (await presence(repo, "status", "--json")).output.data;
        expect(paused).toMatchObject({ ...blocked, route: "paused" });
        expect(paused?.["reason"]).toMatch(/no commits.*cannot verify.*paused/i);
        expect((await presence(repo)).plainText).toContain(paused?.["reason"]);
        store.deleteSetting("paused");
      } finally { store.close(); }
      expect((await presence(other, "status", "--json")).output.data?.["activeLease"]).toEqual(scoped);
      runGit(repo, ["commit", "--allow-empty", "-m", "first"]);
      expect((await presence(repo, "status", "--json")).output.data?.["activeLease"]).toEqual(global);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });

  it("keeps a broken branch ref distinct from an unborn branch in presence status", async () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-broken-head-"));
    try {
      const cwd = cloneGitRepoTemplate(emptyRepoTpl, join(home, "app"));
      writeFileSync(join(cwd, ".git/refs/heads/main"), "broken\n");
      const status = () => runCli(["presence", "status", "--json"], { cwd, v1DbPath: join(home, "ledger.sqlite"), env: { HOME: home } });
      const failure = { exitCode: 1, output: { ok: false, error: { code: "COMMAND_ERROR" } } };
      expect(await status()).toMatchObject(failure);
      writeFileSync(join(cwd, "HEAD"), "untracked");
      expect(await status()).toMatchObject(failure);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });

  it("matches git rev-parse/show-ref for loose refs, detached HEAD, unborn branch, tag collision, packed-refs, linked worktrees, and GIT_DIR override", () => {
    const base = mkdtempSync(join(tmpdir(), "owlgate-git-head-fast-"));
    const prevGitDir = process.env["GIT_DIR"];
    try {
      const unborn = cloneGitRepoTemplate(emptyRepoTpl, join(base, "unborn"));
      expect(() => resolveCurrentBranch(unborn)).toThrow();
      expect(() => resolveHeadSha(unborn)).toThrow();
      expect(localBranchExists(unborn, "main")).toBe(false);

      const repo = cloneGitRepoTemplate(committedRepoTpl, join(base, "repo"));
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

      runGit(repo, ["pack-refs", "--all"]);
      expect(resolveHeadSha(repo)).toBe(mainSha);
      expect(resolveCurrentBranch(repo)).toBe("main");
      expect(localBranchExists(repo, "main")).toBe(true);
      expect(localBranchExists(repo, "feat/linked")).toBe(true);
      expect(localBranchExists(repo, "missing-after-pack")).toBe(false);

      runGit(repo, ["checkout", "-b", "ambig"]);
      runGit(repo, ["tag", "ambig"]);
      expect(resolveCurrentBranch(repo)).toBe(runGit(repo, ["rev-parse", "--abbrev-ref", "HEAD"]));
      expect(resolveCurrentBranch(repo)).toBe("heads/ambig");

      runGit(repo, ["checkout", "--detach", mainSha]);
      expect(resolveHeadSha(repo)).toBe(mainSha);
      expect(resolveCurrentBranch(repo)).toBe("HEAD");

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
        seedJudgedRound(store, repoRoot, "rev-origin-check");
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
      createPluginWorker({
        v1DbPath: dbPath,
        discoverHosts: async () => ({ hosts: [] }),
        listModels: async () => ({ models: [] }),
        listInstalledAgents: async () => [],
        listRateLimits: async () => [],
        fetchLatestReleaseTag: async () => ({ ok: false }),
      })(fakeOrca);
      await Promise.resolve();
      const hookDeny = hooks.get("agent.tool.before")!({
        tool: "Bash",
        workspaceId: `ws::${repoRoot}`,
        input: { command: `git push origin ${repoCtx.branch}` },
      }) as { deny?: string } | undefined;
      expect(hookDeny?.deny).toBeUndefined();
      const leaseRes = (await handlers.get("v2.delegation.grantLease")!({
        scopeType: "repo",
        repoRoot: targetDir,
        forDuration: "1h",
      })) as { ok?: boolean; lease?: { repo?: string | null } };
      expect(leaseRes.ok).toBe(true);
      if (expectedUrl) expect(leaseRes.lease?.repo).toBe(expectedSlug);
      else {
        expect(leaseRes.lease?.repo).toMatch(/^local\/\/v1\/[a-f0-9]{64}$/);
        const presence = await runCli(["presence", "status", "--json"], { cwd: targetDir, v1DbPath: dbPath });
        expect(presence.output.data?.["activeLease"]).toEqual(leaseRes.lease);
      }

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

      const noOriginRepo = cloneGitRepoTemplate(committedRepoTpl, join(base, "no-origin-repo"));
      await assertOriginMatchesGitEverywhere(noOriginRepo, null, "local/no-origin-repo");

      const wtPrimary = cloneGitRepoTemplate(committedRepoTpl, join(base, "wt-primary"));
      const wtChild = join(base, "wt-child");
      runGit(wtPrimary, ["worktree", "add", "-b", "feat/wt-cfg", wtChild]);
      runGit(wtPrimary, ["config", "extensions.worktreeConfig", "true"]);
      const wtOrigin = "https://github.com/wt-org/wt-only-repo.git";
      runGit(wtChild, ["config", "--worktree", "remote.origin.url", wtOrigin]);
      await assertOriginMatchesGitEverywhere(wtChild, wtOrigin, "wt-org/wt-only-repo");

      const incDir = join(base, "inc-zone");
      const incRepo = cloneGitRepoTemplate(committedRepoTpl, join(incDir, "inc-repo"));
      const incTarget = join(fakeHome, "inc-origin.gitconfig");
      const incOrigin = "https://github.com/inc-org/inc-repo.git";
      writeFileSync(incTarget, `[remote "origin"]\n\turl = ${incOrigin}\n`, "utf8");
      writeFileSync(
        join(fakeHome, ".gitconfig"),
        `[includeIf "gitdir/i:**/inc-zone/"]\n\tpath = ${incTarget.replace(/\\/g, "/")}\n`,
        "utf8",
      );
      let gitIncUrl: string | null = null;
      try { gitIncUrl = runGit(incRepo, ["remote", "get-url", "origin"]); } catch {}
      await assertOriginMatchesGitEverywhere(
        incRepo,
        gitIncUrl,
        gitIncUrl ? "inc-org/inc-repo" : "local/inc-repo",
      );

      runGit(incRepo, ["remote", "add", "origin", "corp:inc-org/inc-repo.git"]);
      writeFileSync(incTarget, `[url "https://github.com/"]\n\tinsteadOf = corp:\n`, "utf8");
      await assertOriginMatchesGitEverywhere(incRepo, incOrigin, "inc-org/inc-repo");

      const rewriteRepo = cloneGitRepoTemplate(committedRepoTpl, join(base, "rewrite-repo"));
      const rewriteNested = join(rewriteRepo, "packages", "sub");
      mkdirSync(rewriteNested, { recursive: true });
      runGit(rewriteRepo, ["remote", "add", "origin", "gh:rewrite-org/rewrite-repo.git"]);
      writeFileSync(
        join(fakeHome, ".gitconfig"),
        `[url "https://github.com/"]\n\tinsteadOf = gh:\n`,
        "utf8",
      );
      await assertOriginMatchesGitEverywhere(rewriteNested, "https://github.com/rewrite-org/rewrite-repo.git", "rewrite-org/rewrite-repo");

      const globalOriginRepo = cloneGitRepoTemplate(committedRepoTpl, join(base, "global-origin-repo"));
      const globalOriginNested = join(globalOriginRepo, "src", "nested");
      mkdirSync(globalOriginNested, { recursive: true });
      runGit(globalOriginRepo, ["remote", "add", "origin", "https://github.com/local-org/local-repo.git"]);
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
      writeFileSync(join(winEtcDir, "gitconfig"), "[core]\n\tautocrlf = true\n", "utf8");
      expect(hasExternalOriginOrUrlRewriteConfig("win32", winBaseEnv)).toBe(false);
      writeFileSync(join(winEtcDir, "gitconfig"), '[url "https://github.com/"]\n\tinsteadOf = corp:\n', "utf8");
      expect(hasExternalOriginOrUrlRewriteConfig("win32", winBaseEnv)).toBe(true);
      writeFileSync(join(winEtcDir, "gitconfig"), "[core]\n\tautocrlf = true\n", "utf8");
      writeFileSync(join(winProgData, "Git", "config"), '[url "https://github.com/"]\n\tinsteadOf = pd:\n', "utf8");
      expect(hasExternalOriginOrUrlRewriteConfig("win32", winBaseEnv)).toBe(true);
      expect(hasExternalOriginOrUrlRewriteConfig("win32", { ...winBaseEnv, PATH: winEmptyHome })).toBe(true);
      rmSync(join(fakeHome, ".gitconfig"), { force: true });
      const sysCfgPath = join(base, "system.gitconfig");
      writeFileSync(sysCfgPath, '[url "https://github.com/"]\n\tinsteadOf = sysgh:\n', "utf8");
      const sysRepo = cloneGitRepoTemplate(committedRepoTpl, join(base, "sys-rewrite-repo"));
      const sysNested = join(sysRepo, "deep", "dir");
      mkdirSync(sysNested, { recursive: true });
      runGit(sysRepo, ["remote", "add", "origin", "sysgh:sys-org/sys-repo.git"]);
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
