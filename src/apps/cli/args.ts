import { CLI_COMMAND_SPECS, findCommand, findSubcommand, listFlags } from "./command-spec.js";

/** Reads the words of a command line. Whether a flag takes the next word as its value depends on the command. */
export interface ParsedArgs { readonly positionals: readonly string[]; readonly flags: ReadonlyMap<string, string | boolean>; readonly json: boolean }
export interface FlagToken { readonly name: string; readonly value: string | true }
type FlagNames = ReadonlySet<string>;

const EVERY_FLAG = Object.values(CLI_COMMAND_SPECS).flatMap((command) => listFlags(command)).filter((f) => f.name !== "version");
const SWITCHES: FlagNames = new Set(EVERY_FLAG.filter((f) => f.kind === "boolean").map((f) => f.name)), OPTIONS: FlagNames = new Set(EVERY_FLAG.filter((f) => f.kind !== "boolean").map((f) => f.name));

export const requestsHelp = (argv: readonly string[]): boolean => argv.includes("--help") || argv.includes("-h");
const isGlobal = (name: string): boolean => name === "json" || name === "help";
const isFlag = (word: string | undefined): boolean => word === undefined || word.startsWith("--");
const readBoolean = (word: string | undefined): "true" | "false" | undefined => { const text = word?.toLowerCase(); return text === "true" || text === "false" ? text : undefined; };

function switchesOf(commandName: string | undefined): FlagNames {
  if (!commandName) return new Set([...SWITCHES, "version"]);
  const command = findCommand(commandName);
  return command ? new Set(listFlags(command).filter((f) => f.kind === "boolean").map((f) => f.name)) : SWITCHES;
}

/** The first word that is neither a flag nor the value of one. */
function detectCommand(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i]!, name = word.slice(2);
    if (word === "-h" || (word.startsWith("--") && word.includes("="))) continue;
    if (!word.startsWith("--")) return word;
    const isSwitch = name === "version" || SWITCHES.has(name), takesNext = isSwitch ? !isGlobal(name) && readBoolean(argv[i + 1]) !== undefined : OPTIONS.has(name) && !isFlag(argv[i + 1]);
    if (takesNext) i += 1;
  }
  return undefined;
}

export function readWords(argv: readonly string[], commandName: string | undefined): { readonly positionals: readonly string[]; readonly flags: readonly FlagToken[] } {
  const switches = switchesOf(commandName), positionals: string[] = [], flags: FlagToken[] = [], isSwitch = (name: string) => switches.has(name) && !isGlobal(name);
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i]!, next = argv[i + 1], equals = word.indexOf("="), name = word.slice(2);
    if (!word.startsWith("--")) positionals.push(word);
    else if (equals !== -1) {
      const key = word.slice(2, equals), value = word.slice(equals + 1);
      flags.push({ name: key, value: (isSwitch(key) ? readBoolean(value) : undefined) ?? value });
    } else {
      const value = name === "json" ? undefined : switches.has(name) ? (isSwitch(name) ? readBoolean(next) : undefined) : isFlag(next) ? undefined : next;
      flags.push({ name, value: value ?? true });
      if (value !== undefined) i += 1;
    }
  }
  return { positionals, flags };
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const { positionals, flags } = readWords(argv, detectCommand(argv));
  return { positionals, flags: new Map(flags.filter((f) => f.name !== "json" || f.value !== true).map((f) => [f.name, f.value])), json: argv.includes("--json") };
}

/** The command and subcommand that a request for help is about. They can stand anywhere in the line. */
export function resolveHelpTargets(argv: readonly string[]): { readonly command?: string; readonly subcommand?: string } {
  const words = argv.filter((word, i) => {
    const before = argv[i - 1] ?? "", name = before.slice(2), isValue = before.startsWith("--") && !before.includes("=") && !SWITCHES.has(name) && OPTIONS.has(name) && !word.startsWith("-");
    return word !== "-h" && !word.startsWith("--") && !isValue;
  }), at = words.findIndex((word, i) => !(i === 0 && word === "help") && findCommand(word)), command = findCommand(words[at]);
  if (!command) return {};
  const subcommand = findSubcommand(command, words[at + 1]);
  return { command: command.name, ...(subcommand ? { subcommand: subcommand.name } : {}) };
}

export const stringFlag = (flags: ParsedArgs["flags"], name: string): string | undefined => { const value = flags.get(name); return typeof value === "string" ? value : undefined; };
export const boolFlag = (flags: ParsedArgs["flags"], name: string): boolean => { const value = flags.get(name); return value === true || value === "true"; };
export function parseTimeoutFlag(raw: string | boolean | undefined): { readonly ok: true; readonly minutes: number | undefined } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, minutes: undefined };
  if (typeof raw !== "string") return { ok: false, message: "Flag --timeout requires a positive number of minutes." };
  const minutes = /^\s*(?:\d+(?:\.\d+)?|\.\d+)\s*$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isFinite(minutes) && minutes > 0 ? { ok: true, minutes } : { ok: false, message: `Invalid --timeout "${raw}" (expected a positive number of minutes).` };
}

/** Check the written calendar day before applying any time-zone offset. Date.parse rolls short months forward. */
export function parseIsoCutoff(raw: string): number {
  const value = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.test(value)) return NaN;
  const day = value.slice(0, 10), midnight = Date.parse(day);
  if (Number.isNaN(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day) return NaN;
  return Date.parse(value);
}
