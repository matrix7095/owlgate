import { isPlainObject } from "../../kernel/utils.js";
import { runAsync } from "../process.js";
import { OrcaCallError } from "./failure.js";
import { resolveOrcaExecSpec } from "./program.js";

/** Calls Orca without blocking. A panel makes many of these calls, and most of them cross a network. */
export type RunOrcaJson = (bin: string, args: readonly string[], timeoutMs: number) => Promise<Record<string, unknown>>;

/** Throws an `OrcaCallError` unless Orca ends with success before the deadline. */
export async function runOrca(bin: string, args: readonly string[], timeoutMs: number, signal?: AbortSignal): Promise<{ readonly stdout: string; readonly stderr: string }> {
  const { file, args: argv, env } = resolveOrcaExecSpec(bin, args), { stdout, stderr, exitCode, signal: endedBy, timedOut, startError } = await runAsync(file, argv, { timeoutMs, env, signal });
  if (exitCode === 0 && !timedOut) return { stdout, stderr };
  const message = startError ?? (timedOut ? `Command timed out after ${timeoutMs}ms` : `Command failed: ${[file, ...argv].join(" ")}\n${stderr}`);
  throw new OrcaCallError(message, { stdout, stderr, killed: timedOut, code: timedOut ? "ETIMEDOUT" : exitCode, signal: endedBy });
}

export const runOrcaJson = async (bin: string, args: readonly string[], timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> =>
  JSON.parse((await runOrca(bin, [...args, "--json"], timeoutMs, signal)).stdout) as Record<string, unknown>;

/** A reply of Orca. `ok` is false only when Orca says so: some commands leave it out. */
export function resultOf(reply: Readonly<Record<string, unknown>> | null | undefined): Record<string, unknown> | null {
  return isPlainObject(reply?.["result"]) ? reply["result"] : null;
}
/** The rows of a list in a reply. Null when the reply holds no such list. */
export function rowsIn(reply: Readonly<Record<string, unknown>> | null | undefined, key: string): readonly Record<string, unknown>[] | null {
  const rows = resultOf(reply)?.[key];
  return Array.isArray(rows) ? rows.filter(isPlainObject) : null;
}
