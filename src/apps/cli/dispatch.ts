import type { CliOutput } from "../../contracts/index.js";
import { defaultV1DbPath } from "../../adapters/sqlite/store.js";
import { PROTOCOL_RANGE, PROTOCOL_VERSION } from "../../kernel/index.js";
import { errorOutput, okOutput, parseCliArgs, requestsHelp } from "./args.js";
import { handleBadge } from "./commands/badge-cmd.js";
import { handleCheckPush, handleV1Doctor, handleV1Init } from "./commands/check-push-cmd.js";
import { handleConfig } from "./commands/config-cmd.js";
import { handleDecideReview, handleV1Presence } from "./commands/delegation-cmd.js";
import { handleGuidance } from "./commands/guidance-cmd.js";
import { handleOracle, handleV1Dispute, handleV1PauseResume } from "./commands/oracle-cmd.js";
import { handlePolicy, handleWhy } from "./commands/policy-cmd.js";
import { handleQuotas } from "./commands/quotas-cmd.js";
import { handleRemind } from "./commands/remind-cmd.js";
import { failReview } from "./commands/review-output.js";
import { handleReview } from "./commands/review-cmd.js";
import { handleV1Report, handleV1StatusAsync } from "./commands/status-report-cmd.js";
import { handleV1Upgrade } from "./commands/upgrade-cmd.js";
import type { CliRuntimeContext } from "./context.js";

export const CLI_VERSION = "4.0.7";

export const CLI_COMMANDS: Readonly<Record<string, { readonly stability: "stable" | "experimental"; readonly summary: string }>> = {
  init: { stability: "stable", summary: "Generate .owlgate/policy.yaml, install pre-push hook, and configure required check" },
  doctor: { stability: "stable", summary: "Check Orca version, available models, candidate chains, forge permissions, and hooks" },
  review: { stability: "stable", summary: "Run Reviewer on current HEAD via Orca orchestration (or --skip --reason <text>)" },
  oracle: { stability: "stable", summary: "Run Oracle plan review (`plan`), L1 decision (`decide`), or arbitration (`arbitrate`)" },
  dispute: { stability: "stable", summary: "Dispute a Reviewer finding and escalate to Oracle arbitration" },
  policy: { stability: "stable", summary: "Dry-run policy against the current diff (`policy test [--explain]`)" },
  why: { stability: "stable", summary: "Explain which policy rule matched and why a model was chosen" },
  status: { stability: "stable", summary: "List branch review statuses and recent Oracle cases" },
  report: { stability: "stable", summary: "Generate morning/period or 30-day project quality summary (`--since <iso>` | `--days <n>`, `--project`, `--repo-root <dir>`, `--usage`)" },
  presence: { stability: "stable", summary: "Inspect delegation status, grant/revoke TTL leases, or test custom script (`status` | `resting` | `online` | `test-script`)" },
  "decide-review": { stability: "stable", summary: "Accept or rollback an Oracle delegated L1 decision (`--accept` | `--rollback`)" },
  pause: { stability: "stable", summary: "Pause new Reviewer/Oracle dispatches" },
  resume: { stability: "stable", summary: "Resume paused dispatches" },
  "check-push": { stability: "stable", summary: "pre-push hook entrypoint (reads pushed refs from stdin)" },
  config: { stability: "stable", summary: "Inspect or update layered policy (`show` | `set` | `unset` | `promote` | `path`)" },
  guidance: { stability: "stable", summary: "Manage user-level agent reminder hooks (`install` | `uninstall` | `on` | `off` | `status`)" },
  badge: { stability: "stable", summary: "Configure Orca worktree live status icon (`status` | `on` | `off` | `style <emoji|minimal|text>` | `set`)" },
  quotas: { stability: "stable", summary: "Show live per-agent subscription quotas from Orca (`orca account list --json`)" },
  remind: { stability: "experimental", summary: "Non-blocking agent hook entrypoint for just-in-time Oracle/Reviewer reminders" },
  upgrade: { stability: "stable", summary: "Check latest OwlGate CLI version and print manual upgrade instructions (`--check`, `--version`)" },
  version: { stability: "stable", summary: "Print CLI version and protocolRange" },
};

export interface CliExecutionResult { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string; }

