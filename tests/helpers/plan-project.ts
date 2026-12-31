import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { CommitStatusInput, ForgePort, PullRequestInfo } from "../../src/ports/forge.js";
import type { OrcaModelInfo, OrcaPort, OrcaWorkerStartRequest } from "../../src/ports/orca.js";
import { createGitRepoTemplate } from "./git-template.js";

export const scopeDoc = (body: string) => `# Rules\n\n## Project Scope\n${body}\n\n## Other\nNotes.\n`;
export const planText = (implementation: string, tests: string, tail = "") => `# Plan\n\n## Implementation\n${implementation}\n\n## Tests\n${tests}\n${tail}`;
export const blocker = (id: string, section: string | null, over: object = {}) =>
  ({ id, severity: "blocker", section, claim: `Problem ${id}`, acceptance_criteria: `Fix ${id}`, prior_id: null, ...over });
export const verdict = (result: string, over: object = {}) => ({ kind: "plan", result, summary: `${result}.`, findings: [], resolved_prior_ids: [], ...over });
export const revise = (findings: object[], resolved: string[] = []) => verdict("REVISE", { findings, resolved_prior_ids: resolved });
type Answer = object | string | ((spec: string) => object | string);
export const askOwner = verdict("ASK_OWNER", {
  ask_owner_reason: "scope_change", recommendation: "drop", if_no_decision: "Nothing changes.",
  owner_options: [{ id: "adopt", label: "Adopt", tradeoffs: "More to run.", reversible: true }, { id: "drop", label: "Drop", tradeoffs: "Less to run.", reversible: true }],
});

