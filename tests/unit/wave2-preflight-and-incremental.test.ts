import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig, loadRepoConfig, saveRepoConfig } from "../../src/adapters/fs/config.js";
import { getMergeBase, resolvePrimaryWorktreeRoot, runGit } from "../../src/adapters/git/index.js";
import { inspectMainBranchDivergence } from "../../src/adapters/git/merge-exec.js";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import { runPreflightCached } from "../../src/apps/cli/commands/preflight.js";
import { isIncrementalNonProdOnly } from "../../src/apps/cli/commands/submit.js";
import { planMergePreparation } from "../../src/kernel/merge.js";
import { checkWorkflows } from "../../tools/check-workflows.js";
import { runCliForTests } from "../helpers/run-cli-for-tests.js";
import { makeApprovedVerdict } from "../invariants/_helpers.js";

const tempDirs: string[] = [];
function mkTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initGitRepo(prefix = "owlgate-wave2-"): { repo: string; commit: (msg: string) => string } {
  const repo = mkTemp(prefix);
  runGit(repo, ["init", "-b", "main"]);
  runGit(repo, ["config", "user.email", "test@example.com"]);
  runGit(repo, ["config", "user.name", "Test User"]);
  const commit = (msg: string): string => {
    runGit(repo, ["add", "-A"]);
    runGit(repo, ["commit", "-m", msg]);
    return runGit(repo, ["rev-parse", "HEAD"]);
  };
  return { repo, commit };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Wave 2: linked-worktree config inheritance, fresher merge-base, incremental diff_review, and workflow guard", () => {
  it("inherits primary checkout .owlgate/config.json in linked worktrees while honoring local overrides and rejecting submodules", () => {
    const { repo, commit } = initGitRepo("owlgate-wt-primary-");
    writeFileSync(join(repo, "README.md"), "# primary\n");
    commit("chore: init");

    const primaryCfg = createDefaultConfig({
      defaultBranch: "main",
      preflightCommands: ["npm run verify"],
    });
    saveRepoConfig(repo, primaryCfg);

    const wtDir = join(mkTemp("owlgate-wt-parent-"), "linked");
    runGit(repo, ["worktree", "add", "-b", "feat/wt-test", wtDir]);
    try {
      const resolvedPrimary = resolvePrimaryWorktreeRoot(wtDir);
      expect(resolvedPrimary).not.toBeNull();
      expect(realpathSync.native(resolvedPrimary!)).toBe(realpathSync.native(repo));
      const inherited = loadRepoConfig(wtDir);
      expect(inherited?.preflight.commands).toEqual(["npm run verify"]);

      // Local worktree override takes precedence over primary config.
      saveRepoConfig(
        wtDir,
        createDefaultConfig({
          defaultBranch: "main",
          preflightCommands: ["npm run test:unit"],
        }),
      );
      expect(loadRepoConfig(wtDir)?.preflight.commands).toEqual(["npm run test:unit"]);
    } finally {
      runGit(repo, ["worktree", "remove", "--force", wtDir]);
    }

    // Submodule layout (`.git/modules/sub`) must NOT inherit parent repo config.
    const fakeParent = mkTemp("owlgate-submod-parent-");
    const subDir = join(fakeParent, "sub");
    mkdirSync(join(fakeParent, ".git", "modules", "sub"), { recursive: true });
    mkdirSync(subDir, { recursive: true });
    writeFileSync(join(subDir, ".git"), "gitdir: ../.git/modules/sub\n");
    saveRepoConfig(fakeParent, primaryCfg);
    expect(resolvePrimaryWorktreeRoot(subDir)).toBeNull();
    expect(loadRepoConfig(subDir)).toBeNull();
  });

  it("selects the fresher merge-base across local main and origin/main, preferring origin on divergence", () => {
    const originBare = mkTemp("owlgate-mb-origin-");
    runGit(originBare, ["init", "--bare", "-b", "main"]);

    const { repo, commit } = initGitRepo("owlgate-mb-work-");
    runGit(repo, ["remote", "add", "origin", originBare]);
    writeFileSync(join(repo, "a.txt"), "v1\n");
    const c1 = commit("chore: c1");
    runGit(repo, ["push", "-u", "origin", "main"]);

    // Advance origin/main via a second clone while local main stays stale at c1.
    const peer = mkTemp("owlgate-mb-peer-");
    runGit(peer, ["clone", originBare, "."]);
    runGit(peer, ["config", "user.email", "peer@example.com"]);
    runGit(peer, ["config", "user.name", "Peer"]);
    writeFileSync(join(peer, "b.txt"), "v2\n");
    runGit(peer, ["add", "-A"]);
    runGit(peer, ["commit", "-m", "feat: peer c2"]);
    const c2 = runGit(peer, ["rev-parse", "HEAD"]);
    runGit(peer, ["push", "origin", "main"]);

    runGit(repo, ["fetch", "origin", "main"]);
    // Create feature branch off fresher origin/main (c2) while local main remains at c1.
    runGit(repo, ["checkout", "-b", "feat/on-origin", "origin/main"]);
    writeFileSync(join(repo, "feat.txt"), "feat\n");
    commit("feat: branch work");
    expect(getMergeBase(repo, "main", "HEAD")).toBe(c2);

    // Local main ahead of origin/main: feature branch off local main picks local main.
    runGit(repo, ["checkout", "main"]);
    runGit(repo, ["merge", "--ff-only", "origin/main"]);
    writeFileSync(join(repo, "local-main.txt"), "v3\n");
    const c3 = commit("chore: local ahead c3");
    runGit(repo, ["checkout", "-b", "feat/on-local", "main"]);
    writeFileSync(join(repo, "feat2.txt"), "feat2\n");
    commit("feat: local branch work");
    expect(getMergeBase(repo, "main", "HEAD")).toBe(c3);

    // Diverged local main (at c3) vs origin/main (force-advanced from c2 to c4): prefer origin merge-base.
    writeFileSync(join(peer, "diverge.txt"), "div\n");
    runGit(peer, ["add", "-A"]);
    runGit(peer, ["commit", "-m", "feat: diverged origin c4"]);
    const c4 = runGit(peer, ["rev-parse", "HEAD"]);
    runGit(peer, ["push", "origin", "main"]);
    runGit(repo, ["fetch", "origin", "main"]);
    runGit(repo, ["checkout", "-b", "feat/diverged", "origin/main"]);
    runGit(repo, ["merge", "--no-edit", "main"]);
    writeFileSync(join(repo, "feat3.txt"), "feat3\n");
    commit("feat: merged both diverged bases");
    expect(c1).not.toBe(c4);
    expect(getMergeBase(repo, "main", "HEAD")).toBe(c4);
  });

  it("resolves latest approved head strictly per (repo, branch, baseSha) and guards incremental non-prod eligibility", () => {
    const dir = mkTemp("owlgate-inc-ledger-");
    const ledger = new SqliteLedger(join(dir, "ledger.sqlite"));
    try {
      const baseA = "a".repeat(40);
      const baseB = "b".repeat(40);
      const h1 = "1".repeat(40);
      const h2 = "2".repeat(40);

      const addRun = (
        runId: string,
        round: number,
        baseSha: string,
        headSha: string,
        decision: "APPROVED" | "REJECTED",
        canAttest = true,
      ) => {
        ledger.appendEvent({
          run_id: runId,
          at: `2026-12-07T00:0${round}:00Z`,
          phase: "running",
          kind: "run_created",
          decision: "",
          reason: "release-qa",
          evidence_ref: "",
          result: "dispatched",
          rollback_plan: "",
          payload: { repo: "o/r", branch: "feat", base_sha: baseSha, head_sha: headSha, gate: "release-qa", round },
        });
        ledger.appendEvent({
          run_id: runId,
          at: `2026-12-07T00:0${round}:30Z`,
          phase: "completed",
          kind: "settled",
          decision,
          reason: decision,
          evidence_ref: "",
          result: decision === "APPROVED" ? "SETTLED_APPROVED" : "SETTLED_REJECTED",
          rollback_plan: "",
          payload: { repo: "o/r", gate: "release-qa", decision, can_issue_attestation: canAttest },
        });
      };

      // Non-attestable approval must be ignored.
      addRun("qa-no-attest", 1, baseA, h1, "APPROVED", false);
      expect(ledger.findLatestApprovedHeadForBranchBase("o/r", "feat", baseA)).toBeNull();

      // Standalone attestation_issued without a settled run must not create an approved baseline.
      ledger.appendEvent({
        run_id: "qa-reuse-only",
        at: "2026-12-07T00:01:45Z",
        phase: "completed",
        kind: "attestation_issued",
        decision: "APPROVED",
        reason: "reused",
        evidence_ref: "refs/tags/owlgate/attest/" + h1,
        result: "reused",
        rollback_plan: "",
        payload: { repo: "o/r", head_sha: h1, verdict: "APPROVED" },
      });
      expect(ledger.findLatestApprovedHeadForBranchBase("o/r", "feat", baseA)).toBeNull();

      // Valid settled APPROVED on baseA returns h1; different baseB returns null.
      addRun("qa-ok", 2, baseA, h1, "APPROVED", true);
      expect(ledger.findLatestApprovedHeadForBranchBase("o/r", "feat", baseA)).toEqual({
        runId: "qa-ok",
        headSha: h1,
        verdict: "APPROVED",
      });
      expect(ledger.findLatestApprovedHeadForBranchBase("o/r", "feat", baseB)).toBeNull();

      // Subsequent REJECTED invalidates the earlier approved baseline.
      addRun("qa-rej", 3, baseA, h2, "REJECTED", false);
      expect(ledger.findLatestApprovedHeadForBranchBase("o/r", "feat", baseA)).toBeNull();

      // F1: arbitration whose run_created head_sha differs from the disputed QA run (while settled omits head_sha)
      // must NOT turn the rejected QA run into an approved incremental baseline.
      ledger.appendEvent({
        run_id: "arb-other-head",
        at: "2026-12-07T00:03:45Z",
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "arbitration on newer commit",
        evidence_ref: "",
        result: "dispatched",
        rollback_plan: "",
        payload: { repo: "o/r", branch: "feat", base_sha: baseA, head_sha: "9".repeat(40), gate: "arbitration", round: 1 },
      });
      ledger.appendEvent({
        run_id: "arb-other-head",
        at: "2026-12-07T00:03:50Z",
        phase: "completed",
        kind: "settled",
        decision: "WAIVE_AND_MERGE",
        reason: "waived different commit",
        evidence_ref: "",
        result: "SETTLED_WAIVE_AND_MERGE",
        rollback_plan: "",
        payload: { gate: "arbitration", disputed_run_id: "qa-rej", can_issue_attestation: true },
      });
      expect(ledger.findLatestApprovedHeadForBranchBase("o/r", "feat", baseA)).toBeNull();

      // Matching WAIVE_AND_MERGE arbitration (with matching run_created repo/head_sha) restores the waived head as approved baseline.
      ledger.appendEvent({
        run_id: "arb-waive",
        at: "2026-12-07T00:03:55Z",
        phase: "running",
        kind: "run_created",
        decision: "",
        reason: "arbitration on matching commit",
        evidence_ref: "",
        result: "dispatched",
        rollback_plan: "",
        payload: { repo: "o/r", branch: "feat", base_sha: baseA, head_sha: h2, gate: "arbitration", round: 1 },
      });
      ledger.appendEvent({
        run_id: "arb-waive",
        at: "2026-12-07T00:04:00Z",
        phase: "completed",
        kind: "settled",
        decision: "WAIVE_AND_MERGE",
        reason: "waived",
        evidence_ref: "",
        result: "SETTLED_WAIVE_AND_MERGE",
        rollback_plan: "",
        payload: { gate: "arbitration", disputed_run_id: "qa-rej", can_issue_attestation: true },
      });
      expect(ledger.findLatestApprovedHeadForBranchBase("o/r", "feat", baseA)).toEqual({
        runId: "qa-rej",
        headSha: h2,
        verdict: "WAIVE_AND_MERGE",
      });
    } finally {
      ledger.close();
    }

    // isIncrementalNonProdOnly positive and negative guards (Oracle P2 F3).
    expect(isIncrementalNonProdOnly({ changedPaths: ["README.md"], docsOrCommentsOnly: true })).toBe(true);
    expect(isIncrementalNonProdOnly({ changedPaths: ["tests/unit/foo.test.ts"], docsOrCommentsOnly: false })).toBe(true);
    expect(isIncrementalNonProdOnly({ changedPaths: ["tests/unit/foo.test.ts", "docs/guide.md"], docsOrCommentsOnly: false })).toBe(true);
    expect(isIncrementalNonProdOnly({ changedPaths: [], docsOrCommentsOnly: true })).toBe(false);
    expect(isIncrementalNonProdOnly({ changedPaths: ["src/core.ts"], docsOrCommentsOnly: false })).toBe(false);
    expect(isIncrementalNonProdOnly({ changedPaths: [".github/workflows/ci.yml"], docsOrCommentsOnly: false })).toBe(false);
    expect(isIncrementalNonProdOnly({ changedPaths: ["prompts/release-qa.md"], docsOrCommentsOnly: false })).toBe(false);
    expect(isIncrementalNonProdOnly({ changedPaths: ["AGENTS.md"], docsOrCommentsOnly: false })).toBe(false);
  });

  it("routes post-approval test-only increment to diff_review and falls back to full when production code changes", async () => {
    const { repo, commit } = initGitRepo("owlgate-inc-submit-");
    mkdirSync(join(repo, "src"), { recursive: true });
    mkdirSync(join(repo, "tests"), { recursive: true });
    writeFileSync(join(repo, "src", "big.ts"), "export const a = 0;\n");
    commit("chore: base");

    runGit(repo, ["checkout", "-b", "feat/inc-scope"]);
    // Large production commit (> 150 lines) triggers full_review on Round 1.
    const bigLines = Array.from({ length: 180 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
    writeFileSync(join(repo, "src", "big.ts"), bigLines);
    const h1 = commit("feat: large feature");

    const stateDir = mkTemp("owlgate-inc-state-");
    const prevState = process.env["OWLGATE_STATE_DIR"];
    const prevCfg = process.env["OWLGATE_CONFIG_DIR"];
    process.env["OWLGATE_STATE_DIR"] = stateDir;
    process.env["OWLGATE_CONFIG_DIR"] = stateDir;
    try {
      const ledgerPath = join(stateDir, "ledger.sqlite");
      const writeApproved = (name: string, sha: string) => {
        const p = join(stateDir, name);
        const { run_id: _r, nonce: _n, ...v } = makeApprovedVerdict({ head_sha: sha, decision: "APPROVED" });
        writeFileSync(p, JSON.stringify(v));
        return p;
      };

      const r1 = await runCliForTests(
        ["submit", "--verdict-file", writeApproved("v1.json", h1), "--reviewer-session", "rev-inc-1", "--no-push-tag"],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(r1.exitCode, JSON.stringify(r1.output)).toBe(0);
      expect(r1.output.data?.["reviewScope"]).toBe("full");

      // Post-approval pure test addition -> narrowed to incremental diff_review.
      writeFileSync(join(repo, "tests", "big.test.ts"), "export const ok = true;\n");
      const h2 = commit("test: add coverage for big.ts");
      const r2 = await runCliForTests(
        ["submit", "--verdict-file", writeApproved("v2.json", h2), "--reviewer-session", "rev-inc-2", "--no-push-tag"],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(r2.exitCode, JSON.stringify(r2.output)).toBe(0);
      expect(r2.output.data?.["reviewScope"]).toBe("diff_review");

      // Post-approval production code edit -> must stay full review.
      writeFileSync(join(repo, "src", "big.ts"), `${bigLines}export const extra = 999;\n`);
      const h3 = commit("feat: tweak production code");
      const r3 = await runCliForTests(
        ["submit", "--verdict-file", writeApproved("v3.json", h3), "--reviewer-session", "rev-inc-3", "--no-push-tag"],
        { cwd: repo, ledgerPath, allowVerdictInjection: true },
      );
      expect(r3.exitCode, JSON.stringify(r3.output)).toBe(0);
      expect(r3.output.data?.["reviewScope"]).toBe("full");
    } finally {
      if (prevState === undefined) delete process.env["OWLGATE_STATE_DIR"];
      else process.env["OWLGATE_STATE_DIR"] = prevState;
      if (prevCfg === undefined) delete process.env["OWLGATE_CONFIG_DIR"];
      else process.env["OWLGATE_CONFIG_DIR"] = prevCfg;
    }
  });

  it("passes checkWorkflows on the repository's own GitHub workflows and handles npm run flags (F2)", () => {
    const res = checkWorkflows(process.cwd());
    expect(res.ok, res.errors.join("\n")).toBe(true);
    expect(res.checkedFiles).toBeGreaterThanOrEqual(5);

    const dir = mkTemp("owlgate-wf-flags-");
    mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { "check:rules": "echo ok" } }), "utf8");
    writeFileSync(
      join(dir, ".github", "workflows", "flags.yml"),
      [
        "name: Flags",
        "on: pull_request",
        "jobs:",
        "  ok:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - run: npm run --silent check:rules",
        "      - run: npm run -s check:rules",
        "      - run: npm run --if-present check:rules",
      ].join("\n"),
      "utf8",
    );
    const flagRes = checkWorkflows(dir);
    expect(flagRes.ok, flagRes.errors.join("\n")).toBe(true);
  });

  it("retries failed preflight runs instead of poisoning cache and preserves error tail", () => {
    const dir = mkTemp("owlgate-preflight-retry-");
    const ledgerPath = join(dir, "ledger.sqlite");
    const marker = join(dir, "pass.flag");
    writeFileSync(
      join(dir, "check.mjs"),
      [
        'import { existsSync } from "node:fs";',
        `if (!existsSync(${JSON.stringify(marker)})) {`,
        '  process.stderr.write("hint: noise ".repeat(80) + "\\nACTUAL_STDERR_CAUSE\\n");',
        '  process.stdout.write("log line ".repeat(100) + "\\nACTUAL_STDOUT_CAUSE\\n");',
        "  process.exit(1);",
        "}",
        'process.stdout.write("ok\\n");',
      ].join("\n"),
      "utf8",
    );
    const ledger = new SqliteLedger(ledgerPath);
    try {
      const base = "1".repeat(40);
      const head = "2".repeat(40);
      const tree = "3".repeat(40);
      const r1 = runPreflightCached(ledger, dir, base, head, tree, ["node check.mjs"]);
      expect(r1.passed).toBe(false);
      expect(r1.cached).toBe(false);
      expect(r1.summary).toContain("ACTUAL_STDERR_CAUSE");
      expect(r1.summary).toContain("ACTUAL_STDOUT_CAUSE");

      // Transient failure resolved: next call must re-run (not return stale cached failure) and cache the pass.
      writeFileSync(marker, "1", "utf8");
      const r2 = runPreflightCached(ledger, dir, base, head, tree, ["node check.mjs"]);
      expect(r2.passed).toBe(true);
      expect(r2.cached).toBe(false);

      // Once passed, subsequent call for the same immutable tree reuses cache.
      const r3 = runPreflightCached(ledger, dir, base, head, tree, ["node check.mjs"]);
      expect(r3.passed).toBe(true);
      expect(r3.cached).toBe(true);
    } finally {
      ledger.close();
    }
  });

  it("keeps inspectMainBranchDivergence targetRef and mergeBase consistent when fetch fails and local main lags origin/main", () => {
    const bare = mkTemp("owlgate-div-bare-");
    runGit(bare, ["init", "--bare", "-b", "main"]);

    const { repo: upstream, commit: commitUp } = initGitRepo("owlgate-div-up-");
    runGit(upstream, ["remote", "add", "origin", bare]);
    mkdirSync(join(upstream, "src"), { recursive: true });
    writeFileSync(join(upstream, "src", "app.ts"), "export const v = 1;\n", "utf8");
    writeFileSync(join(upstream, "package.json"), JSON.stringify({ name: "demo", version: "1.0.0" }), "utf8");
    const c1 = commitUp("chore: base");
    runGit(upstream, ["push", "-u", "origin", "main"]);

    const work = mkTemp("owlgate-div-work-");
    runGit(work, ["clone", bare, "."]);
    runGit(work, ["config", "user.email", "test@example.com"]);
    runGit(work, ["config", "user.name", "Test User"]);

    // Advance origin/main with both a source edit and a package manifest edit while local main stays at c1.
    writeFileSync(join(upstream, "src", "app.ts"), "export const v = 2;\n", "utf8");
    writeFileSync(join(upstream, "package.json"), JSON.stringify({ name: "demo", version: "1.1.0" }), "utf8");
    const c2 = commitUp("chore: upstream release");
    runGit(upstream, ["push", "origin", "main"]);

    // Fetch once so cached origin/main is at c2, then break origin remote so subsequent fetches fail.
    runGit(work, ["fetch", "origin", "main"]);
    runGit(work, ["remote", "set-url", "origin", join(mkTemp("owlgate-missing-remote-"), "nonexistent.git")]);
    expect(runGit(work, ["rev-parse", "main"])).toBe(c1);
    expect(runGit(work, ["rev-parse", "origin/main"])).toBe(c2);

    // Case 1: PR branched from cached origin/main edits the upstream source file again -> no spurious rebase.
    runGit(work, ["checkout", "-b", "feat/edit-app", "origin/main"]);
    writeFileSync(join(work, "src", "app.ts"), "export const v = 3;\n", "utf8");
    runGit(work, ["add", "-A"]);
    runGit(work, ["commit", "-m", "feat: edit app"]);
    const prSameFile = runGit(work, ["rev-parse", "HEAD"]);

    const div1 = inspectMainBranchDivergence(work, "main", prSameFile);
    expect(div1.targetRef).toBe("origin/main");
    expect(div1.mergeBase).toBe(c2);
    expect(div1.mainTouchedFiles).toEqual([]);
    expect(div1.prTouchedFiles).toEqual(["src/app.ts"]);
    expect(
      planMergePreparation({
        hasValidAttestation: true,
        rebaseCount: 0,
        hasMergeConflict: div1.hasMergeConflict,
        prTouchedFiles: div1.prTouchedFiles,
        mainTouchedFiles: div1.mainTouchedFiles,
        lockfilesBothChanged: div1.lockfilesBothChanged,
        mainChangedCallersOrDeps: div1.mainChangedCallersOrDeps,
      }).action,
    ).toBe("merge_direct");

    // Case 2: PR branched from cached origin/main edits a disjoint file -> no spurious merged-tree preflight.
    runGit(work, ["checkout", "-b", "feat/disjoint", "origin/main"]);
    writeFileSync(join(work, "src", "other.ts"), "export const other = true;\n", "utf8");
    runGit(work, ["add", "-A"]);
    runGit(work, ["commit", "-m", "feat: disjoint edit"]);
    const prDisjoint = runGit(work, ["rev-parse", "HEAD"]);

    const div2 = inspectMainBranchDivergence(work, "main", prDisjoint);
    expect(div2.targetRef).toBe("origin/main");
    expect(div2.mergeBase).toBe(c2);
    expect(div2.mainTouchedFiles).toEqual([]);
    expect(div2.mainChangedCallersOrDeps).toBe(false);
    expect(
      planMergePreparation({
        hasValidAttestation: true,
        rebaseCount: 0,
        hasMergeConflict: div2.hasMergeConflict,
        prTouchedFiles: div2.prTouchedFiles,
        mainTouchedFiles: div2.mainTouchedFiles,
        lockfilesBothChanged: div2.lockfilesBothChanged,
        mainChangedCallersOrDeps: div2.mainChangedCallersOrDeps,
      }).action,
    ).toBe("merge_direct");

    // Case 3: PR still based on stale local main touching src/app.ts must still detect real overlap against cached origin/main.
    runGit(work, ["checkout", "-b", "feat/stale-base", "main"]);
    writeFileSync(join(work, "src", "app.ts"), "export const v = 99;\n", "utf8");
    runGit(work, ["add", "-A"]);
    runGit(work, ["commit", "-m", "feat: stale base edit"]);
    const prStale = runGit(work, ["rev-parse", "HEAD"]);

    const div3 = inspectMainBranchDivergence(work, "main", prStale);
    expect(div3.targetRef).toBe("origin/main");
    expect(div3.mergeBase).toBe(c1);
    expect(div3.mainTouchedFiles).toContain("src/app.ts");
    expect(div3.mainTouchedFiles).toContain("package.json");
    expect(
      planMergePreparation({
        hasValidAttestation: true,
        rebaseCount: 0,
        hasMergeConflict: div3.hasMergeConflict,
        prTouchedFiles: div3.prTouchedFiles,
        mainTouchedFiles: div3.mainTouchedFiles,
        lockfilesBothChanged: div3.lockfilesBothChanged,
        mainChangedCallersOrDeps: div3.mainChangedCallersOrDeps,
      }).action,
    ).toBe("rebase_and_rereview");
  });
});
