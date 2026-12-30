import { parseIsoCutoff, readWords, type FlagToken } from "./args.js";
import { findCommand, findSubcommand, getCommandKnownFlags, listFlags, type CommandSpec, type FlagSpec, type SubcommandSpec } from "./command-spec.js";
import { findNearMiss } from "./suggest.js";
import { sanitizeTerminalLine as clean } from "./text-format.js";

/** Checks a command line against the table, before the command runs. */
export interface InvocationError { readonly ok: false; readonly command: string; readonly code: string; readonly message: string; readonly nextCommand: string }
export type InvocationCheck = { readonly ok: true; readonly warnings: readonly string[] } | InvocationError;
type Failure = readonly [code: string, message: string];
interface Invocation { readonly command: CommandSpec; readonly subcommand: SubcommandSpec | undefined; readonly known: ReadonlyMap<string, FlagSpec>; readonly given: readonly FlagToken[]; readonly usage: string }

const INVALID = "INVALID_ARGUMENT";
const isGlobal = ({ name }: FlagToken): boolean => name === "json" || name === "help";

export function validateCliInvocation(commandName: string, argv: readonly string[], positionals: readonly string[]): InvocationCheck {
  const command = findCommand(commandName);
  if (!command) return { ok: true, warnings: [] };
  const subcommand = findSubcommand(command, positionals[1] ?? command.defaultSubcommand);
  if (command.subcommands && !subcommand) return unknownSubcommand(command, positionals[1]);
  const usage = `Usage: ${subcommand?.usage ?? command.usage}`, known = new Map(listFlags(command, subcommand ? [subcommand] : []).map((f) => [f.name, f])), at: Invocation = { command, subcommand, known, given: readWords(argv, commandName).flags, usage };
  const names = checkNames(at), failure = names.failure ?? checkCount(at, positionals) ?? checkPairs(at) ?? checkValues(at);
  if (!failure) return { ok: true, warnings: names.warnings };
  return { ok: false, command: commandName, code: failure[0], message: failure[1], nextCommand: `owlgate ${commandName}${subcommand ? ` ${subcommand.name}` : ""} --help` };
}

function unknownSubcommand({ name, subcommands = [], usage, invalidSubcommandCode = "INVALID_SUBCOMMAND" }: CommandSpec, raw = ""): InvocationError {
  const names = subcommands.map((s) => s.name), near = findNearMiss(raw, names), label = clean(raw), rest = `Expected: ${names.join(" | ")}. Usage: ${usage}`;
  const message = label ? `Unknown ${name} subcommand "${label}".${near ? ` Did you mean "${near}"?` : ""} ${rest}` : `Unsupported ${name} subcommand "". ${rest}`;
  return { ok: false, command: name, code: invalidSubcommandCode, message, nextCommand: `owlgate ${name}${near ? ` ${near}` : ""} --help` };
}

/** A flag that looks like a typing error stops the command. Any other unknown flag is only reported, unless the command is strict. */
function checkNames({ command, subcommand, known, given, usage }: Invocation): { readonly failure?: Failure; readonly warnings: readonly string[] } {
  const elsewhere = new Set(getCommandKnownFlags(command.name)), warnings = new Set<string>();
  for (const { name } of given.filter((f) => !known.has(f.name))) {
    const near = command.failOpenFlags || elsewhere.has(name) ? undefined : findNearMiss(name, [...known.keys()]);
    if (near) return { failure: [INVALID, `Unknown flag "--${clean(name)}". Did you mean "--${near}"? ${usage}`], warnings: [] };
    if (command.strictFlags && !command.failOpenFlags) return { failure: [INVALID, `Unexpected argument "--${clean(name)}". ${usage}`], warnings: [] };
    warnings.add(elsewhere.has(name) && !command.failOpenFlags ? `Ignored flag "--${clean(name)}" (not used by \`owlgate ${command.name}${subcommand ? ` ${subcommand.name}` : ""}\`).` : `Ignored unknown flag "--${clean(name)}".`);
  }
  return { warnings: [...warnings] };
}

function checkCount({ command, subcommand, usage }: Invocation, positionals: readonly string[]): Failure | null {
  const maxPositionals = subcommand?.maxPositionals ?? command.maxPositionals ?? Infinity;
  return positionals.length > maxPositionals ? [INVALID, `Unexpected argument "${clean(positionals[maxPositionals]!)}". ${usage}`] : null;
}

function checkPairs({ command: { mutuallyExclusiveFlags = [] }, given, usage }: Invocation): Failure | null {
  const names = new Set(given.map((f) => f.name)), pair = mutuallyExclusiveFlags.find(([a, b]) => names.has(a) && names.has(b));
  return pair ? [INVALID, `Cannot combine --${pair[0]} and --${pair[1]}. ${usage}`] : null;
}

function checkValues({ command: { strictFlags = false }, known, given, usage }: Invocation): Failure | null {
  for (const [name, tokens] of Map.groupBy(given, (f) => f.name)) {
    const spec = known.get(name), failure = !spec ? null : isGlobal(tokens[0]!) ? checkGlobal(tokens, usage) : spec.kind === "boolean" ? checkSwitch(tokens, strictFlags, usage) : checkOption(spec, tokens, usage);
    if (failure) return failure;
  }
  return null;
}

function checkGlobal(tokens: readonly FlagToken[], usage: string): Failure | null {
  const valued = tokens.find((f) => f.value !== true);
  return valued ? [INVALID, `Unexpected value for global flag "--${valued.name}=${clean(String(valued.value))}". ${usage}`] : null;
}

function checkSwitch(tokens: readonly FlagToken[], isStrict: boolean, usage: string): Failure | null {
  if (isStrict && tokens.length > 1) return [INVALID, `Expected at most one --${tokens[0]!.name} flag. ${usage}`];
  const valued = tokens.find((f) => f.value !== true && (isStrict || (f.value !== "true" && f.value !== "false")));
  return valued ? [INVALID, `Unexpected value for boolean flag "--${valued.name}=${clean(String(valued.value))}". ${usage}`] : null;
}

function checkOption({ name, kind, intRange, missingValueCode: code }: FlagSpec, [token, ...more]: readonly FlagToken[], usage: string): Failure | null {
  const value = token?.value ?? true;
  if (!code) return null;
  if (more.length > 0 || value === true || !value.trim()) return [code, `Expected one --${name} value. ${usage}`];
  if (kind === "iso" && Number.isNaN(parseIsoCutoff(value))) return [code, `Invalid --${name} ISO timestamp: "${clean(value)}". Expected ISO-8601 format, e.g. 2026-01-15 or 2026-01-15T00:00:00Z.`];
  if (kind !== "int" || !intRange) return null;
  const [min, max] = intRange, number = /^[1-9]\d*$/.test(value.trim()) ? Number(value) : Number.NaN;
  return number >= min && number <= max ? null : [code, `Expected one integer --${name} between ${min} and ${max}. ${usage}`];
}
