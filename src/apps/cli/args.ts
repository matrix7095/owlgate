import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import { PROTOCOL_VERSION } from "../../kernel/index.js";
import { detectCliCommand, getCommandBooleanFlags, parseBooleanLiteralToken } from "./command-spec.js";

export interface ParsedArgs { readonly positionals: readonly string[]; readonly flags: ReadonlyMap<string, string | boolean>; readonly json: boolean; }
export const requestsHelp = (argv: readonly string[]) => argv.includes("--help") || argv.includes("-h");

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [], flags = new Map<string, string | boolean>();
  const boolFlags = getCommandBooleanFlags(detectCliCommand(argv));
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    if (t === "--json") { json = true; continue; }
    if (!t.startsWith("--")) { positionals.push(t); continue; }
    const eq = t.indexOf("=");
    if (eq !== -1) {
      const k = t.slice(2, eq), v = t.slice(eq + 1);
      flags.set(k, k !== "json" && k !== "help" && boolFlags.has(k) ? (parseBooleanLiteralToken(v) ?? v) : v);
    } else {
      const k = t.slice(2), next = argv[i + 1];
      if (boolFlags.has(k)) {
        const lit = k !== "json" && k !== "help" ? parseBooleanLiteralToken(next) : undefined;
        if (lit !== undefined) { flags.set(k, lit); i += 1; }
        else flags.set(k, true);
      } else if (next !== undefined && !next.startsWith("--")) { flags.set(k, next); i += 1; }
      else flags.set(k, true);
    }
  }
  return { positionals, flags, json };
}

export const stringFlag = (flags: ReadonlyMap<string, string | boolean>, name: string): string | undefined => {
  const v = flags.get(name);
  return typeof v === "string" ? v : undefined;
};
export const boolFlag = (flags: ReadonlyMap<string, string | boolean>, name: string): boolean =>
  flags.get(name) === true || flags.get(name) === "true";

function checkedOutput(payload: CliOutput, exitCode: number, label: string): { readonly exitCode: number; readonly output: CliOutput } {
  const checked = validateCliOutput(payload);
  if (!checked.ok) throw new Error(`Invalid CLI ${label}: ${checked.issues.map((i) => i.message).join("; ")}`);
  return { exitCode, output: checked.value };
}

export const okOutput = (command: string, data: Record<string, unknown>, warnings?: readonly string[]) =>
  checkedOutput({ schema_version: 1, ok: true, command, protocol_version: PROTOCOL_VERSION, data, ...(warnings?.length ? { warnings: [...warnings] } : {}) }, 0, "output");

export const errorOutput = (command: string, code: string, message: string, exitCode = 1, nextCommand?: string, details?: Record<string, unknown>) =>
  checkedOutput({
    schema_version: 1, ok: false, command, protocol_version: PROTOCOL_VERSION,
    error: { code, message, ...(nextCommand ? { next_command: nextCommand } : {}), ...(details ? { details } : {}) },
  }, exitCode, "error output");

export function appendOutputWarnings(output: CliOutput, extraWarnings: readonly string[]): CliOutput {
  if (extraWarnings.length === 0) return output;
  const merged = [...new Set([...(output.warnings ?? []), ...extraWarnings])];
  return checkedOutput({ ...output, warnings: merged }, 0, "output with warnings").output;
}
