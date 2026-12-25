import { validateCliOutput, type CliOutput } from "../../contracts/index.js";
import { PROTOCOL_VERSION } from "../../kernel/index.js";

/** The answer of a command: data for a program, and the text that a person at a terminal reads in its place. */
export interface CommandResult { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }

function check(output: CliOutput, exitCode: number, label: string): CommandResult {
  const checked = validateCliOutput(output);
  if (!checked.ok) throw new Error(`Invalid CLI ${label}: ${checked.issues.map((i) => i.message).join("; ")}`);
  return { exitCode, output: checked.value };
}

export const okOutput = (command: string, data: Record<string, unknown>, warnings: readonly string[] = []): CommandResult =>
  check({ schema_version: 1, ok: true, command, protocol_version: PROTOCOL_VERSION, data, ...(warnings.length > 0 ? { warnings: [...warnings] } : {}) }, 0, "output");

export function errorOutput(command: string, code: string, message: string, exitCode = 1, nextCommand?: string, details?: Record<string, unknown>): CommandResult {
  const error = { code, message, ...(nextCommand ? { next_command: nextCommand } : {}), ...(details ? { details } : {}) };
  return check({ schema_version: 1, ok: false, command, protocol_version: PROTOCOL_VERSION, error }, exitCode, "error output");
}

export const withWarnings = (output: CliOutput, warnings: readonly string[]): CliOutput =>
  (warnings.length === 0 ? output : check({ ...output, warnings: [...new Set([...(output.warnings ?? []), ...warnings])] }, 0, "output with warnings").output);
