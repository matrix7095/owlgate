import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { boolFlag, parseCliArgs } from "../../src/apps/cli/args.js";
import { CLI_COMMAND_SPECS, CLI_COMMANDS, CLI_VERSION, formatCliStdout, getCommandKnownFlags, runCli } from "../../src/apps/cli/index.js";
import { PANEL_STATUS_ARGS } from "../../src/kernel/panel-status.js";
import { validateCliOutput } from "../../src/contracts/index.js";

const FILE_TO_CMDS: Readonly<Record<string, readonly string[]>> = {
  "badge-cmd.ts": ["badge"], "check-push-cmd.ts": ["check-push", "init", "doctor"], "config-cmd.ts": ["config"],
  "decide-review-cmd.ts": ["decide-review"], "delegation-cmd.ts": ["presence"], "setup-cmd.ts": ["init", "doctor"], "why-cmd.ts": ["why"], "guidance-cmd.ts": ["guidance"],
  "oracle-cmd.ts": ["oracle", "dispute", "pause", "resume"], "policy-cmd.ts": ["policy", "why"],
  "quotas-cmd.ts": ["quotas"], "remind-cmd.ts": ["remind"], "review-cmd.ts": ["review"],
  "status-report-cmd.ts": ["status", "report"], "upgrade-cmd.ts": ["upgrade"],
};

