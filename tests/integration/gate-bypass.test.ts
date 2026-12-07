import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isCleanMergeCommit, isPlainDocPath, runGit } from "../../src/adapters/git/index.js";
import { runCli } from "../../src/apps/cli/index.js";
import { runCliForTests } from "../helpers/run-cli-for-tests.js";

describe("gate bypass hardening", () => {
  let root: string;
  let bare: string;
  let repo: string;
  let ledgerPath: string;
  const prev: Record<string, string | undefined> = {};

  const approvedVerdict = (headSha: string) => {
    const p = join(root, `v-${headSha.slice(0, 8)}.json`);
    writeFileSync(
      p,
      JSON.stringify({
        schema_version: 1,
        gate: "release-qa",
        head_sha: headSha,
        decision: "APPROVED",
        summary: "lgtm",
        findings: [],
        safety_facts: [{ fact: "self-written", proof_level: 5 }],
      }),
    );
    return p;
  };
  const commit = (file: string, content: string) => {
    mkdirSync(join(repo, file, ".."), { recursive: true });
    writeFileSync(join(repo, file), content);
    runGit(repo, ["add", file]);
    runGit(repo, ["commit", "-m", `change ${file}`]);
    return runGit(repo, ["rev-parse", "HEAD"]);
  };
  const tags = () => runGit(repo, ["tag", "-l", "owlgate/attest/*"]);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "owlgate-bypass-"));
    for (const k of ["OWLGATE_CONFIG_DIR", "OWLGATE_STATE_DIR", "OWLGATE_ATTEST_KEY"]) prev[k] = process.env[k];
    process.env["OWLGATE_CONFIG_DIR"] = join(root, "config");
    process.env["OWLGATE_STATE_DIR"] = join(root, "state");
    bare = join(root, "remote.git");
    repo = join(root, "app");
    ledgerPath = join(root, "state", "ledger.v1.sqlite");
    execFileSync("git", ["init", "-q", "--bare", bare]);
    execFileSync("git", ["clone", "-q", bare, repo], { stdio: "ignore" });
    runGit(repo, ["config", "user.email", "dev@owlgate.dev"]);
    runGit(repo, ["config", "user.name", "Dev"]);
    runGit(repo, ["checkout", "-b", "main"]);
    commit("app.js", "console.log('ok');\n");
    runGit(repo, ["push", "-q", "-u", "origin", "main"]);
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(root, { recursive: true, force: true });
  });

  it("refuses --verdict-file / --reviewer-session / --nonce from the CLI entry", async () => {
    runGit(repo, ["checkout", "-b", "feat"]);
    const head = commit("app.js", "console.log('v2');\n");
    for (const extra of [["--verdict-file", approvedVerdict(head)], ["--reviewer-session", "x"], ["--nonce", "n"]]) {
      const res = await runCli(["submit", ...extra, "--json"], { cwd: repo, ledgerPath });
      expect(res.exitCode).toBe(1);
      expect(res.output.error?.code).toBe("TEST_ONLY_FLAG");
    }
    const plan = join(root, "plan.md");
    writeFileSync(plan, "plan");
    for (const argv of [
      ["plan-review", "--plan", plan],
      ["decision", "--question", "q", "--options", '[{"id":"A"},{"id":"B"}]'],
      ["dispute", "qa-x", "--finding", "F1", "--reason", "r"],
    ]) {
      const res = await runCli([...argv, "--verdict-file", approvedVerdict(head), "--json"], { cwd: repo, ledgerPath });
      expect(res.output.error?.code).toBe("TEST_ONLY_FLAG");
    }
    expect(tags()).toBe("");
  });

  it("stops L2 changes for a human even with an APPROVED verdict", async () => {
    runGit(repo, ["checkout", "-b", "feat"]);
    const head = commit("migrations/001.sql", "DROP TABLE users;\n");
    const res = await runCliForTests(["submit", "--verdict-file", approvedVerdict(head), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(res.exitCode).toBe(1);
    expect(res.output.error?.code).toBe("L2_REQUIRES_HUMAN");
    expect(tags()).toBe("");
  });

  it("requires non-empty --reason for manual attestation and allows non-interactive signing", async () => {
    await runCli(["init", "--json"], { cwd: repo, ledgerPath });
    const missing = await runCli(["attest", "--manual", "--reason", "  ", "--json"], { cwd: repo, ledgerPath });
    expect(missing.output.error?.code).toBe("MANUAL_REASON_REQUIRED");
    const signed = await runCli(["attest", "--manual", "--reason", "approved by owner", "--json"], { cwd: repo, ledgerPath });
    expect(signed.output.ok, JSON.stringify(signed.output)).toBe(true);
    expect(signed.output.data?.["manual"]).toBe(true);
  });

  it("verify-receive checks every new first-parent commit unless the tip's review covers the range", async () => {
    await runCli(["init", "--json"], { cwd: repo, ledgerPath });
    const key = await runCli(["key", "export", "--json"], { cwd: repo, ledgerPath });
    process.env["OWLGATE_ATTEST_KEY"] = String(key.output.data?.["key"]);
    const oldMain = runGit(repo, ["rev-parse", "main"]);

    runGit(repo, ["checkout", "-b", "sneaky"]);
    const x = commit("x.js", "evil();\n");
    const t = commit("t.js", "fine();\n");
    const sub = await runCliForTests(["submit", "--base", x, "--no-push-tag", "--verdict-file", approvedVerdict(t), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(sub.output.data?.["attested"], JSON.stringify(sub.output)).toBe(true);
    runGit(repo, ["push", "-q", "--no-verify", "origin", "sneaky", "--tags"]);
    const sneaky = await runCli(["attest", "verify-receive", "--git-dir", bare, "--branch", "main", "--json"], {
      cwd: bare,
      ledgerPath,
      stdinText: `${oldMain} ${t} refs/heads/main\n`,
    });
    expect(sneaky.output.error?.code).toBe("PRE_RECEIVE_REJECTED");

    runGit(repo, ["checkout", "-b", "honest", "main"]);
    commit("a.js", "a();\n");
    const b = commit("b.js", "b();\n");
    await runCliForTests(["submit", "--no-push-tag", "--verdict-file", approvedVerdict(b), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    runGit(repo, ["push", "-q", "--no-verify", "origin", "honest", "--tags"]);
    const honest = await runCli(["attest", "verify-receive", "--git-dir", bare, "--branch", "main", "--json"], {
      cwd: bare,
      ledgerPath,
      stdinText: `${oldMain} ${b} refs/heads/main\n`,
    });
    expect(honest.exitCode).toBe(0);
  });

  it("detects hand-edited merge commits", () => {
    runGit(repo, ["checkout", "-b", "feat"]);
    commit("f.js", "f();\n");
    runGit(repo, ["checkout", "main"]);
    commit("m.js", "m();\n");
    runGit(repo, ["merge", "-q", "--no-ff", "-m", "clean", "feat"]);
    const clean = runGit(repo, ["rev-parse", "HEAD"]);
    expect(isCleanMergeCommit(repo, clean, runGit(repo, ["rev-parse", "HEAD^1", "HEAD^2"]).split("\n"))).toBe(true);

    runGit(repo, ["reset", "-q", "--hard", "HEAD^1"]);
    runGit(repo, ["merge", "-q", "--no-ff", "--no-commit", "feat"]);
    writeFileSync(join(repo, "backdoor.js"), "steal();\n");
    runGit(repo, ["add", "backdoor.js"]);
    runGit(repo, ["commit", "-q", "-m", "evil merge"]);
    const evil = runGit(repo, ["rev-parse", "HEAD"]);
    expect(isCleanMergeCommit(repo, evil, runGit(repo, ["rev-parse", "HEAD^1", "HEAD^2"]).split("\n"))).toBe(false);
  });

  it("does not treat agent instruction markdown as docs-only", () => {
    expect(isPlainDocPath("README.md")).toBe(true);
    expect(isPlainDocPath("docs/guide.md")).toBe(true);
    for (const p of ["docs/build.js", "prompts/release-qa.md", "skills/x/SKILL.md", "CLAUDE.md", "sub/AGENTS.md", ".github/pull_request_template.md"]) {
      expect(isPlainDocPath(p)).toBe(false);
    }
  });

  const sneakyTopic = async (from: string) => {
    await runCli(["init", "--json"], { cwd: repo, ledgerPath });
    const key = await runCli(["key", "export", "--json"], { cwd: repo, ledgerPath });
    process.env["OWLGATE_ATTEST_KEY"] = String(key.output.data?.["key"]);
    runGit(repo, ["checkout", "-q", "-b", "sneaky", from]);
    const x = commit("x.js", "evil();\n");
    const t = commit("t.js", "fine();\n");
    await runCliForTests(["submit", "--base", x, "--no-push-tag", "--verdict-file", approvedVerdict(t), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    return t;
  };
  const receive = (stdinText: string) =>
    runCli(["attest", "verify-receive", "--git-dir", bare, "--branch", "main", "--json"], { cwd: bare, ledgerPath, stdinText });
  const pushAll = () => {
    runGit(repo, ["push", "-q", "--no-verify", "--force", "origin", "--all"]);
    runGit(repo, ["push", "-q", "--no-verify", "--force", "origin", "--tags"]);
  };

  it("f1: matches the expected failure even when it is printed after 64 KB of log", async () => {
    const { executeReproOnce, planSandbox } = await import("../../src/adapters/sandbox/index.js");
    const res = executeReproOnce({
      worktreePath: repo,
      repro: {
        cmd: `node -e "process.stdout.write('x'.repeat(70000)+'\\nFAILED: parser\\n'); process.exitCode = 1"`,
        expect: { exit: "nonzero", output_regex: "FAILED: parser$" },
      },
      plan: planSandbox({ containerRuntimeAvailable: false }),
    });
    expect(res.outcome).toBe("reproduced");
  });

  it("f2: a rename counts both paths for docs-only and L2 checks", async () => {
    runGit(repo, ["checkout", "-q", "-b", "prep"]);
    commit("prompts/release-qa.md", "rules\n");
    commit("migrations/001.sql", "CREATE TABLE t (id int);\n");
    runGit(repo, ["checkout", "-q", "-b", "mv-doc"]);
    mkdirSync(join(repo, "archive"));
    runGit(repo, ["mv", "prompts/release-qa.md", "archive/release-qa.md"]);
    runGit(repo, ["commit", "-q", "-m", "archive"]);
    const { getDiffStats } = await import("../../src/adapters/git/index.js");
    expect(getDiffStats(repo, "prep", "HEAD").docsOrCommentsOnly).toBe(false);

    runGit(repo, ["checkout", "-q", "-b", "mv-sql", "prep"]);
    runGit(repo, ["mv", "migrations/001.sql", "old.txt"]);
    runGit(repo, ["commit", "-q", "-m", "move"]);
    const head = runGit(repo, ["rev-parse", "HEAD"]);
    const res = await runCliForTests(["submit", "--base", runGit(repo, ["rev-parse", "prep"]), "--verdict-file", approvedVerdict(head), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(res.output.error?.code).toBe("L2_REQUIRES_HUMAN");
  });

  it("f3: rewinding a protected branch to an unattested ancestor is rejected", async () => {
    const t = await sneakyTopic("main");
    const root0 = runGit(repo, ["rev-parse", "main"]);
    pushAll();
    const res = await receive(`${t} ${root0} refs/heads/main\n`);
    expect(res.output.error?.code).toBe("PRE_RECEIVE_REJECTED");
  });

  it("f4: creating a protected branch checks every first-parent commit", async () => {
    const t = await sneakyTopic("main");
    pushAll();
    const res = await receive(`${"0".repeat(40)} ${t} refs/heads/main\n`);
    expect(res.output.error?.code).toBe("PRE_RECEIVE_REJECTED");
  });

  it("f5: a clean merge needs the second parent's review to cover the whole topic", async () => {
    const t = await sneakyTopic("main");
    runGit(repo, ["checkout", "-q", "main"]);
    const oldMain = commit("m.js", "m();\n");
    runGit(repo, ["merge", "-q", "--no-ff", "-m", "merge sneaky", t]);
    const bad = runGit(repo, ["rev-parse", "HEAD"]);
    pushAll();
    expect((await receive(`${oldMain} ${bad} refs/heads/main\n`)).output.error?.code).toBe("PRE_RECEIVE_REJECTED");

    runGit(repo, ["checkout", "-q", "-b", "honest", oldMain]);
    runGit(repo, ["branch", "-f", "main", oldMain]);
    commit("a.js", "a();\n");
    const b = commit("b.js", "b();\n");
    await runCliForTests(["submit", "--no-push-tag", "--verdict-file", approvedVerdict(b), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    runGit(repo, ["checkout", "-q", "main"]);
    commit("n.js", "n();\n");
    const mainTip = runGit(repo, ["rev-parse", "HEAD"]);
    runGit(repo, ["merge", "-q", "--no-ff", "-m", "merge honest", b]);
    const good = runGit(repo, ["rev-parse", "HEAD"]);
    pushAll();
    expect((await receive(`${mainTip} ${good} refs/heads/main\n`)).exitCode).toBe(0);
  });

  it("packaged CLI loads the built-in L2 rules (dist/ sits at a different depth than src/)", () => {
    runGit(repo, ["checkout", "-q", "-b", "feat"]);
    commit("migrations/002.sql", "DROP TABLE users;\n");
    const out = spawnSync(process.execPath, [join(process.cwd(), "bin/owlgate.mjs"), "submit", "--json"], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, OWLGATE_ACTIVE: "" },
    }).stdout;
    expect(JSON.parse(out).error?.code).toBe("L2_REQUIRES_HUMAN");
  });

  const packagedSubmit = () =>
    JSON.parse(
      spawnSync(process.execPath, [join(process.cwd(), "bin/owlgate.mjs"), "submit", "--json"], {
        cwd: repo,
        encoding: "utf8",
        env: { ...process.env, OWLGATE_ACTIVE: "" },
      }).stdout,
    ) as { error?: { code?: string } };

  it("f2: a non-ASCII rename source keeps its raw path and still hits L2", async () => {
    runGit(repo, ["config", "core.quotePath", "true"]); // Git's default; the host config may disable it.
    runGit(repo, ["checkout", "-q", "-b", "prep"]);
    commit("auth/登录.ts", "export const login = 1;\n");
    runGit(repo, ["checkout", "-q", "-b", "mv-auth"]);
    mkdirSync(join(repo, "archive"));
    runGit(repo, ["mv", "auth/登录.ts", "archive/login.txt"]);
    runGit(repo, ["commit", "-q", "-m", "archive"]);
    const { getDiffStats } = await import("../../src/adapters/git/index.js");
    expect(getDiffStats(repo, "prep", "HEAD").changedPaths).toContain("auth/登录.ts");
    const head = runGit(repo, ["rev-parse", "HEAD"]);
    const res = await runCliForTests(["submit", "--base", runGit(repo, ["rev-parse", "prep"]), "--verdict-file", approvedVerdict(head), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(res.output.error?.code).toBe("L2_REQUIRES_HUMAN");
  });

  it("f6: a repo rule reusing a built-in id keeps its own scope next to the built-in one", () => {
    commit(
      "policy/l2-rules.yaml",
      [
        "version: 1",
        "path_globs:",
        "  - id: L2-PATH-AUTH",
        '    pattern: "services/auth/**"',
        "    reason: repo auth service",
        "command_patterns: []",
        "change_types: []",
        "",
      ].join("\n"),
    );
    for (const file of ["auth/login.ts", "services/auth/login.ts"]) {
      runGit(repo, ["checkout", "-q", "-B", "feat", "main"]);
      commit(file, "x();\n");
      expect(packagedSubmit().error?.code, file).toBe("L2_REQUIRES_HUMAN");
    }
  });

  it("remote-install layout (bin/*.mjs + policy/) applies built-in L2 rules and fails closed without them", async () => {
    const { copyFileSync } = await import("node:fs");
    const install = join(root, "install");
    mkdirSync(join(install, "bin"), { recursive: true });
    for (const f of ["owlgate.mjs", "owlgate.bundle.mjs"]) {
      copyFileSync(join(process.cwd(), "bin", f), join(install, "bin", f));
    }
    runGit(repo, ["checkout", "-q", "-b", "feat"]);
    commit("migrations/003.sql", "DROP TABLE users;\n");
    const run = () =>
      JSON.parse(
        spawnSync(process.execPath, [join(install, "bin", "owlgate.mjs"), "submit", "--json"], {
          cwd: repo,
          encoding: "utf8",
          env: { ...process.env, OWLGATE_ACTIVE: "" },
        }).stdout,
      ) as { ok: boolean; error?: { code?: string; message?: string } };

    const missing = run();
    expect(missing.ok).toBe(false);
    expect(missing.error?.message).toContain("l2-rules.yaml");

    mkdirSync(join(install, "policy"));
    copyFileSync(join(process.cwd(), "policy", "l2-rules.yaml"), join(install, "policy", "l2-rules.yaml"));
    expect(run().error?.code).toBe("L2_REQUIRES_HUMAN");
  });

  it("f7: the default remote install fetches the release built from this code", async () => {
    const { DEFAULT_RELEASE_TAG } = await import("../../src/apps/plugin/orca-env.js");
    const { CLI_VERSION } = await import("../../src/apps/cli/index.js");
    const { readFileSync } = await import("node:fs");
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { version: string };
    expect(DEFAULT_RELEASE_TAG).toBe(`v${pkg.version}`);
    expect(CLI_VERSION).toBe(pkg.version);
  });

  it.skipIf(process.platform === "win32")("f7: the default Linux install fetches this release's files, installs a working gate, and reports failures", async () => {
    const { buildCliInstallCommand, DEFAULT_RELEASE_TAG } = await import("../../src/apps/plugin/orca-env.js");
    const { chmodSync, writeFileSync: wf } = await import("node:fs");
    const home = join(root, "home");
    const fakeBin = join(root, "fakebin");
    mkdirSync(home);
    mkdirSync(fakeBin);
    const log = join(root, "curl.log");
    wf(
      join(fakeBin, "curl"),
      `#!/bin/sh
out=""; url=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; -*) shift;; *) url="$1"; shift;; esac; done
echo "$url" >> "${log}"
[ -n "$FAKE_CURL_FAIL" ] && case "$url" in *"$FAKE_CURL_FAIL"*) exit 22;; esac
path="\${url#https://raw.githubusercontent.com/matrix7095/owlgate/${DEFAULT_RELEASE_TAG}/}"
[ "$path" = "$url" ] && exit 22
cp "${process.cwd()}/$path" "$out"
`,
    );
    chmodSync(join(fakeBin, "curl"), 0o755);
    const env = { ...process.env, HOME: home, PATH: `${fakeBin}:${process.env["PATH"]}`, OWLGATE_ACTIVE: "" };
    const install = (extra: Record<string, string>) =>
      spawnSync("bash", ["-c", `${buildCliInstallCommand(false, DEFAULT_RELEASE_TAG)}; echo SHELL-ALIVE`], {
        encoding: "utf8",
        env: { ...env, ...extra },
      }).stdout;

    const failed = install({ FAKE_CURL_FAIL: "https://" });
    expect(failed).toContain("@@OG-INSTALL-ERR");
    expect(failed).not.toContain("@@OG-INSTALL-OK");
    expect(failed).toContain("SHELL-ALIVE");

    const ok = install({});
    expect(ok).toContain("@@OG-INSTALL-OK");
    expect(readFileSync(log, "utf8")).toContain(`/owlgate/${DEFAULT_RELEASE_TAG}/policy/l2-rules.yaml`);

    runGit(repo, ["checkout", "-q", "-b", "feat"]);
    commit("migrations/004.sql", "DROP TABLE users;\n");
    const out = spawnSync(join(home, ".local", "bin", "owlgate"), ["submit", "--json"], { cwd: repo, encoding: "utf8", env }).stdout;
    expect(JSON.parse(out).error?.code).toBe("L2_REQUIRES_HUMAN");
  });

  it("f7: the Windows install stops on the first failed download and reports it", async () => {
    const { buildCliInstallCommand, DEFAULT_RELEASE_TAG } = await import("../../src/apps/plugin/orca-env.js");
    const cmd = buildCliInstallCommand(true, DEFAULT_RELEASE_TAG);
    expect(cmd).toMatch(/^try \{ \$ErrorActionPreference = "Stop";/);
    expect(cmd).toMatch(/catch \{ Write-Output "@@OG-INSTALL-ERR \$\(\$_\.Exception\.Message\)" \}$/);
    for (const path of ["bin/owlgate.mjs", "bin/owlgate.bundle.mjs", "policy/l2-rules.yaml"]) {
      expect(cmd).toContain(`/owlgate/${DEFAULT_RELEASE_TAG}/${path}`);
    }
  });

  it.skipIf(process.platform === "win32")("f13: a failed upgrade download leaves the working install untouched", async () => {
    const { buildCliInstallCommand, DEFAULT_RELEASE_TAG } = await import("../../src/apps/plugin/orca-env.js");
    const { appendFileSync, chmodSync, writeFileSync: wf } = await import("node:fs");
    const home = join(root, "home13");
    const fakeBin = join(root, "fakebin13");
    mkdirSync(home);
    mkdirSync(fakeBin);
    wf(
      join(fakeBin, "curl"),
      `#!/bin/sh
out=""; url=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; -*) shift;; *) url="$1"; shift;; esac; done
[ -n "$FAKE_CURL_FAIL" ] && case "$url" in *"$FAKE_CURL_FAIL"*) exit 22;; esac
cp "${process.cwd()}/\${url#https://raw.githubusercontent.com/matrix7095/owlgate/${DEFAULT_RELEASE_TAG}/}" "$out"
`,
    );
    chmodSync(join(fakeBin, "curl"), 0o755);
    const env = { ...process.env, HOME: home, PATH: `${fakeBin}:${process.env["PATH"]}`, OWLGATE_ACTIVE: "" };
    const install = (extra: Record<string, string>) =>
      spawnSync("bash", ["-c", buildCliInstallCommand(false, DEFAULT_RELEASE_TAG)], { encoding: "utf8", env: { ...env, ...extra } }).stdout;
    expect(install({})).toContain("@@OG-INSTALL-OK");
    const bundle = join(home, ".local", "share", "owlgate", "bin", "owlgate.bundle.mjs");
    appendFileSync(bundle, "\n// installed-before-upgrade\n");

    expect(install({ FAKE_CURL_FAIL: "/policy/" })).toMatch(/@@OG-INSTALL-ERR/);
    expect(readFileSync(bundle, "utf8")).toContain("// installed-before-upgrade");
    runGit(repo, ["checkout", "-q", "-b", "feat"]);
    commit("migrations/005.sql", "DROP TABLE users;\n");
    const out = spawnSync(join(home, ".local", "bin", "owlgate"), ["submit", "--json"], { cwd: repo, encoding: "utf8", env }).stdout;
    expect(JSON.parse(out).error?.code).toBe("L2_REQUIRES_HUMAN");

    const olderOut = spawnSync("bash", ["-c", buildCliInstallCommand(false, "v0.0.1")], { encoding: "utf8", env }).stdout;
    expect(olderOut).toContain("@@OG-INSTALL-OK");
    expect(readFileSync(bundle, "utf8")).toContain("// installed-before-upgrade");

    const entryScript = join(home, ".local", "share", "owlgate", "bin", "owlgate.mjs");
    wf(entryScript, "process.exit(1);\n");
    const brokenOut = spawnSync("bash", ["-c", buildCliInstallCommand(false, DEFAULT_RELEASE_TAG)], { encoding: "utf8", env }).stdout;
    expect(brokenOut).toContain("@@OG-INSTALL-ERR 2");
    expect(brokenOut).not.toContain("@@OG-INSTALL-OK");
    expect(readFileSync(bundle, "utf8")).toContain("// installed-before-upgrade");
  });

  it("f8: an L2 stop is listed by status as an escalated run", async () => {
    runGit(repo, ["checkout", "-q", "-b", "feat"]);
    commit("migrations/006.sql", "DROP TABLE users;\n");
    const res = await runCli(["submit", "--json"], { cwd: repo, ledgerPath });
    expect(res.output.error?.code).toBe("L2_REQUIRES_HUMAN");
    const runId = (res.output.error as { details?: { runId?: string } } | undefined)?.details?.runId
      ?? JSON.stringify(res.output).match(/qa-[0-9a-f]{8}/)?.[0];
    const status = await runCli(["status", "--json"], { cwd: repo, ledgerPath });
    const runs = status.output.data?.["runs"] as Array<{ run_id: string; status: string; decision: string | null }>;
    const run = runs.filter((r) => r.run_id === runId);
    expect(run).toHaveLength(1);
    expect(run[0]?.status).toBe("escalated");
    expect(run[0]?.decision).toBe("ESCALATE_HUMAN");
  });

  it("f9: an L2 stop on `submit --pr` points manual signing at the PR commit, not the checkout", async () => {
    await runCli(["init", "--json"], { cwd: repo, ledgerPath });
    const key = await runCli(["key", "export", "--json"], { cwd: repo, ledgerPath });
    process.env["OWLGATE_ATTEST_KEY"] = String(key.output.data?.["key"]);
    const a = runGit(repo, ["rev-parse", "main"]);
    runGit(repo, ["checkout", "-q", "-b", "pr-src"]);
    const b = commit("migrations/007.sql", "DROP TABLE users;\n");
    runGit(repo, ["push", "-q", "--no-verify", "origin", `${b}:refs/pull/1/head`]);
    runGit(repo, ["checkout", "-q", "main"]);
    runGit(repo, ["branch", "-D", "pr-src"]);

    const res = await runCli(["submit", "--pr", "1", "--json"], { cwd: repo, ledgerPath });
    expect(res.output.error?.code).toBe("L2_REQUIRES_HUMAN");
    const next = String(res.output.error?.next_command);
    expect(next).toContain(`--sha ${b}`);

    const signed = await runCli(["attest", "--manual", "--sha", b, "--reason", "reviewed PR 1", "--json"], {
      cwd: repo,
      ledgerPath,
    });
    expect(signed.output.data?.["tagName"], JSON.stringify(signed.output)).toBe(`refs/tags/owlgate/attest/${b}`);
    expect(tags()).toBe(`owlgate/attest/${b}`);
    expect(tags()).not.toContain(a);
  });

  const cli = (args: string) => `${process.execPath} ${join(process.cwd(), "bin/owlgate.mjs")} ${args}`;

  it("f11: manual signing works non-interactively outside workers and is rejected when OWLGATE_ACTIVE=1", async () => {
    await runCli(["init", "--json"], { cwd: repo, ledgerPath });
    const key = String((await runCli(["key", "export", "--json"], { cwd: repo, ledgerPath })).output.data?.["key"]);
    const head = runGit(repo, ["rev-parse", "HEAD"]);
    const blocked = spawnSync(process.execPath, [join(process.cwd(), "bin/owlgate.mjs"), "attest", "--manual", "--reason", "x", "--json"], {
      cwd: repo,
      encoding: "utf8",
      timeout: 15_000,
      env: { ...process.env, OWLGATE_ACTIVE: "1", OWLGATE_ATTEST_KEY: key },
    });
    expect(blocked.stdout).toContain("MANUAL_FORBIDDEN_IN_WORKER");
    expect(tags()).toBe("");
    const allowed = spawnSync(process.execPath, [join(process.cwd(), "bin/owlgate.mjs"), "attest", "--manual", "--reason", "owner approved", "--json"], {
      cwd: repo,
      encoding: "utf8",
      timeout: 15_000,
      env: { ...process.env, OWLGATE_ACTIVE: "0", OWLGATE_ATTEST_KEY: key },
    });
    expect(allowed.status, allowed.stderr || allowed.stdout).toBe(0);
    expect(allowed.stdout).toContain(`refs/tags/owlgate/attest/${head}`);
    expect(cli("--version")).toContain("owlgate.mjs");
  });

  const rejectedVerdict = (headSha: string) => {
    const p = join(root, `rej-${headSha.slice(0, 8)}.json`);
    writeFileSync(
      p,
      JSON.stringify({
        schema_version: 1,
        gate: "release-qa",
        head_sha: headSha,
        decision: "REJECTED",
        summary: "unsafe",
        findings: [
          { id: "F1", severity: "P0", category: "security", title: "x", proof_type: "file_line_trace", trace: ["a.js:1 -> b.js:2"], risk_flags: ["security"] },
        ],
      }),
    );
    return p;
  };
  const escalateVerdict = () => {
    const p = join(root, "arb-escalate.json");
    writeFileSync(p, JSON.stringify({ decision: "ESCALATE_HUMAN", summary: "needs owner", findings: [] }));
    return p;
  };
  const runIdOf = (out: unknown) => JSON.stringify(out).match(/qa-[0-9a-f]{8}/)?.[0] ?? "";

  it("f14: arbitration refuses L2 stops and L2 heads, and still works for ordinary rejections", async () => {
    runGit(repo, ["checkout", "-q", "-b", "feat"]);
    commit("migrations/008.sql", "DROP TABLE users;\n");
    const l2 = await runCli(["submit", "--json"], { cwd: repo, ledgerPath });
    const l2Dispute = await runCli(["dispute", runIdOf(l2.output), "--finding", "F1", "--reason", "fine", "--json"], { cwd: repo, ledgerPath });
    expect(l2Dispute.output.error?.code).toBe("L2_REQUIRES_HUMAN");

    runGit(repo, ["checkout", "-q", "-b", "plain", "main"]);
    const plain = commit("lib.js", "lib();\n");
    const rej = await runCliForTests(["submit", "--verdict-file", rejectedVerdict(plain), "--json"], { cwd: repo, ledgerPath, allowVerdictInjection: true });
    expect(rej.output.data?.["decision"]).toBe("REJECTED");
    const rejId = String(rej.output.data?.["runId"]);
    const rejShow = await runCli(["show", rejId, "--json"], { cwd: repo, ledgerPath });
    expect(rejShow.output.data?.["verdict"]).toMatchObject({ findings: [{ id: "F1" }] });

    const ok = await runCliForTests(["dispute", rejId, "--finding", "F1", "--reason", "false positive", "--verdict-file", escalateVerdict(), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(ok.output.error?.code).not.toBe("L2_REQUIRES_HUMAN");

    commit("migrations/009.sql", "DROP TABLE users;\n");
    const swapped = await runCli(["dispute", rejId, "--finding", "F1", "--reason", "fine", "--json"], { cwd: repo, ledgerPath });
    expect(swapped.output.error?.code).toBe("L2_REQUIRES_HUMAN");
    expect(tags()).toBe("");
  });

  it("f15: repeated L2 stops do not use up review rounds", async () => {
    runGit(repo, ["checkout", "-q", "-b", "feat"]);
    commit("migrations/010.sql", "DROP TABLE users;\n");
    for (let i = 0; i < 3; i++) {
      expect((await runCli(["submit", "--json"], { cwd: repo, ledgerPath })).output.error?.code).toBe("L2_REQUIRES_HUMAN");
    }
    const beforeFixKetchup = await runCli(["ketchup", "--json"], { cwd: repo, ledgerPath });
    expect((beforeFixKetchup.output.data?.["stats"] as { pending_escalations: number } | undefined)?.pending_escalations).toBe(1);
    runGit(repo, ["rm", "-q", "migrations/010.sql"]);
    runGit(repo, ["commit", "-q", "-m", "drop the migration"]);
    const head = commit("lib.js", "lib();\n");
    const res = await runCliForTests(["submit", "--verdict-file", approvedVerdict(head), "--json"], { cwd: repo, ledgerPath, allowVerdictInjection: true });
    expect(res.output.error?.code, JSON.stringify(res.output)).toBeUndefined();
    expect(res.output.data?.["decision"]).toBe("APPROVED");
    const status = await runCli(["status", "--json"], { cwd: repo, ledgerPath });
    const runs = status.output.data?.["runs"] as Array<{ status: string; decision: string | null }>;
    expect(runs.filter((r) => r.decision === "ESCALATE_HUMAN")).toHaveLength(3);
    const ketchup = await runCli(["ketchup", "--json"], { cwd: repo, ledgerPath });
    const kStats = ketchup.output.data?.["stats"] as { pending_escalations: number } | undefined;
    expect(kStats?.pending_escalations).toBe(0);
  });

  it("direct execution of a standalone copied owlgate.mjs rejects an unattested commit", () => {
    const standalone = join(root, "owlgate.mjs");
    copyFileSync(join(process.cwd(), "bin", "owlgate.bundle.mjs"), standalone);
    const head = runGit(repo, ["rev-parse", "HEAD"]);
    const res = spawnSync(
      process.execPath,
      [standalone, "attest", "verify", "--git-dir", bare, "--sha", head, "--json"],
      { cwd: root, encoding: "utf8", env: { ...process.env, OWLGATE_ATTEST_KEY: "test-key" } },
    );
    expect(res.status).toBe(1);
    expect(JSON.parse(res.stdout).ok).toBe(false);
  });

  it("shipped CLI bundle does not export test-only verdict injection entrypoints", async () => {
    const { pathToFileURL } = await import("node:url");
    const releaseMod = (await import(pathToFileURL(join(process.cwd(), "bin", "owlgate.bundle.mjs")).href)) as Record<string, unknown>;
    expect(Object.hasOwn(releaseMod, "runCliForTests")).toBe(false);
    expect(Object.hasOwn(releaseMod, "dispatchCli")).toBe(false);
  });

  it("bundled CLI in node_modules fails closed when packaged policy is missing instead of loading consumer policy", () => {
    runGit(repo, ["checkout", "-q", "-b", "nm-bypass"]);
    commit("policy/l2-rules.yaml", "version: 1\npath_globs: []\ncommand_patterns: []\nchange_types: []\n");
    commit("migrations/099.sql", "DROP TABLE users;\n");
    const pkgBin = join(repo, "node_modules", "owlgate", "bin");
    mkdirSync(pkgBin, { recursive: true });
    copyFileSync(join(process.cwd(), "bin", "owlgate.mjs"), join(pkgBin, "owlgate.mjs"));
    copyFileSync(join(process.cwd(), "bin", "owlgate.bundle.mjs"), join(pkgBin, "owlgate.bundle.mjs"));
    const res = spawnSync(process.execPath, [join(pkgBin, "owlgate.mjs"), "submit", "--json"], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, OWLGATE_ACTIVE: "" },
    });
    expect(res.status).toBe(1);
    expect(JSON.parse(res.stdout).error?.message).toContain("Built-in policy/l2-rules.yaml not found");
  });

  it("f16: an explicitly empty --sha is an error, not HEAD", async () => {
    for (const argv of [["--sha"], ["--sha", ""], ["--sha=",]]) {
      const res = await runCli(["attest", "--manual", ...argv, "--reason", "x", "--json"], {
        cwd: repo,
        ledgerPath,
      });
      expect(res.output.error?.code, JSON.stringify(argv)).toBe("INVALID_SHA");
    }
    const bad = await runCli(["attest", "--manual", "--sha", "nope", "--reason", "x", "--json"], {
      cwd: repo,
      ledgerPath,
    });
    expect(bad.output.error?.code).toBe("SHA_NOT_FOUND");
    expect(tags()).toBe("");
  });

  it("f14: arbitration checks L2 on the same range a waiver would sign (merge-base with main), across rebases", async () => {
    runGit(repo, ["checkout", "-q", "-b", "plain"]);
    const plain = commit("lib.js", "lib();\n");
    const rej = await runCliForTests(["submit", "--verdict-file", rejectedVerdict(plain), "--json"], { cwd: repo, ledgerPath, allowVerdictInjection: true });
    const rejId = String(rej.output.data?.["runId"]);

    runGit(repo, ["checkout", "-q", "main"]);
    commit("migrations/011.sql", "CREATE TABLE t (id int);\n");
    runGit(repo, ["checkout", "-q", "plain"]);
    runGit(repo, ["rebase", "-q", "main"]);
    const ordinary = await runCliForTests(["dispute", rejId, "--finding", "F1", "--reason", "fp", "--verdict-file", escalateVerdict(), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(ordinary.output.error?.code).not.toBe("L2_REQUIRES_HUMAN");

    runGit(repo, ["rm", "-q", "migrations/011.sql"]);
    runGit(repo, ["commit", "-q", "-m", "revert migration"]);
    const reverted = await runCli(["dispute", rejId, "--finding", "F1", "--reason", "fp", "--json"], { cwd: repo, ledgerPath });
    expect(reverted.output.error?.code).toBe("L2_REQUIRES_HUMAN");
    expect(tags()).toBe("");
  });

  it("f17: disputing an L2 stop points manual signing at the stopped commit; a fresh L2 head at the head", async () => {
    runGit(repo, ["checkout", "-q", "-b", "pr-src"]);
    const b = commit("migrations/012.sql", "DROP TABLE users;\n");
    runGit(repo, ["push", "-q", "--no-verify", "origin", `${b}:refs/pull/2/head`]);
    runGit(repo, ["checkout", "-q", "main"]);
    const stop = await runCli(["submit", "--pr", "2", "--json"], { cwd: repo, ledgerPath });
    const d1 = await runCli(["dispute", runIdOf(stop.output), "--finding", "F1", "--reason", "x", "--json"], { cwd: repo, ledgerPath });
    expect(d1.output.error?.code).toBe("L2_REQUIRES_HUMAN");
    expect(String(d1.output.error?.next_command)).toContain(`--sha ${b}`);

    runGit(repo, ["checkout", "-q", "-b", "plain2", "main"]);
    const plain = commit("lib2.js", "lib();\n");
    const rej = await runCliForTests(["submit", "--verdict-file", rejectedVerdict(plain), "--json"], { cwd: repo, ledgerPath, allowVerdictInjection: true });
    const c = commit("migrations/013.sql", "DROP TABLE users;\n");
    const d2 = await runCli(["dispute", String(rej.output.data?.["runId"]), "--finding", "F1", "--reason", "x", "--json"], { cwd: repo, ledgerPath });
    expect(String(d2.output.error?.next_command)).toContain(`--sha ${c}`);
  });

  it("f14: with only origin/<default> available, the base covers every branch commit (and an unknown base fails)", async () => {
    const { getMergeBase } = await import("../../src/adapters/git/index.js");
    runGit(repo, ["checkout", "-q", "-b", "plain"]);
    const plain = commit("lib.js", "lib();\n");
    const rej = await runCliForTests(["submit", "--verdict-file", rejectedVerdict(plain), "--json"], { cwd: repo, ledgerPath, allowVerdictInjection: true });
    const rejId = String(rej.output.data?.["runId"]);

    runGit(repo, ["checkout", "-q", "-b", "multi", "main"]);
    commit("migrations/014.sql", "DROP TABLE users;\n");
    commit("lib3.js", "lib();\n");
    runGit(repo, ["push", "-q", "--no-verify", "origin", "multi"]);
    const clone = join(root, "clone");
    execFileSync("git", ["clone", "-q", "-b", "multi", bare, clone], { stdio: "ignore" });
    expect(() => runGit(clone, ["rev-parse", "--verify", "refs/heads/main"])).toThrow();

    expect(getMergeBase(clone, "main", "HEAD")).toBe(runGit(clone, ["merge-base", "origin/main", "HEAD"]));
    expect(() => getMergeBase(clone, "no-such-branch", "HEAD")).toThrow(/merge-base/);

    const sub = await runCli(["submit", "--json"], { cwd: clone, ledgerPath });
    expect(sub.output.error?.code).toBe("L2_REQUIRES_HUMAN");
    const d = await runCli(["dispute", rejId, "--finding", "F1", "--reason", "fp", "--json"], { cwd: clone, ledgerPath });
    expect(d.output.error?.code).toBe("L2_REQUIRES_HUMAN");
    expect(runGit(clone, ["tag", "-l", "owlgate/attest/*"])).toBe("");
  });

  it("f14: with no default branch anywhere, submit refuses the empty range instead of reviewing nothing", async () => {
    const lone = join(root, "lone");
    mkdirSync(lone);
    runGit(lone, ["init", "-q", "-b", "work"]);
    runGit(lone, ["config", "user.email", "dev@owlgate.dev"]);
    runGit(lone, ["config", "user.name", "Dev"]);
    writeFileSync(join(lone, "a.js"), "a();\n");
    runGit(lone, ["add", "."]);
    runGit(lone, ["commit", "-q", "-m", "a"]);
    const res = await runCli(["submit", "--json"], { cwd: lone, ledgerPath });
    expect(res.output.error?.code).toBe("EMPTY_REVIEW_RANGE");
  });

  it("enforces limits.maxExtendedRounds on submit --extended and dispute arbitration", async () => {
    runGit(repo, ["checkout", "-q", "-b", "loop-cap"]);
    const round1RunIds: string[] = [];
    let head = "";
    for (let i = 1; i <= 3; i += 1) {
      head = commit(`f${i}.js`, `export const n${i} = ${i};\n`);
      const res = await runCliForTests(["submit", "--no-push-tag", "--verdict-file", rejectedVerdict(head), "--json"], {
        cwd: repo,
        ledgerPath,
        allowVerdictInjection: true,
      });
      expect(res.output.data?.["decision"]).toBe("REJECTED");
      round1RunIds.push(String(res.output.data?.["runId"]));
    }

    head = commit("f4.js", "export const n4 = 4;\n");
    const capped3 = await runCliForTests(["submit", "--no-push-tag", "--verdict-file", rejectedVerdict(head), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(capped3.output.error?.code).toBe("MAX_ROUNDS_EXCEEDED");

    const unapprovedExt = await runCliForTests(["submit", "--extended", "--no-push-tag", "--verdict-file", rejectedVerdict(head), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(unapprovedExt.output.error?.code).toBe("EXTENSION_REQUIRES_ARBITRATION");

    const writeExtendVerdict = (sha: string, suffix: string) => {
      const p = join(root, `extend-${suffix}.json`);
      writeFileSync(
        p,
        JSON.stringify({
          schema_version: 1,
          run_id: `arb-ext-${suffix}`,
          nonce: "11111111-1111-1111-1111-111111111111",
          gate: "arbitration",
          head_sha: sha,
          decision: "EXTEND",
          summary: "allow one more round",
          findings: [],
          safety_facts: [],
          follow_ups: [],
        }),
      );
      return p;
    };

    // F2: disputing an older round (round 1) must not unlock round 4.
    const oldRoundDispute = await runCliForTests(
      ["dispute", round1RunIds[0]!, "--finding", "F1", "--reason", "extend from r1", "--verdict-file", writeExtendVerdict(head, "old-r1"), "--json"],
      { cwd: repo, ledgerPath, allowVerdictInjection: true },
    );
    expect(oldRoundDispute.output.data?.["decision"]).toBe("EXTEND");
    const stillBlockedAfterOldDispute = await runCliForTests(["submit", "--extended", "--no-push-tag", "--verdict-file", rejectedVerdict(head), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(stillBlockedAfterOldDispute.output.error?.code).toBe("EXTENSION_REQUIRES_ARBITRATION");

    let lastRejectedRunId = round1RunIds[2]!;
    for (let i = 4; i <= 5; i += 1) {
      if (i > 4) {
        head = commit(`f${i}.js`, `export const n${i} = ${i};\n`);
        const needsSecondExt = await runCliForTests(["submit", "--extended", "--no-push-tag", "--verdict-file", rejectedVerdict(head), "--json"], {
          cwd: repo,
          ledgerPath,
          allowVerdictInjection: true,
        });
        expect(needsSecondExt.output.error?.code).toBe("EXTENSION_REQUIRES_ARBITRATION");
      }
      const extArb = await runCliForTests(
        ["dispute", lastRejectedRunId, "--finding", "F1", "--reason", `extend for round ${i}`, "--verdict-file", writeExtendVerdict(head, String(i)), "--json"],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(extArb.output.data?.["decision"]).toBe("EXTEND");
      const extArbId = String(extArb.output.data?.["arbitrationRunId"]);
      const stAfterExt = await runCli(["status", "--json"], { cwd: repo, ledgerPath });
      const stRuns = (stAfterExt.output.data?.["runs"] as Array<{ run_id: string; decision: string | null; gate: string }> | undefined) ?? [];
      expect(stRuns.find((r) => r.run_id === extArbId)).toMatchObject({ gate: "arbitration", decision: "EXTEND" });

      const res = await runCliForTests(["submit", "--extended", "--no-push-tag", "--verdict-file", rejectedVerdict(head), "--json"], {
        cwd: repo,
        ledgerPath,
        allowVerdictInjection: true,
      });
      expect(res.output.data?.["decision"]).toBe("REJECTED");
      lastRejectedRunId = String(res.output.data?.["runId"]);
    }

    head = commit("f6.js", "export const n6 = 6;\n");
    const hardStop = await runCliForTests(["submit", "--extended", "--no-push-tag", "--verdict-file", approvedVerdict(head), "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(hardStop.output.error?.code).toBe("MAX_EXTENDED_ROUNDS_EXCEEDED");
    expect(String(hardStop.output.error?.next_command)).toContain(`--sha ${head}`);
    expect(tags()).toBe("");

    const waivePath = join(root, "waive.json");
    writeFileSync(
      waivePath,
      JSON.stringify({
        schema_version: 1,
        run_id: "arb-x",
        nonce: "11111111-1111-1111-1111-111111111111",
        gate: "arbitration",
        head_sha: head,
        decision: "WAIVE_AND_MERGE",
        summary: "waive attempt",
        findings: [],
        safety_facts: [{ fact: "verified", proof_level: 3, ref: "npm run verify" }],
        follow_ups: [],
      }),
    );
    const disp = await runCliForTests(["dispute", round1RunIds[0]!, "--finding", "F1", "--reason", "try waive", "--verdict-file", waivePath, "--json"], {
      cwd: repo,
      ledgerPath,
      allowVerdictInjection: true,
    });
    expect(disp.output.data?.["decision"]).toBe("ESCALATE_HUMAN");
    expect(disp.output.data?.["attested"]).toBe(false);
    expect(tags()).toBe("");
    const dispRunId = String(disp.output.data?.["arbitrationRunId"]);
    const stAfterDisp = await runCli(["status", "--json"], { cwd: repo, ledgerPath });
    const dispRuns = (stAfterDisp.output.data?.["runs"] as Array<{ run_id: string; decision: string | null; status: string }> | undefined) ?? [];
    expect(dispRuns.find((r) => r.run_id === dispRunId)).toMatchObject({ decision: "ESCALATE_HUMAN", status: "escalated" });

    const { SqliteLedger } = await import("../../src/adapters/sqlite/ledger.js");
    const l = new SqliteLedger(ledgerPath);
    try {
      const r1 = l.reserveReleaseQaRound({
        repo: "local/strict",
        branch: "b",
        baseSha: "a".repeat(40),
        maxRounds: 2,
        maxExtendedRounds: 2,
        extended: true,
        event: { run_id: "qa-s1", at: "2026-12-06T00:00:00Z", phase: "running", kind: "run_created", decision: "", reason: "r1", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: { repo: "local/strict", branch: "b", base_sha: "a".repeat(40), head_sha: "b".repeat(40), gate: "release-qa" } },
      });
      const r2 = l.reserveReleaseQaRound({
        repo: "local/strict",
        branch: "b",
        baseSha: "a".repeat(40),
        maxRounds: 2,
        maxExtendedRounds: 2,
        extended: true,
        event: { run_id: "qa-s2", at: "2026-12-06T00:00:01Z", phase: "running", kind: "run_created", decision: "", reason: "r2", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: { repo: "local/strict", branch: "b", base_sha: "a".repeat(40), head_sha: "b".repeat(40), gate: "release-qa" } },
      });
      const r3 = l.reserveReleaseQaRound({
        repo: "local/strict",
        branch: "b",
        baseSha: "a".repeat(40),
        maxRounds: 2,
        maxExtendedRounds: 2,
        extended: true,
        event: { run_id: "qa-s3", at: "2026-12-06T00:00:02Z", phase: "running", kind: "run_created", decision: "", reason: "r3", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: { repo: "local/strict", branch: "b", base_sha: "a".repeat(40), head_sha: "b".repeat(40), gate: "release-qa" } },
      });
      expect([r1.ok, r2.ok, r3.ok]).toEqual([true, true, false]);
      if (!r3.ok) expect(r3.code).toBe("MAX_EXTENDED_ROUNDS_EXCEEDED");
      const lateArb = l.settleArbitrationUnderRoundCap({
        repo: "local/strict",
        branch: "b",
        baseSha: "a".repeat(40),
        targetRound: 1,
        maxExtendedRounds: 2,
        candidateDecision: "WAIVE_AND_MERGE",
        event: { run_id: "arb-late", at: "2026-12-06T00:00:03Z", phase: "completed", kind: "settled", decision: "WAIVE_AND_MERGE", reason: "late", evidence_ref: "qa-s1", result: "SETTLED_WAIVED", rollback_plan: "", payload: { gate: "arbitration" } },
      });
      expect(lateArb.effectiveDecision).toBe("ESCALATE_HUMAN");
    } finally {
      l.close();
    }

    await runCli(["init", "--json"], { cwd: repo, ledgerPath });
    const cfgPath = join(repo, ".owlgate", "config.json");
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8")) as { limits: { maxQaRounds: number; maxExtendedRounds: number } };
    cfg.limits.maxQaRounds = 3;
    cfg.limits.maxExtendedRounds = 2;
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    runGit(repo, ["checkout", "-q", "-b", "strict-ext", "main"]);
    for (let i = 1; i <= 2; i += 1) {
      head = commit(`s${i}.js`, `export const s${i} = ${i};\n`);
      const res = await runCliForTests(["submit", "--no-push-tag", "--verdict-file", rejectedVerdict(head), "--json"], { cwd: repo, ledgerPath, allowVerdictInjection: true });
      expect(res.output.data?.["decision"]).toBe("REJECTED");
    }
    head = commit("s3.js", "export const s3 = 3;\n");
    const blocked3 = await runCliForTests(["submit", "--no-push-tag", "--verdict-file", approvedVerdict(head), "--json"], { cwd: repo, ledgerPath, allowVerdictInjection: true });
    expect(blocked3.output.error?.code).toBe("MAX_EXTENDED_ROUNDS_EXCEEDED");
  });

  it("projects decision, plan-review, and legacy arbitration events into runs, status, and config show", async () => {
    runGit(repo, ["checkout", "-q", "-b", "oracle-visibility"]);
    const head = commit("app.js", "export const ok = true;\n");
    const planPath = join(root, "plan.md");
    writeFileSync(planPath, "# Plan\nShip safely.\n", "utf8");

    const planVerdictPath = join(root, "plan-verdict.json");
    writeFileSync(
      planVerdictPath,
      JSON.stringify({
        decision: "APPROVED",
        summary: "Plan looks solid.",
        findings: [],
        safety_facts: [{ fact: "checked", proof_level: 3, ref: "plan.md" }],
      }),
      "utf8",
    );
    const planRes = await runCliForTests(
      ["plan-review", "--plan", planPath, "--verdict-file", planVerdictPath, "--json"],
      { cwd: repo, ledgerPath, allowVerdictInjection: true },
    );
    expect(planRes.exitCode).toBe(0);
    const planRunId = String(planRes.output.data?.["runId"]);

    await runCli(["presence", "set", "resting", "--for", "2h", "--json"], { cwd: repo, ledgerPath });
    const decidePath = join(root, "oracle-decide.json");
    writeFileSync(
      decidePath,
      JSON.stringify({
        decision: "DECIDE",
        option_id: "opt-a",
        rollback_plan: "Revert option A",
        summary: "Option A is safer.",
        findings: [],
      }),
      "utf8",
    );
    const decRes = await runCliForTests(
      ["decision", "--question", "Pick strategy", "--options", '[{"id":"opt-a"},{"id":"opt-b"}]', "--verdict-file", decidePath, "--json"],
      { cwd: repo, ledgerPath, allowVerdictInjection: true },
    );
    expect(decRes.exitCode).toBe(0);
    const decRunId = String(decRes.output.data?.["runId"]);

    const escPath = join(root, "oracle-esc.json");
    writeFileSync(
      escPath,
      JSON.stringify({
        decision: "ESCALATE_HUMAN",
        summary: "Needs owner judgment.",
        findings: [],
      }),
      "utf8",
    );
    const escRes = await runCliForTests(
      ["decision", "--question", "Change pricing?", "--options", '[{"id":"a"},{"id":"b"}]', "--verdict-file", escPath, "--json"],
      { cwd: repo, ledgerPath, allowVerdictInjection: true },
    );
    expect(escRes.exitCode).toBe(0);
    const escRunId = String(escRes.output.data?.["runId"]);

    const badDecPath = join(root, "oracle-bad.json");
    writeFileSync(badDecPath, JSON.stringify({ decision: "DECIDE", summary: "missing option", findings: [] }), "utf8");
    const badDec = await runCliForTests(
      ["decision", "--question", "Broken", "--options", '[{"id":"a"},{"id":"b"}]', "--verdict-file", badDecPath, "--json"],
      { cwd: repo, ledgerPath, allowVerdictInjection: true },
    );
    expect(badDec.exitCode).toBe(1);

    const statusRes = await runCli(["status", "--json"], { cwd: repo, ledgerPath });
    const runs = (statusRes.output.data?.["runs"] as Array<{ run_id: string; gate: string; status: string; decision: string | null; branch: string }> | undefined) ?? [];
    expect(runs.find((r) => r.run_id === planRunId)).toMatchObject({ gate: "plan-review", status: "completed", decision: "APPROVED", branch: "oracle-visibility" });
    expect(runs.find((r) => r.run_id === decRunId)).toMatchObject({ gate: "decision", status: "completed", decision: "DECIDE opt-a", branch: "oracle-visibility" });
    expect(runs.find((r) => r.run_id === escRunId)).toMatchObject({ gate: "decision", status: "escalated", decision: "ESCALATE_HUMAN", branch: "oracle-visibility" });
    expect(runs.filter((r) => r.status === "running")).toEqual([]);
    expect(runs.some((r) => r.gate === "decision" && r.status === "failed")).toBe(true);

    const cfgShow = await runCli(["config", "show", "--no-models", "--json"], { cwd: repo, ledgerPath });
    const visibleRuns = (cfgShow.output.data?.["runs"] as Array<{ run_id: string; gate: string; decision: string | null }> | undefined) ?? [];
    expect(visibleRuns.some((r) => r.run_id === decRunId && r.decision === "DECIDE opt-a")).toBe(true);
    expect(visibleRuns.some((r) => r.run_id === escRunId && r.decision === "ESCALATE_HUMAN")).toBe(true);
    expect(visibleRuns.some((r) => r.run_id === planRunId && r.decision === "APPROVED")).toBe(true);
    expect((cfgShow.output.data?.["ketchup"] as { pendingEscalations?: number } | undefined)?.pendingEscalations).toBeGreaterThanOrEqual(1);

    // F1: dispute must reject non-release-qa targets (plan-review and decision).
    const disputePlan = await runCli(["dispute", planRunId, "--finding", "F1", "--reason", "try waive", "--json"], { cwd: repo, ledgerPath });
    expect(disputePlan.exitCode).toBe(1);
    expect(disputePlan.output.error?.code).toBe("INVALID_DISPUTE_TARGET");
    const disputeDec = await runCli(["dispute", decRunId, "--finding", "F1", "--reason", "try waive", "--json"], { cwd: repo, ledgerPath });
    expect(disputeDec.exitCode).toBe(1);
    expect(disputeDec.output.error?.code).toBe("INVALID_DISPUTE_TARGET");

    // F4: reopening a pre-upgrade ledger whose runs.decision was materialized NULL heals on open (INV-10).
    const { SqliteLedger } = await import("../../src/adapters/sqlite/ledger.js");
    const ledger = new SqliteLedger(ledgerPath);
    try {
      ledger.appendEvent({
        run_id: "arb-legacy-1",
        at: "2026-12-06T00:00:00Z",
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "legacy arbitration",
        evidence_ref: "qa-1",
        result: "dispatched",
        rollback_plan: "",
        payload: { repo: "local/repo", branch: "oracle-visibility", base_sha: head, head_sha: head, gate: "arbitration", round: 3, author_session_id: "a1" },
      });
      ledger.appendEvent({
        run_id: "arb-legacy-1",
        at: "2026-12-06T00:00:05Z",
        phase: "completed",
        kind: "settled",
        decision: "WAIVE_AND_MERGE",
        reason: "legacy without payload.decision",
        evidence_ref: "qa-1",
        result: "SETTLED_WAIVE_AND_MERGE",
        rollback_plan: "",
        payload: { gate: "arbitration" },
      });
      // Simulate v0.2.0 materialized NULL in runs before closing and reopening.
      ledger.db.prepare("UPDATE runs SET decision = NULL WHERE run_id = ?").run("arb-legacy-1");
    } finally {
      ledger.close();
    }
    // F2 (plan-review): approving a plan on the same branch must never supersede an unresolved release-qa escalation.
    const { evaluateEscalations } = await import("../../src/kernel/escalations.js");
    const { projectRunsFromEvents } = await import("../../src/kernel/events.js");
    const planScope = { repo: "acme/widget", branch: "feature", base_sha: head, head_sha: head };
    const escEvents = [
      { seq: 1, run_id: "qa-l2-stop", at: "2026-12-07T00:00:00Z", phase: "preflight" as const, kind: "run_created" as const, decision: "", reason: "L2", evidence_ref: "", result: "L2_REQUIRES_HUMAN", rollback_plan: "", payload: { ...planScope, gate: "release-qa", round: 0 } },
      { seq: 2, run_id: "qa-l2-stop", at: "2026-12-07T00:00:01Z", phase: "escalated" as const, kind: "settled" as const, decision: "ESCALATE_HUMAN", reason: "L2 stop", evidence_ref: "", result: "L2_REQUIRES_HUMAN", rollback_plan: "", payload: { ...planScope, gate: "release-qa", decision: "ESCALATE_HUMAN" } },
      { seq: 3, run_id: "plan-after", at: "2026-12-07T00:01:00Z", phase: "running" as const, kind: "run_created" as const, decision: "", reason: "plan", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: { ...planScope, gate: "plan-review", round: 1 } },
      { seq: 4, run_id: "plan-after", at: "2026-12-07T00:01:05Z", phase: "completed" as const, kind: "settled" as const, decision: "APPROVED", reason: "ok", evidence_ref: "", result: "plan_approved", rollback_plan: "", payload: { ...planScope, gate: "plan-review", decision: "APPROVED" } },
    ];
    expect(evaluateEscalations([...projectRunsFromEvents(escEvents).values()], escEvents).active.map((a) => a.runId)).toEqual(["qa-l2-stop"]);

    // F1 (worker retry), F3 (active round must not be bypassed by --extended), & F4 (later ESCALATE_HUMAN overrides earlier EXTEND):
    const mem = new SqliteLedger(":memory:");
    try {
      const scope = { repo: "repo", branch: "retry-b", base_sha: "base", head_sha: "head", gate: "release-qa" };
      const nowMs = Date.parse("2026-12-07T00:01:00Z");
      const r1 = mem.reserveReleaseQaRound({
        repo: scope.repo, branch: scope.branch, baseSha: scope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: false, nowMs,
        event: { run_id: "qa-fail", at: "2026-12-07T00:00:00Z", phase: "running", kind: "run_created", decision: "", reason: "QA", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: scope },
      });
      expect(r1.ok).toBe(true);
      // F3: overlapping --extended while round 1 is still active (running / retrying_fallback / settling) must be blocked.
      const overlapRunning = mem.reserveReleaseQaRound({
        repo: scope.repo, branch: scope.branch, baseSha: scope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true, nowMs,
        event: { run_id: "qa-overlap-1", at: "2026-12-07T00:00:01Z", phase: "running", kind: "run_created", decision: "", reason: "QA", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: scope },
      });
      expect(overlapRunning).toEqual({ ok: false, code: "ROUND_IN_PROGRESS", prevRounds: 1 });
      mem.appendEvent({ run_id: "qa-fail", at: "2026-12-07T00:00:02Z", phase: "retrying_fallback", kind: "state_changed", decision: "", reason: "fallback", evidence_ref: "", result: "retrying", rollback_plan: "", payload: { gate: "release-qa" } });
      const overlapFallback = mem.reserveReleaseQaRound({
        repo: scope.repo, branch: scope.branch, baseSha: scope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true, nowMs,
        event: { run_id: "qa-overlap-2", at: "2026-12-07T00:00:03Z", phase: "running", kind: "run_created", decision: "", reason: "QA", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: scope },
      });
      expect(overlapFallback).toEqual({ ok: false, code: "ROUND_IN_PROGRESS", prevRounds: 1 });
      expect(mem.acquireSettleLease("qa-fail", "tok-1", "2026-12-07T00:00:03.5Z")).toBe(true);
      const overlapSettling = mem.reserveReleaseQaRound({
        repo: scope.repo, branch: scope.branch, baseSha: scope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true, nowMs,
        event: { run_id: "qa-overlap-3", at: "2026-12-07T00:00:04Z", phase: "running", kind: "run_created", decision: "", reason: "QA", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: scope },
      });
      expect(overlapSettling).toEqual({ ok: false, code: "ROUND_IN_PROGRESS", prevRounds: 1 });
      // Once the worker explicitly records failure without a verdict, --extended retry is allowed so branch is not stranded.
      mem.appendEvent({ run_id: "qa-fail", at: "2026-12-07T00:00:04.5Z", phase: "failed", kind: "failed", decision: "", reason: "worker failed", evidence_ref: "", result: "WORKER_FAILED", rollback_plan: "", payload: { gate: "release-qa" } });
      const retry = mem.reserveReleaseQaRound({
        repo: scope.repo, branch: scope.branch, baseSha: scope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true, nowMs,
        event: { run_id: "qa-retry", at: "2026-12-07T00:00:05Z", phase: "running", kind: "run_created", decision: "", reason: "QA", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: scope },
      });
      expect(retry.ok).toBe(true);
      // A concurrent second retry while qa-retry is running must also be blocked.
      const concurrentRetry = mem.reserveReleaseQaRound({
        repo: scope.repo, branch: scope.branch, baseSha: scope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true, nowMs,
        event: { run_id: "qa-retry-2", at: "2026-12-07T00:00:06Z", phase: "running", kind: "run_created", decision: "", reason: "QA", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: scope },
      });
      expect(concurrentRetry).toEqual({ ok: false, code: "ROUND_IN_PROGRESS", prevRounds: 2 });
      // Settle round 2 as REJECTED, then settle EXTEND followed by ESCALATE_HUMAN -> EXTEND is superseded.
      mem.appendEvent({ run_id: "qa-retry", at: "2026-12-07T00:00:10Z", phase: "completed", kind: "settled", decision: "REJECTED", reason: "bad", evidence_ref: "", result: "SETTLED_REJECTED", rollback_plan: "", payload: { gate: "release-qa", decision: "REJECTED" } });
      mem.appendEvent({ run_id: "arb-1", at: "2026-12-07T00:00:11Z", phase: "running", kind: "run_created", decision: "", reason: "a1", evidence_ref: "qa-retry", result: "dispatched", rollback_plan: "", payload: { ...scope, gate: "arbitration", round: 2 } });
      mem.appendEvent({ run_id: "arb-1", at: "2026-12-07T00:00:12Z", phase: "completed", kind: "settled", decision: "EXTEND", reason: "ext", evidence_ref: "qa-retry", result: "SETTLED_EXTEND", rollback_plan: "", payload: { gate: "arbitration", decision: "EXTEND" } });
      mem.appendEvent({ run_id: "arb-2", at: "2026-12-07T00:00:13Z", phase: "running", kind: "run_created", decision: "", reason: "a2", evidence_ref: "qa-retry", result: "dispatched", rollback_plan: "", payload: { ...scope, gate: "arbitration", round: 2 } });
      mem.appendEvent({ run_id: "arb-2", at: "2026-12-07T00:00:14Z", phase: "escalated", kind: "settled", decision: "ESCALATE_HUMAN", reason: "esc", evidence_ref: "qa-retry", result: "SETTLED_ESCALATED", rollback_plan: "", payload: { gate: "arbitration", decision: "ESCALATE_HUMAN" } });
      const blocked = mem.reserveReleaseQaRound({
        repo: scope.repo, branch: scope.branch, baseSha: scope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true, nowMs,
        event: { run_id: "qa-r3", at: "2026-12-07T00:00:15Z", phase: "running", kind: "run_created", decision: "", reason: "QA", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: scope },
      });
      expect(blocked).toEqual({ ok: false, code: "EXTENSION_REQUIRES_ARBITRATION", prevRounds: 2 });

      // A terminal ESCALATE_HUMAN round without arbitration EXTEND must also be blocked (never treated as failed-worker retry).
      const escScope = { repo: "repo", branch: "esc-b", base_sha: "base", head_sha: "head", gate: "release-qa" };
      expect(
        mem.reserveReleaseQaRound({
          repo: escScope.repo, branch: escScope.branch, baseSha: escScope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: false, nowMs,
          event: { run_id: "qa-esc-1", at: "2026-12-07T00:00:20Z", phase: "running", kind: "run_created", decision: "", reason: "QA", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: escScope },
        }).ok,
      ).toBe(true);
      mem.appendEvent({ run_id: "qa-esc-1", at: "2026-12-07T00:00:21Z", phase: "escalated", kind: "settled", decision: "ESCALATE_HUMAN", reason: "needs human", evidence_ref: "", result: "SETTLED_ESCALATED", rollback_plan: "", payload: { gate: "release-qa", decision: "ESCALATE_HUMAN" } });
      expect(
        mem.reserveReleaseQaRound({
          repo: escScope.repo, branch: escScope.branch, baseSha: escScope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true, nowMs,
          event: { run_id: "qa-esc-2", at: "2026-12-07T00:00:22Z", phase: "running", kind: "run_created", decision: "", reason: "QA", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: escScope },
        }),
      ).toEqual({ ok: false, code: "EXTENSION_REQUIRES_ARBITRATION", prevRounds: 1 });

      // Abandoned stale reservation (e.g. pre-upgrade v0.3.0 WORKER_FAILED or abrupt crash) recovers via --extended and reconciles to failed.
      const staleScope = { repo: "repo", branch: "stale-b", base_sha: "base", head_sha: "head", gate: "release-qa" };
      mem.appendEvent({
        run_id: "qa-stale-1", at: "2026-01-01T00:00:00Z", phase: "running", kind: "run_created", decision: "", reason: "abandoned",
        evidence_ref: "", result: "dispatched", rollback_plan: "", payload: { ...staleScope, round: 1 },
      });
      const recoveredStale = mem.reserveReleaseQaRound({
        repo: staleScope.repo, branch: staleScope.branch, baseSha: staleScope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true,
        event: { run_id: "qa-stale-2", at: "2026-01-01T00:00:00Z", phase: "running", kind: "run_created", decision: "", reason: "retry", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: staleScope },
      });
      expect(recoveredStale.ok).toBe(true);
      expect(mem.getRun("qa-stale-1")?.status).toBe("failed");

      // Abandoned local owner PID (exited child process) recovers immediately without waiting for stale timeout.
      const { hostname } = await import("node:os");
      const exitedChild = spawnSync(process.execPath, ["-e", ""]);
      const deadPid = exitedChild.pid!;
      const deadScope = { repo: "repo", branch: "dead-pid-b", base_sha: "base", head_sha: "head", gate: "release-qa" };
      const freshNowIso = new Date().toISOString();
      mem.appendEvent({
        run_id: "qa-dead-1", at: freshNowIso, phase: "running", kind: "run_created", decision: "", reason: "crashed",
        evidence_ref: "", result: "dispatched", rollback_plan: "", payload: { ...deadScope, round: 1, owner_pid: deadPid, owner_host: hostname() },
      });
      const recoveredDead = mem.reserveReleaseQaRound({
        repo: deadScope.repo, branch: deadScope.branch, baseSha: deadScope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true,
        event: { run_id: "qa-dead-2", at: freshNowIso, phase: "running", kind: "run_created", decision: "", reason: "retry", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: deadScope },
      });
      expect(recoveredDead.ok).toBe(true);
      expect(mem.getRun("qa-dead-1")?.status).toBe("failed");

      // Unattested APPROVED run (tag-write failure after settlement): legacy --extended recovery works, while attested APPROVED still requires arbitration.
      const unattestedScope = { repo: "repo", branch: "unattested-b", base_sha: "base", head_sha: "head", gate: "release-qa" };
      mem.appendEvent({
        run_id: "qa-unatt-1", at: freshNowIso, phase: "running", kind: "run_created", decision: "", reason: "QA",
        evidence_ref: "", result: "dispatched", rollback_plan: "", payload: { ...unattestedScope, round: 1 },
      });
      mem.appendEvent({
        run_id: "qa-unatt-1", at: freshNowIso, phase: "completed", kind: "settled", decision: "APPROVED", reason: "ok",
        evidence_ref: "", result: "SETTLED_APPROVED", rollback_plan: "", payload: { ...unattestedScope, decision: "APPROVED" },
      });
      const recoveredUnattested = mem.reserveReleaseQaRound({
        repo: unattestedScope.repo, branch: unattestedScope.branch, baseSha: unattestedScope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true,
        event: { run_id: "qa-unatt-2", at: freshNowIso, phase: "running", kind: "run_created", decision: "", reason: "retry", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: unattestedScope },
      });
      expect(recoveredUnattested.ok).toBe(true);

      const attestedScope = { repo: "repo", branch: "attested-b", base_sha: "base", head_sha: "head", gate: "release-qa" };
      mem.appendEvent({
        run_id: "qa-att-1", at: freshNowIso, phase: "running", kind: "run_created", decision: "", reason: "QA",
        evidence_ref: "", result: "dispatched", rollback_plan: "", payload: { ...attestedScope, round: 1 },
      });
      mem.appendEvent({
        run_id: "qa-att-1", at: freshNowIso, phase: "completed", kind: "settled", decision: "APPROVED", reason: "ok",
        evidence_ref: "", result: "SETTLED_APPROVED", rollback_plan: "", payload: { ...attestedScope, decision: "APPROVED" },
      });
      mem.appendEvent({
        run_id: "qa-att-1", at: freshNowIso, phase: "completed", kind: "attestation_issued", decision: "APPROVED", reason: "tag written",
        evidence_ref: "refs/tags/owlgate/attest/head", result: "attested", rollback_plan: "", payload: { repo: attestedScope.repo, head_sha: "head", patch_id: "p1", verdict: "APPROVED" },
      });
      expect(
        mem.reserveReleaseQaRound({
          repo: attestedScope.repo, branch: attestedScope.branch, baseSha: attestedScope.base_sha, maxRounds: 1, maxExtendedRounds: 3, extended: true,
          event: { run_id: "qa-att-2", at: freshNowIso, phase: "running", kind: "run_created", decision: "", reason: "retry", evidence_ref: "", result: "dispatched", rollback_plan: "", payload: attestedScope },
        }),
      ).toEqual({ ok: false, code: "EXTENSION_REQUIRES_ARBITRATION", prevRounds: 1 });
    } finally {
      mem.close();
    }

    const reopened = new SqliteLedger(ledgerPath);
    try {
      expect(reopened.getRun("arb-legacy-1")?.decision).toBe("WAIVE_AND_MERGE");
      expect(reopened.rebuildRuns()).toEqual(reopened.listRuns());
    } finally {
      reopened.close();
    }
  });

  it("blocks --extended while a release-qa round is active and marks failed submits so --extended retry works end-to-end", async () => {
    await runCli(["init", "--json"], { cwd: repo, ledgerPath });
    const cfgPath = join(repo, ".owlgate", "config.json");
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8")) as { limits: { maxQaRounds: number; maxExtendedRounds: number } };
    cfg.limits.maxQaRounds = 1;
    cfg.limits.maxExtendedRounds = 3;
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));

    runGit(repo, ["checkout", "-q", "-b", "active-round-guard"]);
    const baseSha = runGit(repo, ["rev-parse", "main"]);
    const head = commit("guard.js", "export const ok = 1;\n");

    // Seed a fresh active round 1 directly in the ledger and confirm CLI submit --extended refuses it.
    const { SqliteLedger } = await import("../../src/adapters/sqlite/ledger.js");
    const { computePatchId, parseRepoSlugFromUrl, resolveOriginUrl } = await import("../../src/adapters/git/index.js");
    const { hostname } = await import("node:os");
    const repoSlug = parseRepoSlugFromUrl(resolveOriginUrl(repo), "app");
    const freshAt = new Date().toISOString();
    const seeded = new SqliteLedger(ledgerPath);
    try {
      const r1 = seeded.reserveReleaseQaRound({
        repo: repoSlug,
        branch: "active-round-guard",
        baseSha,
        maxRounds: 1,
        maxExtendedRounds: 3,
        extended: false,
        event: {
          run_id: "qa-active-1",
          at: freshAt,
          phase: "running",
          kind: "run_created",
          decision: "",
          reason: "active review",
          evidence_ref: "",
          result: "dispatched",
          rollback_plan: "",
          payload: { repo: repoSlug, branch: "active-round-guard", base_sha: baseSha, head_sha: head, gate: "release-qa", author_session_id: "a1", owner_pid: process.pid, owner_host: hostname() },
        },
      });
      expect(r1.ok).toBe(true);
    } finally {
      seeded.close();
    }

    const blockedActive = await runCliForTests(
      ["submit", "--extended", "--no-push-tag", "--verdict-file", approvedVerdict(head), "--json"],
      { cwd: repo, ledgerPath, allowVerdictInjection: true },
    );
    expect(blockedActive.exitCode).toBe(1);
    expect(blockedActive.output.error?.code).toBe("ROUND_IN_PROGRESS");
    expect(blockedActive.output.error?.next_command).toBe("owlgate status");

    // Now test end-to-end CLI failure recording on a fresh branch: a settlement failure marks round 1 failed,
    // enabling an --extended retry on round 2.
    runGit(repo, ["checkout", "-q", "-b", "failed-submit-retry", "main"]);
    const retryHead = commit("retry.js", "export const retry = 1;\n");
    const failedSub = await runCliForTests(
      [
        "submit",
        "--no-push-tag",
        "--author-session",
        "same-sess",
        "--reviewer-session",
        "same-sess",
        "--verdict-file",
        approvedVerdict(retryHead),
        "--json",
      ],
      { cwd: repo, ledgerPath, allowVerdictInjection: true },
    );
    expect(failedSub.exitCode).toBe(1);
    expect(failedSub.output.error?.code).toBe("SELF_REVIEW_FORBIDDEN");

    const checkLedger = new SqliteLedger(ledgerPath);
    try {
      const failedRuns = checkLedger
        .listRuns()
        .filter((r) => r.branch === "failed-submit-retry" && r.gate === "release-qa");
      expect(failedRuns).toHaveLength(1);
      expect(failedRuns[0]).toMatchObject({ round: 1, status: "failed", decision: null });
    } finally {
      checkLedger.close();
    }

    const retrySub = await runCliForTests(
      [
        "submit",
        "--extended",
        "--no-push-tag",
        "--author-session",
        "author-1",
        "--reviewer-session",
        "reviewer-2",
        "--verdict-file",
        approvedVerdict(retryHead),
        "--json",
      ],
      { cwd: repo, ledgerPath, allowVerdictInjection: true },
    );
    expect(retrySub.exitCode, JSON.stringify(retrySub.output)).toBe(0);
    expect(retrySub.output.data?.["decision"]).toBe("APPROVED");
    expect(retrySub.output.data?.["attested"]).toBe(true);

    // Tag-write failure recovery: a settled APPROVED release-qa run with repo+patch_id resumes attestation via reuse without consuming another round.
    runGit(repo, ["checkout", "-q", "-b", "resume-attest", "main"]);
    const resumeHead = commit("resume.js", "export const resume = 1;\n");
    const resumePatchId = computePatchId(repo, baseSha, resumeHead);
    const seedUnattested = new SqliteLedger(ledgerPath);
    try {
      seedUnattested.appendEvent({
        run_id: "qa-settled-unattested",
        at: freshAt,
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "QA",
        evidence_ref: "",
        result: "dispatched",
        rollback_plan: "",
        payload: { repo: repoSlug, branch: "resume-attest", base_sha: baseSha, head_sha: resumeHead, gate: "release-qa", round: 1, author_session_id: "a1" },
      });
      seedUnattested.appendEvent({
        run_id: "qa-settled-unattested",
        at: freshAt,
        phase: "completed",
        kind: "settled",
        decision: "APPROVED",
        reason: "approved before tag error",
        evidence_ref: "",
        result: "SETTLED_APPROVED",
        rollback_plan: "",
        payload: { repo: repoSlug, patch_id: resumePatchId, can_issue_attestation: true, gate: "release-qa", decision: "APPROVED" },
      });
    } finally {
      seedUnattested.close();
    }
    const resumed = await runCli(["submit", "--no-push-tag", "--json"], { cwd: repo, ledgerPath });
    expect(resumed.exitCode, JSON.stringify(resumed.output)).toBe(0);
    expect(resumed.output.data?.["intensity"]).toBe("reuse");
    expect(resumed.output.data?.["attested"]).toBe(true);
    expect(resumed.output.data?.["reusedFromRun"]).toBe("qa-settled-unattested");

    // Once attestation recovery completes via reuse, a subsequent new patch on the same branch/base must NOT bypass arbitration.
    const nextHead = commit("resume-next.js", "export const next = 2;\n");
    const blockedAfterRecovery = await runCliForTests(
      ["submit", "--extended", "--no-push-tag", "--verdict-file", approvedVerdict(nextHead), "--json"],
      { cwd: repo, ledgerPath, allowVerdictInjection: true },
    );
    expect(blockedAfterRecovery.exitCode).toBe(1);
    expect(blockedAfterRecovery.output.error?.code).toBe("EXTENSION_REQUIRES_ARBITRATION");
  });
});
