import { CLI_COMMAND_GROUPS, CLI_COMMAND_SPECS, findCommand, findSubcommand, type CommandSpec, type FlagSpec, type SubcommandSpec } from "./command-spec.js";
import { GLOBAL_CLI_FLAGS } from "./command-table.js";

/** The help texts, made from the command table. */
type Lines = readonly string[];
const describeFlag = ({ name, placeholder, description }: FlagSpec): string => `  ${(name === "help" ? "-h, --help" : `--${name}${placeholder ? ` ${placeholder}` : ""}`).padEnd(32)} ${description}`;
const describeStability = ({ stability }: CommandSpec): string => (stability === "experimental" ? " [experimental]" : "");
const section = (title: string, lines: Lines): Lines => (lines.length > 0 ? ["", `${title}:`, ...lines] : []);

export function renderCliHelpText(version: string, commandName?: string, subcommandName?: string): string {
  const command = findCommand(commandName), subcommand = findSubcommand(command, subcommandName);
  return `${(!command ? overview(version) : subcommand ? describeSubcommand(command, subcommand) : describeCommand(command)).join("\n")}\n`;
}

const overview = (version: string): Lines => [
  `OwlGate CLI v${version} — Oracle + Reviewer policy gate for Orca`, ...section("Usage", ["  owlgate <command> [subcommand] [flags]"]),
  ...section("Start here", ["  owlgate status --attention --all   Find worktrees that need action", "  owlgate why <case_id>             Inspect one recorded decision", "  owlgate review                    Review the current commit"]),
  ...CLI_COMMAND_GROUPS.flatMap((group) => section(group, Object.values(CLI_COMMAND_SPECS).filter((c) => c.group === group).map((c) => `  ${c.syntax.padEnd(32)} ${c.summary}${describeStability(c)}`))),
  ...section("Global flags", GLOBAL_CLI_FLAGS.map(describeFlag)), "", "Run `owlgate <command> --help` or `owlgate <command> <subcommand> --help` for flags and examples.",
];

const details = (title: string, usage: string, subcommands: Lines, flags: readonly FlagSpec[], examples: Lines): Lines =>
  [title, ...section("Usage", [`  ${usage}`]), ...section("Subcommands", subcommands), ...section("Flags", [...flags, ...GLOBAL_CLI_FLAGS].map(describeFlag)), ...section("Examples", examples.map((e) => `  ${e}`))];

const describeSubcommand = ({ name: command, flags = [] }: CommandSpec, { name, summary, usage, flags: own = [], examples }: SubcommandSpec): Lines => details(`owlgate ${command} ${name} — ${summary}`, usage, [], [...own, ...flags], examples);

const describeCommand = (command: CommandSpec): Lines =>
  details(`owlgate ${command.name} — ${command.summary}${describeStability(command)}`, command.usage, (command.subcommands ?? []).map(describeAlias), command.flags ?? [], command.examples);
const describeAlias = ({ name, summary, aliases = [] }: SubcommandSpec): string => `  ${name.padEnd(20)} ${summary}${aliases.length > 0 ? ` (alias: ${aliases.join(", ")})` : ""}`;
