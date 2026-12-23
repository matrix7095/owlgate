import type { CliOutput } from "../../contracts/index.js";
import { defaultV1DbPath } from "../../adapters/sqlite/store.js";
import { PROTOCOL_RANGE, PROTOCOL_VERSION } from "../../kernel/index.js";
import { appendOutputWarnings, errorOutput, okOutput, parseCliArgs, requestsHelp } from "./args.js";
import {
  CLI_COMMAND_SPECS, renderCliHelpText, resolveHelpTargets, sanitizeCliInline, suggestCommand, validateCliInvocation,
} from "./command-spec.js";
import { handleBadge } from "./commands/badge-cmd.js";
import { handleCheckPush, handleV1Doctor, handleV1Init } from "./commands/check-push-cmd.js";
import { handleConfig } from "./commands/config-cmd.js";
import { handleDecideReview, handleV1Presence } from "./commands/delegation-cmd.js";
import { handleGuidance } from "./commands/guidance-cmd.js";
import { handleOracle, handleV1Dispute, handleV1PauseResume } from "./commands/oracle-cmd.js";
import { handlePolicy, handleWhy } from "./commands/policy-cmd.js";
import { handleQuotas } from "./commands/quotas-cmd.js";
import { handleRemind } from "./commands/remind-cmd.js";
import { failReview, whyCommand } from "./commands/review-output.js";
import { handleReview } from "./commands/review-cmd.js";
import { handleV1Report, handleV1StatusAsync } from "./commands/status-report-cmd.js";
import { handleV1Upgrade } from "./commands/upgrade-cmd.js";
import type { CliRuntimeContext } from "./context.js";

export const CLI_VERSION = "5.2.7";

export const CLI_COMMANDS: Readonly<Record<string, { readonly stability: "stable" | "experimental"; readonly summary: string }>> = {
  init: { stability: "stable", summary: "Install the pre-push reminder and report the Project Scope" },
  doctor: { stability: "stable", summary: "Check Orca version, available models, candidate chains, forge permissions, hooks and the Project Scope (read-only)" },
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
  "check-push": { stability: "stable", summary: "pre-push reminder for unreviewed refs (reads pushed refs from stdin)" },
  config: { stability: "stable", summary: "Inspect or update layered policy (`show` | `set` | `unset` | `promote` | `path`)" },
  guidance: { stability: "stable", summary: "Set up the OwlGate skill and session reminders for agents (`install` | `uninstall` | `on` | `off` | `status`)" },
  badge: { stability: "stable", summary: "Configure Orca worktree live status icon (`status` | `on` | `off` | `style <emoji|minimal|text>` | `set`)" },
  quotas: { stability: "stable", summary: "Show live per-agent subscription quotas from Orca (`orca account list --json`)" },
  remind: { stability: "experimental", summary: "Non-blocking agent hook entrypoint for just-in-time Oracle/Reviewer reminders" },
  upgrade: { stability: "stable", summary: "Check latest OwlGate CLI version and print manual upgrade instructions (`--check`, `--version`)" },
  version: { stability: "stable", summary: "Print CLI version and protocolRange" },
};

export interface CliExecutionResult { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string; }

export function formatInteractiveCliError(output: CliOutput): string | undefined {
  if (output.ok || !output.error) return undefined;
  const cmdLabel = sanitizeCliInline(output.command || "unknown"), baseCmd = output.command.split(" ")[0] ?? "";
  const nextCmd = output.error.next_command
    ? sanitizeCliInline(output.error.next_command)
    : Object.hasOwn(CLI_COMMAND_SPECS, baseCmd) ? `owlgate ${baseCmd} --help` : "owlgate --help";
  const recovery = typeof output.error.details?.["recovery"] === "string" ? ` ${sanitizeCliInline(output.error.details["recovery"])}` : "";
  const inspect = whyCommand(output.error.details?.["caseId"]);
  return `owlgate ${cmdLabel} [${sanitizeCliInline(output.error.code)}]: ${sanitizeCliInline(output.error.message)}${inspect ? "\nInspect: " + inspect : ""}\nNext: Run \`${nextCmd}\`.${recovery}\n`;
}

