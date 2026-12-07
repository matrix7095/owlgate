import { fstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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

const STDIN_COMMANDS = new Set(["why", "check-push"]);

async function readOptionalStdin(command?: string): Promise<string | undefined> {
  if (process.stdin.isTTY) return undefined;
  if (command && STDIN_COMMANDS.has(command)) {
    try {
      const st = fstatSync(0);
      if (st.isFIFO() || st.isFile()) {
        const chunks: Buffer[] = [];
        for await (const chunk of process.stdin) {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
        }
        return Buffer.concat(chunks).toString("utf8");
      }
    } catch {
      return undefined;
    }
  }
  try {
    return readFileSync(0, "utf8");
  } catch {
    return undefined;
  }
}

export async function runCliMain(): Promise<void> {
  const stdinText = await readOptionalStdin(process.argv[2]);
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
