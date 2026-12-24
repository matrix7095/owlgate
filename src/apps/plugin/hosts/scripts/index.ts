import { validateCliOutput } from "../../../../contracts/index.js";
import { isPlainObject } from "../../../../kernel/utils.js";
import { CHUNK_TOKEN_RE } from "../frames.js";
import type { RemoteCliResult } from "../types.js";
import { posixBatch, posixCleanup, posixCommand, posixSendLines, posixSlice } from "./posix.js";
import { windowsBatch, windowsCleanup, windowsCommand, windowsSlice, wrapWindowsHostApiCommand } from "./windows.js";

export { wrapWindowsHostApiCommand };

/** The text that is typed into a terminal of another host. `nonce` is the random word in the markers around the answer. */
interface Options { readonly nonce?: string }
const MAX_BATCH_PATHS = 8;
const tagOf = ({ nonce }: Options): string => (nonce ? `:${nonce}` : "");
const withJson = (args: readonly string[]): readonly string[] => (args.includes("--json") ? args : [...args, "--json"]);
/** The token goes into a command to delete a file, so it is checked here once more. */
function checkToken(token: string): void {
  if (!CHUNK_TOKEN_RE.test(token)) throw new Error(`Invalid chunk token: ${token}`);
}

export const buildPairedEnvCommand = (args: readonly string[], isWindows: boolean, options: Options = {}): string => (isWindows ? windowsCommand : posixCommand)(withJson(args), tagOf(options));
export const buildPairedEnvSendCommands = (args: readonly string[], isWindows: boolean, options: Options = {}): readonly string[] =>
  isWindows ? [windowsCommand(withJson(args), tagOf(options))] : posixSendLines(withJson(args), tagOf(options));

export function buildChunkSliceCommand(token: string, offset: number, length: number, isWindows: boolean, { cleanup = false, ...options }: Options & { readonly cleanup?: boolean } = {}): string {
  checkToken(token);
  return (isWindows ? windowsSlice : posixSlice)(token, Math.max(0, Math.floor(offset)), Math.max(1, Math.floor(length)), tagOf(options), cleanup);
}
export function buildChunkCleanupCommand(token: string, isWindows: boolean, options: Options = {}): string {
  checkToken(token);
  return (isWindows ? windowsCleanup : posixCleanup)(token, tagOf(options));
}

export const buildPairedBatchConfigPathCommand = (paths: readonly string[], isWindows: boolean, options: Options = {}): string => (isWindows ? windowsBatch : posixBatch)(paths, tagOf(options));

/** Splits the paths into groups that each fit into one command. */
export function chunkBatchConfigPathPaths(paths: readonly string[], isWindows: boolean): readonly (readonly string[])[] {
  const groups: string[][] = [], fits = (group: readonly string[]) => group.length <= MAX_BATCH_PATHS && (!isWindows || wrapWindowsHostApiCommand(windowsBatch(group, ":00000000")) !== null);
  for (const path of paths) {
    const last = groups.at(-1);
    if (last && fits([...last, path])) last.push(path);
    else groups.push([path]);
  }
  return groups;
}

export function parseBatchConfigPathResults(paths: readonly string[], payload: unknown): Map<string, RemoteCliResult> | null {
  const results = isPlainObject(payload) && isPlainObject(payload["data"]) ? payload["data"]["results"] : null;
  // PowerShell writes a list with one item as that item.
  const rows = Array.isArray(results) ? results : isPlainObject(results) ? [results] : null;
  if (!rows) return null;
  return new Map(rows.filter(isPlainObject).flatMap((row): [string, RemoteCliResult][] => {
    const path = typeof row["i"] === "number" ? paths[row["i"]] : undefined;
    return path ? [[path, readRow(row)]] : [];
  }));
}
function readRow({ output, raw, rc }: Readonly<Record<string, unknown>>): RemoteCliResult {
  const checked = validateCliOutput(output ?? parseJson(raw));
  if (!checked.ok) return { ok: false, output: null };
  const { value } = checked, isOk = value.ok && (typeof rc !== "number" || rc === 0);
  return { ok: isOk, output: value, ...(isOk ? {} : { error: value.error?.message ?? "Remote command failed." }) };
}
function parseJson(text: unknown): unknown {
  try { return typeof text === "string" ? JSON.parse(text) : null; } catch { return null; }
}
