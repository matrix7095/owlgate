import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { CliRuntimeContext } from "./commands/init-doctor.js";
import {
  CLI_COMMANDS,
  CLI_VERSION,
  dispatchCli,
  formatCliStdout,
  type CliExecutionResult,
} from "./dispatch.js";

export { CLI_COMMANDS, CLI_VERSION, formatCliStdout, type CliExecutionResult };

export async function runCli(
  argv: readonly string[],
  ctx: CliRuntimeContext = { cwd: process.cwd() },
): Promise<CliExecutionResult> {
  return dispatchCli(argv, ctx, false);
}

function readOptionalStdin(): string | undefined {
  if (process.stdin.isTTY) return undefined;
  try {
    return readFileSync(0, "utf8");
  } catch {
    return undefined;
  }
}

export async function runCliMain(): Promise<void> {
  const stdinText = readOptionalStdin();
  const res = await runCli(process.argv.slice(2), {
    cwd: process.cwd(),
    ...(stdinText !== undefined ? { stdinText } : {}),
  });
  process.stdout.write(formatCliStdout(res));
  process.exit(res.exitCode);
}

function isDirectEntrypoint(entryArg: string | undefined, moduleUrl: string): boolean {
  if (!entryArg) return false;
  try {
    return realpathSync(resolve(entryArg)) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return pathToFileURL(resolve(entryArg)).href === moduleUrl;
  }
}

if (isDirectEntrypoint(process.argv[1], import.meta.url)) {
  await runCliMain();
}
