import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../../src/apps/cli/args.js";
import { CLI_COMMAND_SPECS, CLI_COMMANDS, CLI_VERSION, formatCliStdout, getCommandKnownFlags, runCli } from "../../src/apps/cli/index.js";
import { PANEL_STATUS_ARGS } from "../../src/apps/shared/panel-status.js";
import { validateCliOutput } from "../../src/contracts/index.js";

const FILE_TO_CMDS: Readonly<Record<string, readonly string[]>> = {
  "badge-cmd.ts": ["badge"], "check-push-cmd.ts": ["check-push", "init", "doctor"], "config-cmd.ts": ["config"],
  "delegation-cmd.ts": ["presence", "decide-review"], "guidance-cmd.ts": ["guidance"],
  "oracle-cmd.ts": ["oracle", "dispute", "pause", "resume"], "policy-cmd.ts": ["policy", "why"],
  "quotas-cmd.ts": ["quotas"], "remind-cmd.ts": ["remind"], "review-cmd.ts": ["review"],
  "status-report-cmd.ts": ["status", "report"], "upgrade-cmd.ts": ["upgrade"],
};

describe("CLI command-spec, help, near-miss validation, and non-TTY contracts", () => {
  it("keeps CLI_COMMANDS 1:1 with CLI_COMMAND_SPECS and covers every flag read in src/apps/cli/commands/*.ts", () => {
    expect(Object.keys(CLI_COMMAND_SPECS)).toEqual(Object.keys(CLI_COMMANDS));
    for (const [name, entry] of Object.entries(CLI_COMMANDS)) {
      expect(CLI_COMMAND_SPECS[name]).toMatchObject({ name, stability: entry.stability, summary: entry.summary });
    }
    const dir = join(process.cwd(), "src/apps/cli/commands");
    for (const file of readdirSync(dir).filter((f) => f.endsWith("-cmd.ts"))) {
      const src = readFileSync(join(dir, file), "utf8");
      const specFlags = new Set((FILE_TO_CMDS[file] ?? []).flatMap((c) => getCommandKnownFlags(c)));
      for (const m of src.matchAll(/(?:stringFlag|boolFlag)\([^,]+,\s*"([a-z0-9-]+)"\)|flags\.(?:has|get)\("([a-z0-9-]+)"\)/g)) {
        const flag = (m[1] ?? m[2])!;
        expect(specFlags.has(flag), `${file} flag --${flag}`).toBe(true);
      }
      for (const m of src.matchAll(/readOptFlags\([^,]+,\s*\[([^\]]+)\]/g)) {
        for (const q of m[1]!.matchAll(/"([a-z0-9-]+)"/g)) expect(specFlags.has(q[1]!), `${file} opt --${q[1]}`).toBe(true);
      }
    }
  });

  it("parses per-command boolean flags in any order, leading flags, and upgrade --version string", () => {
    expect(parseCliArgs(["decide-review", "--accept", "dec-1234"]).positionals).toEqual(["decide-review", "dec-1234"]);
    expect(parseCliArgs(["decide-review", "--rollback", "--confirm-manual", "dec-9"]).positionals).toEqual(["decide-review", "dec-9"]);
    expect(parseCliArgs(["dispute", "--arbitrate", "rev-1", "F1", "--reason", "ok"]).positionals).toEqual(["dispute", "rev-1", "F1"]);
    expect(parseCliArgs(["--json", "status"]).positionals).toEqual(["status"]);
    expect(parseCliArgs(["--repo-root", "/tmp/x", "status"]).positionals).toEqual(["status"]);
    expect(parseCliArgs(["--version"]).flags.get("version")).toBe(true);
    expect(parseCliArgs(["upgrade", "--version", "4.1.0"]).flags.get("version")).toBe("4.1.0");
  });

  it("accepts plugin-issued and hook-issued CLI argv shapes without unknown-flag warnings", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-spec-plugin-"));
    const ctx = { cwd: tmp, v1DbPath: join(tmp, "db.sqlite"), stateDir: tmp, env: { OWLGATE_GLOBAL_POLICY_PATH: join(tmp, "global.yaml") } };
    try {
      for (const argv of [[...PANEL_STATUS_ARGS, "--json"], ["config", "show", "--scope", "global", "--json"], ["config", "path", "--scope", "global", "--json"], ["badge", "set", "--enabled", "on", "--style", "minimal", "--json"], ["presence", "online", "--repo", "--json"], ["remind", "--client", "claude", "--event", "session_start"]]) {
        const res = await runCli(argv, ctx);
        expect(res.exitCode, argv.join(" ")).toBe(0);
        expect((res.output.warnings ?? []).some((w) => w.includes("unknown flag")), argv.join(" ")).toBe(false);
      }
      expect((await runCli(["decide-review", "--accept", "dec-missing", "--json"], ctx)).output.error?.code).toBe("DECISION_NOT_FOUND");
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });

  it("renders grouped top-level help and flag/example help for commands and subcommands while preserving --json help", async () => {
    const topPlain = await runCli(["--help"]), topJson = await runCli(["--help", "--json"]);
    expect(topPlain.plainText).toContain(`OwlGate CLI v${CLI_VERSION}`);
    expect(topPlain.plainText).toContain("Plan & Policy:");
    expect(topJson.plainText).toBeUndefined();
    expect(topJson.output.data).toEqual({ version: CLI_VERSION, commands: CLI_COMMANDS });
    for (const [argv, needle] of [[["oracle", "plan", "--help"], "--note <rationale>"], [["help", "oracle", "plan"], "Examples:"], [["config", "set", "--help"], "--patch <json>"], [["policy", "test", "--help"], "--explain"], [["presence", "resting", "--help"], "--max-decisions <n>"]] as const) {
      expect((await runCli([...argv])).plainText).toContain(needle);
    }
  });

  it("rejects near-miss commands, subcommands, and flags with Did you mean + next_command without opening SQLite", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-nearmiss-")), dbPath = join(tmp, "untouched.sqlite"), ctx = { cwd: tmp, v1DbPath: dbPath };
    try {
      expect((await runCli(["reviw", "--json"], ctx)).output.error).toMatchObject({ code: "UNKNOWN_COMMAND", next_command: "owlgate review --help", message: expect.stringContaining('Did you mean "owlgate review"?') });
      expect((await runCli(["delegation", "--json"], ctx)).output.error).toMatchObject({ code: "UNKNOWN_COMMAND", next_command: "owlgate presence --help" });
      for (const [argv, code, suggestion, nextCmd] of [
        [["config", "shw", "--json"], "INVALID_SUBCOMMAND", 'Did you mean "show"?', "owlgate config show --help"],
        [["policy", "tst", "--json"], "INVALID_SUBCOMMAND", 'Did you mean "test"?', "owlgate policy test --help"],
        [["oracle", "pln", "--json"], "INVALID_SUBCOMMAND", 'Did you mean "plan"?', "owlgate oracle plan --help"],
        [["presence", "restng", "--json"], "INVALID_PRESENCE", 'Did you mean "resting"?', "owlgate presence resting --help"],
        [["policy", "test", "--evnt", "push", "--json"], "INVALID_ARGUMENT", 'Did you mean "--event"?', "owlgate policy test --help"],
        [["status", "--jsn"], "INVALID_ARGUMENT", 'Did you mean "--json"?', "owlgate status --help"],
        [["report", "--sinse", "2026-01-01", "--json"], "INVALID_ARGUMENT", 'Did you mean "--since"?', "owlgate report --help"],
      ] as const) {
        const res = await runCli([...argv], ctx);
        expect(res.exitCode, argv.join(" ")).toBe(2);
        expect(res.output.error).toMatchObject({ code, next_command: nextCmd, message: expect.stringContaining(suggestion) });
      }
      expect(existsSync(dbPath)).toBe(false);
      expect((await runCli(["version", "--future-plugin-capability", "--json"], ctx)).output.warnings).toContain('Ignored unknown flag "--future-plugin-capability".');
      const remindFailOpen = await runCli(["remind", "--clint", "claude"], { ...ctx, env: { OWLGATE_ACTIVE: "1" } });
      expect(remindFailOpen.exitCode).toBe(0);
      expect(JSON.parse(remindFailOpen.plainText ?? "")).toEqual({});
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });

  it("preserves byte-identical JSON envelopes on non-TTY errors while rendering Next: guidance in interactive TTY", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-tty-contract-"));
    try {
      for (const argv of [["config", "set"], ["decide-review"], ["badge", "style", "neon"]]) {
        const nonTty = await runCli(argv, { cwd: tmp, v1DbPath: join(tmp, "a.db") });
        const explicitJson = await runCli([...argv, "--json"], { cwd: tmp, v1DbPath: join(tmp, "a.db"), interactive: true });
        expect(formatCliStdout(nonTty)).toBe(`${JSON.stringify(explicitJson.output)}\n`);
        expect(validateCliOutput(JSON.parse(formatCliStdout(nonTty))).ok).toBe(true);
        const tty = await runCli(argv, { cwd: tmp, v1DbPath: join(tmp, "a.db"), interactive: true });
        expect(tty.output).toEqual(explicitJson.output);
        expect(formatCliStdout(tty)).toMatch(/^owlgate [a-z-]+ \[[A-Z_]+\]: .+\nNext: Run `owlgate /);
      }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });
});
