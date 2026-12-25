import { defaultV1DbPath } from "../../adapters/sqlite/store.js";
import type { CliOutput } from "../../contracts/index.js";
import { PROTOCOL_RANGE, PROTOCOL_VERSION } from "../../kernel/index.js";
import { whyCommand } from "../../usecases/desk.js";
import { parseCliArgs, requestsHelp, resolveHelpTargets, type ParsedArgs } from "./args.js";
import { CLI_COMMANDS, findCommand } from "./command-spec.js";
import { handleBadge } from "./commands/badge-cmd.js";
import { handleCheckPush } from "./commands/check-push-cmd.js";
import { handleConfig } from "./commands/config-cmd.js";
import { handleDecideReview } from "./commands/decide-review-cmd.js";
import { handleV1Presence } from "./commands/delegation-cmd.js";
import { handleGuidance } from "./commands/guidance-cmd.js";
import { handleOracle, handleV1Dispute, handleV1PauseResume } from "./commands/oracle-cmd.js";
import { handlePolicy } from "./commands/policy-cmd.js";
import { handleQuotas } from "./commands/quotas-cmd.js";
import { handleRemind } from "./commands/remind-cmd.js";
import { handleReview } from "./commands/review-cmd.js";
import { failReview } from "./commands/review-output.js";
import { handleV1Doctor, handleV1Init } from "./commands/setup-cmd.js";
import { handleV1Report, handleV1StatusAsync } from "./commands/status-report-cmd.js";
import { handleV1Upgrade } from "./commands/upgrade-cmd.js";
import { handleWhy } from "./commands/why-cmd.js";
import type { CliRuntimeContext } from "./context.js";
import { renderCliHelpText } from "./help.js";
import { errorOutput, okOutput, withWarnings, type CommandResult } from "./output.js";
import { suggestCommand } from "./suggest.js";
import { sanitizeTerminalLine } from "./text-format.js";
import { validateCliInvocation } from "./validate.js";

export { CLI_COMMANDS };
export type CliExecutionResult = CommandResult;
export const CLI_VERSION = "5.2.10";

type Handler = (args: ParsedArgs, ctx: CliRuntimeContext & { readonly cliVersion: string }) => Promise<CommandResult> | CommandResult;
const HANDLERS: Readonly<Record<string, Handler>> = {
  init: handleV1Init, doctor: handleV1Doctor, review: handleReview, oracle: handleOracle, dispute: handleV1Dispute, policy: handlePolicy, why: handleWhy,
  status: (args, ctx) => handleV1StatusAsync(args, ctx, ctx.cliVersion), report: (args, ctx) => handleV1Report(args, ctx), presence: handleV1Presence, "decide-review": handleDecideReview,
  pause: (_, ctx) => handleV1PauseResume("pause", ctx), resume: (_, ctx) => handleV1PauseResume("resume", ctx), "check-push": handleCheckPush, config: handleConfig, guidance: handleGuidance, badge: handleBadge,
  quotas: (_, ctx) => handleQuotas(ctx), remind: handleRemind, upgrade: (args, ctx) => handleV1Upgrade(args, ctx, ctx.cliVersion), version: showVersion, "-v": showVersion,
};

export async function dispatchCli(argv: readonly string[], ctx: CliRuntimeContext): Promise<CommandResult> {
  if (requestsHelp(argv)) {
    const { command, subcommand } = resolveHelpTargets(argv), help = showHelp(command, subcommand);
    return argv.includes("--json") ? { exitCode: help.exitCode, output: help.output } : help;
  }
  const args = parseCliArgs(argv), name = args.positionals[0] ?? (args.flags.get("version") === true ? "version" : "help"), finish = (result: CommandResult, warnings: readonly string[] = []) => layOut(name, result, warnings, args, ctx);
  if (name === "help") return finish(explainHelp(args.positionals));
  const checked = validateCliInvocation(name, argv, args.positionals);
  if (!checked.ok) return finish(errorOutput(checked.command, checked.code, checked.message, 2, checked.nextCommand));
  try {
    return finish(Object.hasOwn(HANDLERS, name) ? await HANDLERS[name]!(args, withDefaults(ctx)) : refuseUnknown(name), checked.warnings);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (name !== "review") return finish(errorOutput(name || "unknown", "COMMAND_ERROR", message));
    const { plainText, ...failure } = failReview("COMMAND_ERROR", message, 10);
    return args.json ? failure : { ...failure, plainText };
  }
}

