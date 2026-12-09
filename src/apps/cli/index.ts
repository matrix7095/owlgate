import { fstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseCliArgs } from "./args.js";
import type { CliRuntimeContext } from "./context.js";
import {
  CLI_COMMANDS,
  CLI_VERSION,
  dispatchCli,
  formatCliStdout,
  REMOVED_COMMAND_HINTS,
  type CliExecutionResult,
} from "./dispatch.js";

export { CLI_COMMANDS, CLI_VERSION, formatCliStdout, REMOVED_COMMAND_HINTS, type CliExecutionResult };

export async function runCli(
  argv: readonly string[],
  ctx: CliRuntimeContext = { cwd: process.cwd() },
): Promise<CliExecutionResult> {
  return dispatchCli(argv, ctx);
}

const STDIN_COMMANDS = new Set(["why", "check-push", "remind"]);

async function readOptionalStdin(argv: readonly string[]): Promise<string | undefined> {
  const parsed = parseCliArgs(argv);
  const command = parsed.positionals[0];
  if (!command || !STDIN_COMMANDS.has(command)) return undefined;
  if (command === "why" && parsed.positionals.length > 1) return undefined;
  if (process.stdin.isTTY) return undefined;
  const shouldRead = (() => {
    if (process.platform === "win32") return true;
    try {
      const st = fstatSync(0);
      return st.isFIFO() || st.isFile() || st.isSocket();
    } catch {
      return false;
    }
  })();
  if (!shouldRead) return undefined;
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
    }
    return Buffer.concat(chunks).toString("utf8");
  } catch {
    return undefined;
  }
}

export async function runCliMain(): Promise<void> {
  const argv = process.argv.slice(2);
  const stdinText = await readOptionalStdin(argv);
  const res = await runCli(argv, {
    cwd: process.cwd(),
    ...(stdinText !== undefined ? { stdinText } : {}),
  });
  const stdoutText = formatCliStdout(res);
  await new Promise<void>((resolveWrite) => {
    process.stdout.write(stdoutText, () => resolveWrite());
  });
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