function buildUnknownCommandResult(cmd: string): CliExecutionResult {
  const near = cmd ? suggestCommand(cmd) : undefined;
  if (!near) {
    return { ...errorOutput(cmd || "unknown", "UNKNOWN_COMMAND", `Unknown command "${cmd}".`, 1, "owlgate help --json"), plainText: `Unknown command "${cmd}". Run \`owlgate help\` to see available commands.\n` };
  }
  const clean = sanitizeCliInline(cmd), nextCmd = near === "help" ? "owlgate help" : `owlgate ${near} --help`;
  return {
    ...errorOutput(cmd || "unknown", "UNKNOWN_COMMAND", `Unknown command "${clean}". Did you mean "owlgate ${near}"?`, 1, nextCmd),
    plainText: `Unknown command "${clean}". Did you mean \`owlgate ${near}\`?\nNext: Run \`${nextCmd}\` or \`owlgate help\`.\n`,
  };
}

export async function dispatchCli(argv: readonly string[], ctx: CliRuntimeContext): Promise<CliExecutionResult> {
  if (requestsHelp(argv)) {
    const { command: target, subcommand: subTarget } = resolveHelpTargets(argv);
    const commands = target ? { [target]: CLI_COMMANDS[target]! } : CLI_COMMANDS;
    const res = okOutput("help", { version: CLI_VERSION, commands });
    return argv.includes("--json") ? res : { ...res, plainText: renderCliHelpText(CLI_VERSION, target, subTarget) };
  }
  const envDbPath = !ctx.v1DbPath && (ctx.env?.["OWLGATE_V1_DB_PATH"]?.trim() || ctx.env?.["OWLGATE_STATE_DIR"]?.trim()) ? defaultV1DbPath(ctx.env) : undefined;
  const rCtx: CliRuntimeContext = { ...ctx, ...(ctx.cliVersion ? {} : { cliVersion: CLI_VERSION }), ...(envDbPath ? { v1DbPath: envDbPath } : {}) };
  const parsed = parseCliArgs(argv), cmd = parsed.positionals[0] ?? (parsed.flags.get("version") === true ? "version" : "help");
  const finalize = (res: CliExecutionResult, extraWarnings: readonly string[] = []): CliExecutionResult => {
    const output = extraWarnings.length ? appendOutputWarnings(res.output, extraWarnings) : res.output;
    const plain = res.plainText ?? (rCtx.interactive && !parsed.json && !output.ok ? formatInteractiveCliError(output) : undefined);
    const keepPlain = cmd === "remind" ? plain !== undefined : !parsed.json && Boolean(plain);
    return { exitCode: res.exitCode, output, ...(keepPlain && plain !== undefined ? { plainText: plain } : {}) };
  };
  if (cmd === "help") {
    const target = parsed.positionals[1], rawSub = parsed.positionals[2];
    if (!target) return finalize({ ...okOutput("help", { version: CLI_VERSION, commands: CLI_COMMANDS }), plainText: renderCliHelpText(CLI_VERSION) });
    if (!Object.hasOwn(CLI_COMMANDS, target)) return finalize(buildUnknownCommandResult(target));
    if (rawSub !== undefined && CLI_COMMAND_SPECS[target]?.subcommands) {
      const subCheck = validateCliInvocation(target, [target, rawSub], [target, rawSub]);
      if (!subCheck.ok) return finalize(errorOutput(subCheck.command, subCheck.code, subCheck.message, subCheck.exitCode, subCheck.nextCommand));
    }
    return finalize({ ...okOutput("help", { version: CLI_VERSION, commands: { [target]: CLI_COMMANDS[target]! } }), plainText: renderCliHelpText(CLI_VERSION, target, rawSub) });
  }
  const invCheck = validateCliInvocation(cmd, argv, parsed.positionals);
  if (!invCheck.ok) return finalize(errorOutput(invCheck.command, invCheck.code, invCheck.message, invCheck.exitCode, invCheck.nextCommand));
  try {
    const versionRes = () => okOutput("version", { version: CLI_VERSION, protocolVersion: PROTOCOL_VERSION, protocolRange: PROTOCOL_RANGE, nodeVersion: process.version });
    const handlers: Readonly<Record<string, () => Promise<CliExecutionResult> | CliExecutionResult>> = {
      version: versionRes, "-v": versionRes,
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
    return finalize(Object.hasOwn(handlers, cmd) ? await handlers[cmd]!() : buildUnknownCommandResult(cmd), invCheck.warnings);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (cmd !== "review") return finalize(errorOutput(cmd || "unknown", "COMMAND_ERROR", msg, 1));
    const { plainText, ...failure } = failReview("COMMAND_ERROR", msg, 10);
    return parsed.json ? failure : { ...failure, plainText };
  }
}

export const formatCliStdout = (result: CliExecutionResult): string =>
  result.plainText !== undefined ? result.plainText : `${JSON.stringify(result.output)}\n`;