/** A temporary repository, ledger and scripted Orca. Oracle and Reviewer return whatever the test last set. A function gets the task and answers it. */
export function planProject(cleanup: (() => void)[], opts: { policy?: string; scope?: string; files?: Record<string, string>; model?: OrcaModelInfo } = {}) {
  const box = mkdtempSync(join(tmpdir(), "og-plan-project-"));
  const tpl = createGitRepoTemplate({ files: {
    "src/a.ts": "a\n", "guard/input.ts": "initial\n", ".owlgate/policy.yaml": `version: 1\n${opts.policy ?? ""}`, "AGENTS.md": scopeDoc(opts.scope ?? "Show results. The host may also schedule jobs."), ...opts.files,
  } });
  cleanup.push(tpl.cleanup, () => rmSync(box, { recursive: true, force: true }));
  const root = tpl.dir, v1DbPath = join(box, "ledger.sqlite"), plan = join(box, "plan.md");
  const git = (...args: string[]) => runGit(root, args);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("switch", "-qc", "feature");
  const specs: string[] = [], statuses: string[] = [], writes: CommitStatusInput[] = [], starts: OrcaWorkerStartRequest[] = [];
  const state = { oracle: verdict("APPROVE") as Answer, review: null as object | null, pr: null as PullRequestInfo | null, pushed: true, worker: "succeeded", during: null as (() => void | Promise<void>) | null };
  const forge: ForgePort = {
    kind: "github", getPullRequest: async number => state.pr?.number === number ? state.pr : null,
    setCommitStatus: async (s) => { statuses.push(s.state); writes.push(s); return { ok: state.pushed }; },
  };
  const orca: Partial<OrcaPort> = {
    listInstalledAgents: async () => opts.model ? [{ id: opts.model.agent, name: opts.model.agent }] : [{ id: "codex", name: "Codex" }, { id: "claude", name: "Claude" }],
    listModels: async (a) => [opts.model ?? (a === "claude" ? { agent: a, model: "claude-opus-5-5", family: "claude" } : { agent: a, model: "gpt-6.2-astra", family: "openai" })],
    listAgents: async () => [{ agent: "claude", state: "working" }],
    showTerminal: async (handle) => ({ handle, status: "running" }), closeTerminal: async (handle) => ({ handle, ok: true }),
    workerStart: async (req) => {
      starts.push(req);
      const spec = readFileSync(req.specPath, "utf8");
      specs.push(spec);
      const oracle = typeof state.oracle === "function" ? state.oracle(spec) : state.oracle;
      const reviewing = spec.includes("Review Task Metadata");
      const answer = reviewing
        ? { verdict: "PASS", head_sha: git("rev-parse", "HEAD"), summary: "OK", findings: [], resolved_prior_ids: [], ...state.review }
        : spec.includes("## Arbitration Task") ? { kind: "arbitrate", result: "RULED", rulings: [{ finding_id: "F1", ruling: "overruled", reason: "Not a defect." }] } : typeof oracle === "object" && spec.includes("Re-Review Mode") && !("same_plan" in oracle) ? { ...oracle, same_plan: true } : oracle;
      writeFileSync(/conclusion_path:\s*`([^`]+)`/.exec(spec)![1]!, typeof answer === "string" ? answer : JSON.stringify(answer));
      const pending = state.during?.();
      if (pending) await pending;
      return { status: "ready", recoverableStartUnknown: false, runId: req.runId ?? "run_a", taskId: "task_a", dispatchId: "dispatch_a", terminal: "term_a", state: "ready", keptOpen: true, notes: [] };
    },
    workerRead: async (req) => state.worker === "succeeded"
      ? { ok: true, dispatchId: req.dispatchId, workerState: "succeeded", dispatchState: "completed", activity: "done", outcome: "succeeded", attention: [] }
      : { ok: true, dispatchId: req.dispatchId, workerState: state.worker, dispatchState: state.worker === "running" ? "pending" : "failed", attention: [] },
  };
  const ctx = { cwd: root, stateDir: box, v1DbPath, env: { OWLGATE_GLOBAL_POLICY_PATH: join(box, "global.yaml") }, forge, orca, pollIntervalMs: 5 };
  const run = async (args: string[], cwd = root) => {
    const before = specs.length, wrote = statuses.length;
    const res = await runCli([...args, "--json"], { ...ctx, cwd } as Parameters<typeof runCli>[1]);
    const data = (res.output.data ?? {}) as Record<string, unknown>;
    return {
      exit: res.exitCode, result: (data["result"] ?? data["verdict"] ?? data["status"] ?? res.output.error?.code) as string | undefined, round: data["round"] as number | undefined,
      caseId: String(data["caseId"] ?? (res.output.error?.details as Record<string, unknown> | undefined)?.["caseId"] ?? ""), trailer: data["commitTrailer"] as string | undefined,
      dispatched: specs.length - before, statuses: statuses.slice(wrote), data, error: res.output.error, warnings: (res.output as { warnings?: string[] }).warnings ?? [],
    };
  };
  const ask = (text: string, answer: Answer, ...flags: string[]) => {
    writeFileSync(plan, text);
    state.oracle = answer;
    return run(["oracle", "plan", plan, ...flags]);
  };
  /** Commits to the default branch and fetches it, without touching the feature branch. A null value deletes the file. */
  const main = (files: Record<string, string | null>) => {
    git("switch", "-q", "--detach", "refs/remotes/origin/main");
    for (const [path, text] of Object.entries(files)) {
      if (text === null) { git("rm", "-q", path); continue; }
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git("add", "-A");
    git("commit", "-qm", "default branch change");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("switch", "-q", "feature");
  };
  const commit = (files: Record<string, string>, trailer?: string) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git("add", "-A");
    git("commit", "-qm", "change", ...(trailer ? ["-m", trailer] : []));
    return git("rev-parse", "HEAD");
  };
  const store = <T>(use: (s: SqliteV1Store) => T): T => { const s = new SqliteV1Store(v1DbPath); try { return use(s); } finally { s.close(); } };
  return { root, box, plan, ctx, git, specs, starts, statuses, writes, state, run, ask, main, commit, store, scope: (body: string) => main({ "AGENTS.md": scopeDoc(body) }) };
}
