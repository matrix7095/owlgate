import { COMMAND_TABLE, GLOBAL_CLI_FLAGS } from "./command-table.ts";

/** What the CLI knows about its commands. */
export const CLI_COMMAND_GROUPS = ["Setup", "Plan & Policy", "Review & Resolve", "Delegation & Ops"] as const;
export type CliCommandGroup = (typeof CLI_COMMAND_GROUPS)[number];
export interface FlagSpec {
  readonly name: string; readonly kind: "boolean" | "string" | "int" | "iso"; readonly placeholder?: string; readonly description: string; readonly intRange?: readonly [number, number];
  /** With a code, the flag must be given once with a value, and this code reports that it was not. */
  readonly missingValueCode?: string;
}
export interface SubcommandSpec { readonly name: string; readonly aliases?: readonly string[]; readonly summary: string; readonly usage: string; readonly maxPositionals?: number; readonly flags?: readonly FlagSpec[]; readonly examples: readonly string[] }
export interface CommandEntry {
  readonly syntax: string; readonly group: CliCommandGroup; readonly stability?: "stable" | "experimental"; readonly summary: string; readonly usage: string; readonly examples: readonly string[];
  readonly subcommands?: readonly SubcommandSpec[]; readonly defaultSubcommand?: string; readonly invalidSubcommandCode?: string; readonly flags?: readonly FlagSpec[];
  /** The command itself counts as one. */
  readonly maxPositionals?: number; readonly mutuallyExclusiveFlags?: readonly (readonly [string, string])[];
  /** An unknown flag is an error with `strictFlags`. With `failOpenFlags` it is only a warning, even when it looks like a known one. */
  readonly strictFlags?: boolean; readonly failOpenFlags?: boolean;
}
export interface CommandSpec extends CommandEntry { readonly name: string; readonly stability: "stable" | "experimental" }

export const CLI_COMMAND_SPECS: Readonly<Record<string, CommandSpec>> = Object.fromEntries(Object.entries(COMMAND_TABLE).map(([name, entry]) => [name, { stability: "stable", ...entry, name }]));
export const CLI_COMMANDS: Readonly<Record<string, Pick<CommandSpec, "stability" | "summary">>> = Object.fromEntries(Object.values(CLI_COMMAND_SPECS).map(({ name, stability, summary }) => [name, { stability, summary }]));

export const findCommand = (name: string | undefined): CommandSpec | undefined => (name !== undefined && Object.hasOwn(CLI_COMMAND_SPECS, name) ? CLI_COMMAND_SPECS[name] : undefined);
export function findSubcommand(command: CommandSpec | undefined, name: string | undefined): SubcommandSpec | undefined {
  const wanted = name?.trim().toLowerCase();
  return wanted ? command?.subcommands?.find((s) => s.name === wanted || s.aliases?.includes(wanted)) : undefined;
}
export const listFlags = (command: CommandSpec | undefined, subcommands: readonly SubcommandSpec[] = command?.subcommands ?? []): readonly FlagSpec[] => [...GLOBAL_CLI_FLAGS, ...(command?.flags ?? []), ...subcommands.flatMap((s) => s.flags ?? [])];

/** Without a subcommand, the flags of all of them. */
export function getCommandKnownFlags(commandName: string, subcommandName?: string): readonly string[] {
  const command = findCommand(commandName), subcommand = findSubcommand(command, subcommandName);
  return [...new Set(listFlags(command, subcommand && [subcommand]).map((f) => f.name))];
}