function withDefaults(ctx: CliRuntimeContext): CliRuntimeContext & { readonly cliVersion: string } {
  const isMoved = !ctx.v1DbPath && Boolean(ctx.env?.["OWLGATE_V1_DB_PATH"]?.trim() || ctx.env?.["OWLGATE_STATE_DIR"]?.trim());
  return { ...ctx, cliVersion: ctx.cliVersion || CLI_VERSION, ...(isMoved ? { v1DbPath: defaultV1DbPath(ctx.env) } : {}) };
}

/** A program gets the data. A person gets the text, and for a failure without one a short text with the next step. */
function layOut(name: string, { exitCode, output, plainText }: CommandResult, warnings: readonly string[], { json }: ParsedArgs, { interactive }: CliRuntimeContext): CommandResult {
  const result = { exitCode, output: withWarnings(output, warnings) }, text = plainText ?? (interactive && !json ? formatInteractiveCliError(result.output) : undefined);
  // An agent's hook reads the reminder itself, in the form that the agent expects, also when that is empty.
  return text !== undefined && (name === "remind" || (!json && text !== "")) ? { ...result, plainText: text } : result;
}

export function formatInteractiveCliError({ ok, error, command }: CliOutput): string | undefined {
  if (ok || !error) return undefined;
  const { code, message, next_command: next, details } = error, name = command.split(" ")[0], recovery = details?.["recovery"], inspect = whyCommand(details?.["caseId"]);
  const nextCommand = next ? sanitizeTerminalLine(next) : findCommand(name) ? `owlgate ${name} --help` : "owlgate --help";
  return `owlgate ${sanitizeTerminalLine(command || "unknown")} [${sanitizeTerminalLine(code)}]: ${sanitizeTerminalLine(message)}${inspect ? `\nInspect: ${inspect}` : ""}\nNext: Run \`${nextCommand}\`.${typeof recovery === "string" ? ` ${sanitizeTerminalLine(recovery)}` : ""}\n`;
}

function showVersion(): CommandResult {
  return okOutput("version", { version: CLI_VERSION, protocolVersion: PROTOCOL_VERSION, protocolRange: PROTOCOL_RANGE, nodeVersion: process.version });
}

const showHelp = (command?: string, subcommand?: string): CommandResult =>
  ({ ...okOutput("help", { version: CLI_VERSION, commands: command ? { [command]: CLI_COMMANDS[command] } : CLI_COMMANDS }), plainText: renderCliHelpText(CLI_VERSION, command, subcommand) });

/** `owlgate help <command> <subcommand>` */
function explainHelp([, name, subcommand]: readonly string[]): CommandResult {
  const command = findCommand(name);
  if (name && !command) return refuseUnknown(name);
  if (command?.subcommands && subcommand !== undefined) {
    const checked = validateCliInvocation(command.name, [command.name, subcommand], [command.name, subcommand]);
    if (!checked.ok) return errorOutput(checked.command, checked.code, checked.message, 2, checked.nextCommand);
  }
  return showHelp(command?.name, subcommand);
}

function refuseUnknown(name: string): CommandResult {
  const near = suggestCommand(name), label = near ? sanitizeTerminalLine(name) : name, next = near === "help" ? "owlgate help" : `owlgate ${near} --help`;
  const refuse = (message: string, nextCommand: string, advice: string) => ({ ...errorOutput(name || "unknown", "UNKNOWN_COMMAND", message, 1, nextCommand), plainText: advice });
  if (!near) return refuse(`Unknown command "${label}".`, "owlgate help --json", `Unknown command "${label}". Run \`owlgate help\` to see available commands.\n`);
  return refuse(`Unknown command "${label}". Did you mean "owlgate ${near}"?`, next, `Unknown command "${label}". Did you mean \`owlgate ${near}\`?\nNext: Run \`${next}\` or \`owlgate help\`.\n`);
}

export const formatCliStdout = ({ plainText, output }: CommandResult): string => plainText ?? `${JSON.stringify(output)}\n`;
