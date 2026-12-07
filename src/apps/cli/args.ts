import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import { PROTOCOL_VERSION } from "../../kernel/index.js";

export interface ParsedArgs {
  readonly positionals: readonly string[];
  readonly flags: ReadonlyMap<string, string | boolean>;
  readonly framed: boolean;
  readonly json: boolean;
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  let framed = false;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === "--frame") {
      framed = true;
      continue;
    }
    if (token === "--json") {
      json = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        flags.set(token.slice(2, eq), token.slice(eq + 1));
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags.set(key, next);
          i += 1;
        } else {
          flags.set(key, true);
        }
      }
      continue;
    }
    positionals.push(token);
  }
  return { positionals, flags, framed, json };
}

export function stringFlag(flags: ReadonlyMap<string, string | boolean>, name: string): string | undefined {
  const val = flags.get(name);
  return typeof val === "string" ? val : undefined;
}

const INJECTION_FLAGS = ["verdict-file", "reviewer-session", "nonce"] as const;

export function rejectInjectionFlags(
  command: string,
  args: ParsedArgs,
  allowVerdictInjection: boolean | undefined,
): { readonly exitCode: number; readonly output: CliOutput } | null {
  if (allowVerdictInjection) return null;
  const used = INJECTION_FLAGS.filter((f) => args.flags.has(f));
  if (used.length === 0) return null;
  return errorOutput(
    command,
    "TEST_ONLY_FLAG",
    `--${used.join(", --")} is only available to in-process tests; verdicts must come from a dispatched worker.`,
    1,
  );
}

export function boolFlag(flags: ReadonlyMap<string, string | boolean>, name: string): boolean {
  return flags.get(name) === true || flags.get(name) === "true";
}

export function okOutput(
  command: string,
  data: Record<string, unknown>,
  warnings?: readonly string[],
  nextCursor?: string,
): { readonly exitCode: number; readonly output: CliOutput } {
  const payload: CliOutput = {
    schema_version: 1,
    ok: true,
    command,
    protocol_version: PROTOCOL_VERSION,
    data,
    ...(warnings && warnings.length > 0 ? { warnings: [...warnings] } : {}),
    ...(nextCursor ? { next_cursor: nextCursor } : {}),
  };
  const checked = validateCliOutput(payload);
  if (!checked.ok) {
    throw new Error(`Invalid CLI output: ${checked.issues.map((i) => i.message).join("; ")}`);
  }
  return { exitCode: 0, output: checked.value };
}

export function errorOutput(
  command: string,
  code: string,
  message: string,
  exitCode = 1,
  nextCommand?: string,
  details?: Record<string, unknown>,
): { readonly exitCode: number; readonly output: CliOutput } {
  const payload: CliOutput = {
    schema_version: 1,
    ok: false,
    command,
    protocol_version: PROTOCOL_VERSION,
    error: {
      code,
      message,
      ...(nextCommand ? { next_command: nextCommand } : {}),
      ...(details ? { details } : {}),
    },
  };
  const checked = validateCliOutput(payload);
  if (!checked.ok) {
    throw new Error(`Invalid CLI error output: ${checked.issues.map((i) => i.message).join("; ")}`);
  }
  return { exitCode, output: checked.value };
}
