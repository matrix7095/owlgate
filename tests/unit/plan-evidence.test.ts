import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRepoTemplate } from "../helpers/git-template.js";
import { runGit } from "../../src/adapters/git/index.js";
import { loadPolicy } from "../../src/adapters/fs/policy.js";
import { runCli } from "../../src/apps/cli/index.js";
import { evaluateLocalReviewGate } from "../../src/usecases/push/gate.js";
import type { OrcaPort } from "../../src/ports/orca.js";
import type { ForgePort } from "../../src/ports/forge.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const policy = 'version: 1\noracle:\n  require_plan_for: ["guard/**"]\n';

function project(soft = false) {
  const stateDir = mkdtempSync(join(tmpdir(), "og-plan-state-"));
  const tpl = createGitRepoTemplate({ files: {
    ".owlgate/policy.yaml": policy + (soft ? "  plan_max_rounds: 1\n" : ""),
    "guard/input.ts": "initial\n", "AGENTS.md": "## Project Scope\nLocal only.\n",
  } });
  cleanup.push(tpl.cleanup, () => rmSync(stateDir, { recursive: true, force: true }));
  const cwd = tpl.dir, v1DbPath = join(stateDir, "ledger.sqlite");
  const git = (...args: string[]) => runGit(cwd, args);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("switch", "-qc", "feature");
  const env = { OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "absent") };
  const statuses: string[] = [], requests: string[] = [];
  const forge: ForgePort = {
    kind: "github", setCommitStatus: async s => { statuses.push(s.state); return { ok: true }; },
    getPullRequest: async () => null,
  };
  const orca: Partial<OrcaPort> = {
    listInstalledAgents: async () => [{ id: "codex", name: "Codex" }, { id: "claude", name: "Claude" }],
    listModels: async a => a === "claude" ? [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }]
      : [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
    listAgents: async () => [{ agent: "claude", state: "working" }],
    showTerminal: async handle => ({ handle, status: "running" }), closeTerminal: async handle => ({ handle, ok: true }),
    workerStart: async req => {
      const spec = readFileSync(req.specPath, "utf8");
      requests.push(spec);
      const output = /conclusion_path:\s*`([^`]+)`/.exec(spec)![1]!;
      writeFileSync(output, JSON.stringify(spec.includes("Review Task Metadata")
        ? { verdict: "PASS", head_sha: git("rev-parse", "HEAD"), summary: "OK", findings: [], resolved_prior_ids: [] }
        : { kind: "plan", result: soft ? "REVISE" : "APPROVE", findings: soft ? [{
          id: "P1", severity: "blocker", section: null, claim: "Test rollback", acceptance_criteria: "Show rollback", prior_id: null,
        }] : [] }));
      return { status: "ready", recoverableStartUnknown: false, runId: req.runId ?? "run_a", taskId: "task_a",
        dispatchId: "dispatch_a", terminal: "term_a", state: "ready", keptOpen: true, notes: [] };
    },
    workerRead: async req => ({ ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed",
      activity: "done", outcome: "succeeded", attention: [] }),
  };
  const ctx = { cwd, stateDir, v1DbPath, env, forge, orca, pollIntervalMs: 5 };
  const cli = (...args: string[]) => runCli([...args, "--json"], ctx);
  const update = (path: string, text: string) => writeFileSync(join(cwd, path), text);
  const commit = (trailer?: string) => {
    git("add", "-A");
    git("commit", "-qm", "change", ...(trailer ? ["-m", trailer] : []));
    return git("rev-parse", "HEAD");
  };
  const approve = async () => {
    const path = join(stateDir, "plan.md");
    writeFileSync(path, "# Plan\nCheck input");
    const res = await cli("oracle", "plan", path);
    expect(res.exitCode, JSON.stringify(res.output)).toBe(0);
    expect(res.output.data?.["softLanded"]).toBe(soft);
    const id = String(res.output.data?.["caseId"]);
    const trailer = String(res.output.data?.["commitTrailer"]);
    expect(trailer).toBe("OwlGate-Plan: " + id);
    return { id, trailer, path, snapshot: join(stateDir, "cases", id, "round-1", "plan-snapshot.md") };
  };
  const gate = () => evaluateLocalReviewGate({ repoRoot: cwd, v1DbPath, env: { ...env, OWLGATE_STATE_DIR: stateDir }, event: "push" });
  return { ...ctx, git, cli, approve, update, commit, gate, requests, statuses, base: tpl.headSha! };
}

describe("plan evidence", () => {
  it.each([false, true])("uses the matching snapshot through review, why, resync and push (soft=%s)", async soft => {
    const p = project(soft);
    const plan = await p.approve();
    p.update("guard/doc.md", "protected markdown");
    const head = p.commit(plan.trailer);
    expect(p.gate().decision).toBe("deny");
    const review = await p.cli("review");
    expect(review.output, JSON.stringify(review.output)).toMatchObject({ data: { verdict: "PASS", planEvidence: {
      caseId: plan.id, policySha: p.base, headSha: head, planHead: p.base,
    } } });
    expect(p.requests.at(-1)).toContain(plan.snapshot);
    if (soft) expect(p.requests.at(-1)).toContain("Test rollback");
    expect((await p.cli("why", "HEAD")).output.data?.["planEvidence"]).toEqual(review.output.data?.["planEvidence"]);
    expect(p.gate().decision).toBe("allow");
    expect((await p.cli("review")).output.data?.["alreadyPassed"]).toBe(true);
    expect(p.requests).toHaveLength(2);
    writeFileSync(plan.snapshot, "changed");
    expect(p.gate().decision).toBe("deny");
    expect((await p.cli("review")).output.error?.code).toBe("PLAN_REQUIRED");
  });

  it("still calls out required evidence when the client has both workflow instructions", async () => {
    const p = project();
    p.git("config", "--local", "owlgate.codex.instructions", "both");
    const result = await runCli(["remind", "--client", "codex", "--event", "session_start"], p);
    expect(result.plainText).toContain("OwlGate-Plan");
    expect(result.plainText).not.toContain("owlgate review");
  });

  it("rejects missing, forged or duplicate attribution, even on skip and a narrow explicit base", async () => {
    const p = project();
    const plan = await p.approve();
    p.update("guard/input.ts", "first");
    const first = p.commit();
    expect((await p.cli("review", "--skip", "--reason", "test")).exitCode).toBe(2);
    expect((await p.cli("review", "--base", first)).output.error?.code).toBe("PLAN_BASE_MISMATCH");
    for (const trailer of [undefined, "OwlGate-Plan: plan-ffffffff", plan.trailer+"\n"+plan.trailer]) {
      if (trailer) p.git("commit", "--amend", "-qm", "test", "-m", trailer);
      expect((await p.cli("review")).output.error?.code).toBe("PLAN_REQUIRED");
    }
    expect(p.statuses).not.toContain("success");
    expect(p.requests).toHaveLength(1);
  });

  it("checks older commits, moves out of scope and every push target", async () => {
    const p = project();
    const plan = await p.approve();
    p.update("README.md", "intro");
    const allowed = p.commit();
    p.git("mv", "guard/input.ts", "outside.ts");
    const unlinked = p.commit();
    p.update("guard/input.md", "second");
    const latest = p.commit(plan.trailer);
    expect((await p.cli("review")).output.error?.code).toBe("PLAN_REQUIRED");
    const stdinText = [allowed, unlinked, latest].map((sha,i) => `refs/heads/test${i} ${sha} refs/heads/test${i} ${p.base}`).join("\n");
    const result = await runCli(["check-push", "--stdin", "--json"], { ...p, stdinText });
    expect(result.exitCode).toBe(0);
    expect(result.output.data?.["reminders"]).toMatchObject([
      { code: "PLAN_REVIEW_REQUIRED", headSha: unlinked },
      { code: "PLAN_REVIEW_REQUIRED", headSha: latest },
    ]);
  });

  it("guards the baseline when the branch deletes the rule or changes the project scope", async () => {
    const p = project();
    p.update("AGENTS.md", "## Project Scope\nHost all sessions.");
    p.commit();
    expect((await p.cli("review")).exitCode).toBe(3);
    p.update("AGENTS.md", "## Project Scope\nLocal only.\n");
    p.update(".owlgate/policy.yaml", "version: 1\n");
    p.commit();
    expect((await p.cli("review")).exitCode).toBe(3);
    expect(p.gate().decision).toBe("deny");
    expect(p.statuses).toEqual([]);
  });

  it("retains ordinary doc skips and rejects invalid settings", async () => {
    const p = project();
    p.update("guide.md", "docs");
    p.commit();
    expect((await p.cli("review")).output.data?.["status"]).toBe("skipped");
    expect(p.gate().decision).toBe("allow");
    for (const glob of ["../guard", "/abs", "!guard", ""]) {
      p.update(".owlgate/policy.yaml", policy.replace("guard/**",glob));
      expect(loadPolicy(p.cwd, { env: p.env }).ok).toBe(false);
    }
  });

  it("keeps an earlier approval bound to its implementing branch and actual snapshot", async () => {
    const p = project();
    const plan = await p.approve();
    p.git("switch", "-qc", "unrelated");
    p.update("guard/input.ts", "different work");
    p.commit(plan.trailer);
    expect((await p.cli("review")).output.error?.code).toBe("PLAN_REQUIRED");
    expect((await p.cli("why", "HEAD")).output.data?.["planGate"]).toBe("required");
    expect(p.gate().decision).toBe("deny");
  });

  it("invalidates receipts after a default-branch advance or a new head", async () => {
    const p = project();
    const plan = await p.approve();
    p.update("guard/input.ts", "feature");
    p.commit(plan.trailer);
    expect((await p.cli("review")).output.data?.["verdict"]).toBe("PASS");
    expect(p.gate().decision).toBe("allow");
    p.git("switch", "-q", "main");
    p.update("notes.md", "upstream");
    p.git("update-ref", "refs/remotes/origin/main", p.commit());
    p.git("switch", "-q", "feature");
    expect(p.gate().decision).toBe("deny");
    const fresh = await p.cli("review");
    expect(fresh.output.data?.["alreadyPassed"]).toBeUndefined();
    expect(fresh.output.data?.["verdict"]).toBe("PASS");
    p.update("guide.md", "still includes input change");
    p.commit();
    expect(p.gate().decision).toBe("deny");
  });

  it("does not write the repository-only setting into the user's global policy", async () => {
    const p = project();
    const result = await p.cli("config", "set", "oracle.require_plan_for", '["guard/**"]', "--scope", "global");
    expect(result.exitCode).not.toBe(0);
    expect(existsSync(p.env.OWLGATE_GLOBAL_POLICY_PATH)).toBe(false);
  });

  it.each(["url", "tracking"])("does not trust a local main when origin has no known default (%s)", async source => {
    const p = project();
    p.git("update-ref", "-d", "refs/remotes/origin/main");
    if (source === "url") p.git("remote", "add", "origin", "https://example.invalid/team/test.git");
    else p.git("update-ref", "refs/remotes/origin/feature", "HEAD");
    p.git("switch", "-q", "main");
    p.update(".owlgate/policy.yaml", "version: 1\n");
    p.commit();
    p.git("switch", "-q", "feature");
    p.update("guard/input.ts", "feature");
    const head = p.commit();
    for (const local of ["unprotected", "head"]) {
      if (local === "head") p.git("update-ref", "refs/heads/main", head);
      expect(await p.cli("review")).toMatchObject({ exitCode: 2, output: { error: { code: "PLAN_POLICY_UNAVAILABLE" } } });
      expect((await p.cli("review", "--skip", "--reason", "test")).exitCode).toBe(2);
      expect(p.gate()).toMatchObject({ decision: "deny", reason: "policy_config_error" });
      expect((await p.cli("remind", "--client", "agy", "--event", "session_start")).output.data).toMatchObject({ emitted: true, kind: "primer" });
    }
    expect(p.statuses).toEqual([]);
  });

  it("supports a local-only repository with a committed main policy", async () => {
    const p = project();
    p.git("update-ref", "-d", "refs/remotes/origin/main");
    p.update("guard/input.ts", "local");
    p.commit();
    expect((await p.cli("review")).output.error?.code).toBe("PLAN_REQUIRED");
    expect(p.gate()).toMatchObject({ decision: "deny", reason: "plan_required" });
  });

  it("leaves plain directories and unborn repositories outside the plan gate", () => {
    const p = project();
    const evaluate = () => evaluateLocalReviewGate({ repoRoot: p.stateDir, event: "push", v1DbPath: p.v1DbPath });
    expect(evaluate().decision).toBe("allow");
    runGit(p.stateDir, ["init", "--template=", "-b", "main"]);
    expect(evaluate().decision).toBe("allow");
  });

  it.each([false,true])("checks guarded merge resolutions but ignores upstream work (conflict=%s)", async conflict => {
    const p = project();
    const plan = await p.approve();
    p.update("guard/input.ts", "feature");
    p.commit(plan.trailer);
    p.git("switch","-q","main");
    p.update(conflict ? "guard/input.ts" : "guard/upstream.ts","upstream");
    const base = p.commit();
    p.git("update-ref","refs/remotes/origin/main",base);
    p.git("switch","-q","feature");
    if (conflict) {
      expect(() => p.git("merge","--no-edit","main")).toThrow();
      p.update("guard/input.ts","resolution");
      p.commit();
    } else p.git("merge","--no-edit","main");
    const review = await p.cli("review");
    if (conflict) expect(review.output.error?.code).toBe("PLAN_REQUIRED");
    else expect(review.output.data?.["verdict"],JSON.stringify(review.output)).toBe("PASS");
  });
});
