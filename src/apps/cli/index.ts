import { fstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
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

const STDIN_COMMANDS = new Set(["why", "verify-push", "check-push"]);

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

/**
 * `owlgate serve`: prints `{"ready":true}`, then answers each stdin line `{"id","args"}` with one `{"id","output"}` line.
 * Lets a client keep a single SSH session open instead of paying a connect and a Node start per command.
 */
export async function serveCli(
  input: NodeJS.ReadableStream,
  write: (line: string) => void,
  ctx: CliRuntimeContext = { cwd: process.cwd() },
): Promise<void> {
  write(`${JSON.stringify({ ready: true })}\n`);
  let chain = Promise.resolve();
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    chain = chain.then(async () => {
      let id: unknown = null;
      try {
        const req = JSON.parse(line) as { id?: unknown; args?: unknown };
        id = req.id ?? null;
        const args = req.args;
        if (!Array.isArray(args) || !args.every((a): a is string => typeof a === "string") || args[0] === "serve") {
          throw new Error("args must be a string array of one owlgate command");
        }
        write(`${JSON.stringify({ id, output: (await runCli(args, ctx)).output })}\n`);
      } catch (err) {
        write(`${JSON.stringify({ id, error: err instanceof Error ? err.message : String(err) })}\n`);
      }
    });
  }
  await chain;
}

export async function runCliMain(): Promise<void> {
  if (process.argv[2] === "serve") {
    await serveCli(process.stdin, (l) => process.stdout.write(l));
    // process.exit drops what a slow reader has not taken yet; exit once stdout has flushed.
    await new Promise<void>((done) => process.stdout.write("", () => done()));
    process.exit(0);
  }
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
