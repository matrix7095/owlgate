import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import { PROTOCOL_VERSION } from "../../kernel/index.js";

export interface ParsedArgs { readonly positionals: readonly string[]; readonly flags: ReadonlyMap<string, string | boolean>; readonly json: boolean; }
const BOOLEAN_FLAGS = new Set(["stdin", "explain", "usage", "compact", "all", "include-policy", "check", "force"]);
export const requestsHelp = (argv: readonly string[]) => argv.includes("--help") || argv.includes("-h");

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [], flags = new Map<string, string | boolean>();
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    if (t === "--json") { json = true; continue; }
    if (!t.startsWith("--")) { positionals.push(t); continue; }
    const eq = t.indexOf("=");
    if (eq !== -1) flags.set(t.slice(2, eq), t.slice(eq + 1));
    else {
      const k = t.slice(2), next = argv[i + 1];
      if (!BOOLEAN_FLAGS.has(k) && next !== undefined && !next.startsWith("--")) { flags.set(k, next); i += 1; }
      else flags.set(k, true);
    }
  }
  return { positionals, flags, json };
}

export const stringFlag = (flags: ReadonlyMap<string, string | boolean>, name: string): string | undefined =>
  typeof flags.get(name) === "string" ? (flags.get(name) as string) : undefined;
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
