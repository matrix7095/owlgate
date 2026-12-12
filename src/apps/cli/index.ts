import { fstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseCliArgs, requestsHelp } from "./args.js";
import { STATUS_SESSION_FLAG } from "../shared/panel-status.js";
import { servePanelStatus } from "./panel-status.js";
import type { CliRuntimeContext } from "./context.js";
import { CLI_COMMANDS, CLI_VERSION, dispatchCli, formatCliStdout, type CliExecutionResult } from "./dispatch.js";

export { CLI_COMMANDS, CLI_VERSION, formatCliStdout, type CliExecutionResult };
export const runCli = (argv: readonly string[], ctx: CliRuntimeContext = { cwd: process.cwd() }) => dispatchCli(argv, ctx);

const STDIN_COMMANDS = new Set(["why", "check-push", "remind"]);
async function readOptionalStdin(argv: readonly string[]): Promise<string | undefined> {
  if (requestsHelp(argv)) return undefined;
  const p = parseCliArgs(argv), cmd = p.positionals[0];
  if (!cmd || !STDIN_COMMANDS.has(cmd) || (cmd === "why" && p.positionals.length > 1) || process.stdin.isTTY) return undefined;
  if (process.platform !== "win32") {
    try { const st = fstatSync(0); if (!st.isFIFO() && !st.isFile() && !st.isSocket()) return undefined; } catch { return undefined; }
  }
  try {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(typeof c === "string" ? Buffer.from(c) : (c as Buffer));
    return Buffer.concat(chunks).toString("utf8");
  } catch { return undefined; }
}

export async function runCliMain(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv[0] === STATUS_SESSION_FLAG && !requestsHelp(argv)) {
    const exitCode = await servePanelStatus(argv.slice(1), process.stdin, (frame) =>
      new Promise<void>((done) => { process.stdout.write(frame, () => done()); }));
    process.exit(exitCode);
  }
  const command = parseCliArgs(argv).positionals[0];
  if (command === "review" || command === "oracle" || command === "dispute") {
    process.once("SIGTERM", () => process.exit(143));
    process.once("SIGINT", () => process.exit(130));
    process.once("SIGHUP", () => process.exit(129));
  }
  const stdinText = await readOptionalStdin(argv);
  const interactive = process.stdout.isTTY && process.stderr.isTTY && !argv.includes("--json");
  const res = await runCli(argv, {
    cwd: process.cwd(), ...(stdinText !== undefined ? { stdinText } : {}),
    ...(interactive ? { reviewProgress: (line: string) => process.stderr.write(`[owlgate] ${line}\n`) } : {}),
  });
  const stdoutText = formatCliStdout(res);
  await new Promise<void>((resolveWrite) => {
    process.stdout.write(stdoutText, () => resolveWrite());
  });
  process.exit(res.exitCode);
}

const isDirectEntry = (arg: string | undefined, url: string) => {
  if (!arg) return false;
  try { return realpathSync(resolve(arg)) === realpathSync(fileURLToPath(url)); }
  catch { return pathToFileURL(resolve(arg)).href === url; }
};
if (isDirectEntry(process.argv[1], import.meta.url)) await runCliMain();