export async function dispatchCli(argv: readonly string[], ctx: CliRuntimeContext): Promise<CliExecutionResult> {
  if (requestsHelp(argv)) {
    const target = argv.find((t) => !t.startsWith("-") && Object.hasOwn(CLI_COMMANDS, t));
    const commands = target ? { [target]: CLI_COMMANDS[target] } : CLI_COMMANDS;
    const res = okOutput("help", { version: CLI_VERSION, commands });
    return target && !argv.includes("--json")
      ? { ...res, plainText: `owlgate ${target} — ${CLI_COMMANDS[target]!.summary}\n` }
      : res;
  }
  const envDbPath = !ctx.v1DbPath && (ctx.env?.["OWLGATE_V1_DB_PATH"]?.trim() || ctx.env?.["OWLGATE_STATE_DIR"]?.trim()) ? defaultV1DbPath(ctx.env) : undefined;
  const rCtx: CliRuntimeContext = { ...ctx, ...(ctx.cliVersion ? {} : { cliVersion: CLI_VERSION }), ...(envDbPath ? { v1DbPath: envDbPath } : {}) };
  const parsed = parseCliArgs(argv), cmd = parsed.positionals[0] ?? (parsed.flags.get("version") === true ? "version" : "help");
  if (cmd === "pause" || cmd === "resume" || cmd === "report") {
    const usage = `owlgate ${cmd}${cmd === "report" ? " [--since <iso> | --days <n>] [--project] [--repo-root <dir>] [--usage]" : ""} [--json]`;
    const validReportFlag = (key: string): boolean =>
      key === "since" || key === "days" || key === "repo-root" || ((key === "usage" || key === "project") && parsed.flags.get(key) === true);
    const unknown = [...parsed.flags.keys()].find((key) => cmd !== "report" || !validReportFlag(key));
    const extra = unknown === undefined ? parsed.positionals[1] : `--${unknown}`;
    if (extra !== undefined) return errorOutput(cmd, "INVALID_ARGUMENT", `Unexpected argument "${extra}". Usage: ${usage}`, 2);
    if (parsed.flags.has("since") && parsed.flags.has("days")) {
      return errorOutput(cmd, "INVALID_ARGUMENT", `Cannot combine --since and --days. Usage: ${usage}`, 2);
    }
    if (parsed.flags.has("since")) {
      const since = parsed.flags.get("since");
      if (typeof since !== "string" || !since.trim() || argv.filter((t) => t === "--since" || t.startsWith("--since=")).length > 1) {
        return errorOutput(cmd, "INVALID_SINCE", `Expected one --since timestamp. Usage: ${usage}`, 2);
      }
      if (Number.isNaN(Date.parse(since))) {
        return errorOutput(cmd, "INVALID_SINCE", `Invalid --since ISO timestamp: "${since}".`, 2);
      }
    }
    if (parsed.flags.has("days")) {
      const days = parsed.flags.get("days");
      if (typeof days !== "string" || !/^[1-9]\d*$/.test(days.trim()) || Number(days.trim()) > 3650 || argv.filter((t) => t === "--days" || t.startsWith("--days=")).length > 1) {
        return errorOutput(cmd, "INVALID_DAYS", `Expected one integer --days between 1 and 3650. Usage: ${usage}`, 2);
      }
    }
    if (parsed.flags.has("repo-root")) {
      const rr = parsed.flags.get("repo-root");
      if (typeof rr !== "string" || !rr.trim() || argv.filter((t) => t === "--repo-root" || t.startsWith("--repo-root=")).length > 1) {
        return errorOutput(cmd, "INVALID_REPO_ROOT", `Expected one directory path after --repo-root. Usage: ${usage}`, 2);
      }
    }
    if (cmd === "report") {
      for (const boolOpt of ["project", "usage"] as const) {
        if (argv.filter((t) => t === `--${boolOpt}` || t.startsWith(`--${boolOpt}=`)).length > 1) {
          return errorOutput(cmd, "INVALID_ARGUMENT", `Expected at most one --${boolOpt} flag. Usage: ${usage}`, 2);
        }
      }
    }
  }
  try {
    const versionRes = () => okOutput("version", { version: CLI_VERSION, protocolVersion: PROTOCOL_VERSION, protocolRange: PROTOCOL_RANGE, nodeVersion: process.version });
    const helpRes = () => okOutput("help", { version: CLI_VERSION, commands: CLI_COMMANDS });
    const handlers: Readonly<Record<string, () => Promise<CliExecutionResult> | CliExecutionResult>> = {
      version: versionRes, "-v": versionRes, help: helpRes,
      init: () => handleV1Init(parsed, rCtx), doctor: () => handleV1Doctor(parsed, rCtx),
      config: () => handleConfig(parsed, rCtx), guidance: () => handleGuidance(parsed, rCtx),
      badge: () => handleBadge(parsed, rCtx),
      quotas: () => handleQuotas(rCtx),
      remind: () => handleRemind(parsed, rCtx), policy: () => handlePolicy(parsed, rCtx),
      why: () => handleWhy(parsed, rCtx), review: () => handleReview(parsed, rCtx),
      oracle: () => handleOracle(parsed, rCtx), dispute: () => handleV1Dispute(parsed, rCtx),
      status: () => handleV1StatusAsync(parsed, rCtx, rCtx.cliVersion ?? CLI_VERSION), report: () => handleV1Report(parsed, rCtx),
      "check-push": () => handleCheckPush(parsed, rCtx), presence: () => handleV1Presence(parsed, rCtx),
      "decide-review": () => handleDecideReview(parsed, rCtx),
      pause: () => handleV1PauseResume("pause", rCtx), resume: () => handleV1PauseResume("resume", rCtx),
      upgrade: () => handleV1Upgrade(parsed, rCtx, rCtx.cliVersion ?? CLI_VERSION),
    };
    const res = Object.hasOwn(handlers, cmd)
      ? await handlers[cmd]!()
      : { ...errorOutput(cmd || "unknown", "UNKNOWN_COMMAND", `Unknown command "${cmd}".`, 1, "owlgate help --json"), plainText: `Unknown command "${cmd}". Run \`owlgate help\` to see available commands.\n` };
    const keepPlain = cmd === "remind" ? res.plainText !== undefined : !parsed.json && Boolean(res.plainText);
    return { exitCode: res.exitCode, output: res.output, ...(keepPlain ? { plainText: res.plainText } : {}) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (cmd !== "review") return errorOutput(cmd || "unknown", "COMMAND_ERROR", msg, 1);
    const { plainText, ...failure } = failReview("COMMAND_ERROR", msg, 10);
    return parsed.json ? failure : { ...failure, plainText };
  }
}

export const formatCliStdout = (result: CliExecutionResult): string =>
  result.plainText !== undefined ? result.plainText : `${JSON.stringify(result.output)}\n`;