describe("CLI command-spec, help, near-miss validation, and non-TTY contracts", () => {
  it("keeps CLI_COMMANDS 1:1 with CLI_COMMAND_SPECS and covers every flag read in src/apps/cli/commands/*.ts", () => {
    expect(Object.keys(CLI_COMMAND_SPECS)).toEqual(Object.keys(CLI_COMMANDS));
    for (const [name, entry] of Object.entries(CLI_COMMANDS)) expect(CLI_COMMAND_SPECS[name]).toMatchObject({ name, stability: entry.stability, summary: entry.summary });
    const dir = join(process.cwd(), "src/apps/cli/commands");
    for (const file of readdirSync(dir).filter((f) => f.endsWith("-cmd.ts"))) {
      const src = readFileSync(join(dir, file), "utf8"), specFlags = new Set((FILE_TO_CMDS[file] ?? []).flatMap((c) => getCommandKnownFlags(c)));
      for (const m of src.matchAll(/(?:stringFlag|boolFlag)\([^,]+,\s*"([a-z0-9-]+)"\)|flags\.(?:has|get)\("([a-z0-9-]+)"\)/g)) expect(specFlags.has((m[1] ?? m[2])!), `${file} --${m[1] ?? m[2]}`).toBe(true);
      for (const m of src.matchAll(/readOptFlags\([^,]+,\s*\[([^\]]+)\]/g)) for (const q of m[1]!.matchAll(/"([a-z0-9-]+)"/g)) expect(specFlags.has(q[1]!), `${file} --${q[1]}`).toBe(true);
    }
  });

  it("parses per-command boolean flags, space-separated/inline false literals, leading flags, and upgrade --version", () => {
    expect(parseCliArgs(["decide-review", "--accept", "dec-1234"]).positionals).toEqual(["decide-review", "dec-1234"]);
    expect(parseCliArgs(["decide-review", "--rollback", "--confirm-manual", "dec-9"]).positionals).toEqual(["decide-review", "dec-9"]);
    expect(parseCliArgs(["dispute", "--arbitrate", "rev-1", "F1", "--reason", "ok"]).positionals).toEqual(["dispute", "rev-1", "F1"]);
    expect(parseCliArgs(["--json", "status"]).positionals).toEqual(["status"]);
    expect(parseCliArgs(["--repo-root", "/tmp/x", "status"]).positionals).toEqual(["status"]);
    expect(parseCliArgs(["--version"]).flags.get("version")).toBe(true);
    expect(parseCliArgs(["upgrade", "--version", "4.1.0"]).flags.get("version")).toBe("4.1.0");
    for (const [argv, flag, pos] of [
      [["review", "--skip", "false", "--reason", "routine"], "skip", ["review"]],
      [["review", "--skip=false", "--reason", "routine"], "skip", ["review"]],
      [["decide-review", "dec-1", "--accept", "false"], "accept", ["decide-review", "dec-1"]],
      [["decide-review", "dec-1", "--rollback", "false"], "rollback", ["decide-review", "dec-1"]],
      [["decide-review", "dec-1", "--rollback", "--confirm-manual", "false"], "confirm-manual", ["decide-review", "dec-1"]],
      [["dispute", "rev-1", "F1", "--arbitrate", "false", "--reason", "ok"], "arbitrate", ["dispute", "rev-1", "F1"]],
      [["presence", "delegate", "--repo", "false", "--global", "false"], "repo", ["presence", "delegate"]],
      [["presence", "online", "--repo", "false"], "repo", ["presence", "online"]],
      [["presence", "revoke", "--repo", "false"], "repo", ["presence", "revoke"]],
    ] as const) {
      const p = parseCliArgs(argv);
      expect(boolFlag(p.flags, flag), argv.join(" ")).toBe(false);
      expect(p.positionals, argv.join(" ")).toEqual(pos);
    }
  });

  it("prevents space-separated false on review --skip, decide-review, report --project, and upgrade --sync-assets from misfiring, and rejects valued --help/--json on pause/resume/report", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-f1-f2-")), noDb = join(tmp, "never.sqlite"), env = { OWLGATE_GLOBAL_POLICY_PATH: join(tmp, "g.yaml") };
    try {
      for (const cmd of ["pause", "resume", "report"] as const) {
        for (const bad of ["--help=true", "--help=false", "--help=bad", "--json=true", "--json=false", "--json="]) {
          expect(await runCli([cmd, bad], { cwd: tmp, v1DbPath: noDb, env }), `${cmd} ${bad}`).toMatchObject({ exitCode: 2, output: { error: { code: "INVALID_ARGUMENT" } } });
        }
      }
      expect((await runCli(["report", "--project", "false"], { cwd: tmp, v1DbPath: noDb, env })).exitCode).toBe(2);
      expect(existsSync(noDb)).toBe(false);
      const pausedDb = join(tmp, "paused.sqlite");
      await runCli(["pause"], { cwd: tmp, v1DbPath: pausedDb, env });
      expect((await runCli(["resume", "--json=true"], { cwd: tmp, v1DbPath: pausedDb, env })).exitCode).toBe(2);
      expect((await runCli(["pause", "--help=true"], { cwd: tmp, v1DbPath: pausedDb, env })).exitCode).toBe(2);
      const s1 = new SqliteV1Store(pausedDb);
      try { expect(s1.getSetting("paused")).toBe("1"); } finally { s1.close(); }
      expect((await runCli(["upgrade", "--sync-assets", "false", "--json"], { cwd: tmp, v1DbPath: noDb, env })).output.error?.code).toBe("UPGRADE_MANUAL_REQUIRED");
      const repo = join(tmp, "repo");
      for (const g of [["init", "-b", "main", repo], ["-C", repo, "config", "user.email", "t@e.com"], ["-C", repo, "config", "user.name", "T"]]) execFileSync("git", g, { stdio: "ignore" });
      writeFileSync(join(repo, "a.ts"), "export const x = 1;\n");
      execFileSync("git", ["-C", repo, "add", "."], { stdio: "ignore" });
      execFileSync("git", ["-C", repo, "commit", "-m", "init"], { stdio: "ignore" });
      writeFileSync(join(repo, "a.ts"), "export const x = 2;\n");
      execFileSync("git", ["-C", repo, "commit", "-am", "c2"], { stdio: "ignore" });
      const statuses: string[] = [], revDb = join(tmp, "rev.sqlite");
      const revRes = await runCli(["review", "--skip", "false", "--reason", "routine", "--json"], {
        cwd: repo, v1DbPath: revDb, env: { ...env },
        orca: { listInstalledAgents: async () => [], listModels: async () => [], listAgents: async () => [] },
        forge: { kind: "github", setCommitStatus: async (i) => { statuses.push(i.state); return { ok: true }; }, getPullRequest: async () => null },
      });
      expect(revRes.output.data?.["status"]).not.toBe("skipped");
      expect(statuses).not.toContain("success");
      const s2 = new SqliteV1Store(revDb);
      try {
        expect(s2.listCases({ role: "reviewer" }).some((c) => c.status === "skipped")).toBe(false);
        const now = new Date().toISOString();
        s2.upsertCase({ caseId: "dec-1", role: "oracle", kind: "decide", repo: "local/repo", branch: "main", worktreePath: repo, status: "decided", round: 1, baseSha: null, lastReviewedSha: null, planPath: null, planHash: null, createdAt: now, updatedAt: now });
        s2.upsertDelegationDecision({ caseId: "dec-1", leaseId: null, route: "lease", optionId: "A", confidence: "high", rationale: "r", compensationJson: JSON.stringify({ kind: "manual_steps", summary: "undo A" }), reviewStatus: "pending", reviewedAt: null, createdAt: now });
      } finally { s2.close(); }
      expect(await runCli(["decide-review", "dec-1", "--rollback", "false", "--json"], { cwd: repo, v1DbPath: revDb, env })).toMatchObject({ exitCode: 2, output: { error: { code: "INVALID_ARGS" } } });
      expect((await runCli(["decide-review", "dec-1", "--rollback", "--confirm-manual", "false", "--json"], { cwd: repo, v1DbPath: revDb, env })).exitCode).toBe(3);
      const s3 = new SqliteV1Store(revDb);
      try { expect(s3.getDelegationDecision("dec-1")?.reviewStatus).toBe("pending"); } finally { s3.close(); }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });

  it("renders help, validates near-miss flags/subcommands/commands, accepts plugin argv, and preserves non-TTY error JSON", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-spec-")), dbPath = join(tmp, "u.sqlite"), ctx = { cwd: tmp, v1DbPath: dbPath, stateDir: tmp, env: { OWLGATE_GLOBAL_POLICY_PATH: join(tmp, "g.yaml") } };
    try {
      expect((await runCli(["--help"])).plainText).toContain(`OwlGate CLI v${CLI_VERSION}`);
      expect((await runCli(["--help", "--json"])).output.data).toEqual({ version: CLI_VERSION, commands: CLI_COMMANDS });
      for (const lang of ["en_US.UTF-8", "zh_CN.UTF-8"]) {
        const options = { ...ctx, env: { ...ctx.env, LANG: lang, LC_ALL: lang } };
        const planHelp = (await runCli(["oracle", "plan", "--help"], options)).plainText;
        expect(planHelp).toContain("--note <rationale>");
        expect(planHelp).toContain("requested outcome");
        expect((await runCli(["oracle", "decide", "--help"], options)).plainText).toContain("evidence and rollback");
      }
      expect((await runCli(["reviw", "--json"], ctx)).output.error).toMatchObject({ code: "UNKNOWN_COMMAND", next_command: "owlgate review --help" });
      expect((await runCli(["delegation", "--json"], ctx)).output.error).toMatchObject({ code: "UNKNOWN_COMMAND", next_command: "owlgate presence --help" });
      for (const [argv, code, suggestion] of [
        [["config", "shw", "--json"], "INVALID_SUBCOMMAND", 'Did you mean "show"?'],
        [["policy", "test", "--evnt", "push", "--json"], "INVALID_ARGUMENT", 'Did you mean "--event"?'],
        [["status", "--jsn"], "INVALID_ARGUMENT", 'Did you mean "--json"?'],
      ] as const) {
        const r = await runCli([...argv], ctx);
        expect(r.exitCode).toBe(2);
        expect(r.output.error).toMatchObject({ code, message: expect.stringContaining(suggestion) });
      }
      expect(existsSync(dbPath)).toBe(false);
      for (const argv of [[...PANEL_STATUS_ARGS, "--json"], ["config", "show", "--scope", "global", "--json"], ["remind", "--client", "claude", "--event", "session_start"]]) {
        expect((await runCli(argv, ctx)).exitCode).toBe(0);
      }
      const nonTty = await runCli(["config", "set"], ctx), jsonRes = await runCli(["config", "set", "--json"], { ...ctx, interactive: true }), tty = await runCli(["config", "set"], { ...ctx, interactive: true });
      expect(formatCliStdout(nonTty)).toBe(`${JSON.stringify(jsonRes.output)}\n`);
      expect(validateCliOutput(JSON.parse(formatCliStdout(nonTty))).ok).toBe(true);
      expect(formatCliStdout(tty)).toMatch(/^owlgate config \[[A-Z_]+\]: .+\nNext: Run `owlgate /);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });
});
