import { fstatSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startDetached } from "../../adapters/process.js";
import { FORWARD_FLAG } from "../../adapters/host-status/forward-config.js";
import { STATUS_SESSION_FLAG } from "../../kernel/panel-status.js";
import { AFTER_PUSH_FLAG, AFTER_PUSH_LIMIT_MS, publishAfterPush, type PushedReview } from "../../usecases/push/after-push.js";
import { boolFlag, parseCliArgs, requestsHelp } from "./args.js";
import type { CliRuntimeContext } from "./context.js";
import { CLI_VERSION, dispatchCli, formatCliStdout, type CliExecutionResult } from "./dispatch.js";
import { servePanelStatus } from "./panel-status.js";
import { startStatusForward } from "./status-forward.js";

/** The `owlgate` program. */
export { CLI_COMMAND_GROUPS, CLI_COMMAND_SPECS, getCommandKnownFlags } from "./command-spec.js";
export { CLI_COMMANDS, CLI_VERSION, formatCliStdout, formatInteractiveCliError, type CliExecutionResult } from "./dispatch.js";
export const runCli = (argv: readonly string[], ctx: CliRuntimeContext = { cwd: process.cwd() }): Promise<CliExecutionResult> => dispatchCli(argv, ctx);

const READS_STDIN: ReadonlySet<string> = new Set(["why", "check-push", "remind"]), RUNS_WORKER: ReadonlySet<string> = new Set(["review", "oracle", "dispute"]);
const SIGNALS = { SIGTERM: 143, SIGINT: 130, SIGHUP: 129 } as const;

/** Undefined when nothing is sent. An agent can leave the input open without ever writing to it, so only a pipe, a socket or a file is read. */
async function readStdin(argv: readonly string[]): Promise<string | undefined> {
  const { positionals: [command = "", target], flags } = parseCliArgs(argv);
  const apply = command === "upgrade" && boolFlag(flags, "apply") && flags.size === 1;
  if (requestsHelp(argv) || !(apply || READS_STDIN.has(command)) || (command === "why" && target !== undefined) || process.stdin.isTTY) return undefined;
  try {
    const input = process.platform === "win32" ? null : fstatSync(0);
    if (input && !input.isFIFO() && !input.isFile() && !input.isSocket()) return undefined;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      const bytes = Buffer.from(chunk as Buffer | string);
      size += bytes.length;
      if (apply && size > 16 * 1024 * 1024) return undefined;
      chunks.push(bytes);
    }
    return Buffer.concat(chunks).toString("utf8");
  } catch { return undefined; }
}

/** A process that exits before the pipe has taken the text would cut it off. */
const print = (text: string): Promise<void> => new Promise((done) => { process.stdout.write(text, () => done()); });

/** A background process has no terminal, so Git and SSH must fail where they would ask for a password. */
const NO_PROMPTS = { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", SSH_ASKPASS_REQUIRE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" } as const;
const startAfterPush = (pushed: PushedReview): void =>
  startDetached(process.execPath, [...process.execArgv, resolve(process.argv[1]!), AFTER_PUSH_FLAG, JSON.stringify(pushed)], { cwd: tmpdir(), env: { ...process.env, ...NO_PROMPTS } });
async function runAfterPush(pushed: string): Promise<never> {
  setTimeout(() => process.exit(1), AFTER_PUSH_LIMIT_MS);
  await publishAfterPush({ cwd: process.cwd(), cliVersion: CLI_VERSION }, JSON.parse(pushed) as PushedReview).catch(() => {});
  process.exit(0);
}

export async function runCliMain(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === FORWARD_FLAG) return startStatusForward(CLI_VERSION);
  if (argv[0] === STATUS_SESSION_FLAG && !requestsHelp(argv)) process.exit(await servePanelStatus(argv.slice(1), process.stdin, print));
  if (argv.length === 2 && argv[0] === AFTER_PUSH_FLAG) return runAfterPush(argv[1]!);
  // `owlgate status | head` closes the pipe early. The command still ends with its own exit code.
  for (const stream of [process.stdout, process.stderr]) stream.on("error", (err: NodeJS.ErrnoException) => { if (err.code !== "EPIPE") throw err; });
  const command = parseCliArgs(argv).positionals[0] ?? "";
  // Leaves through process.exit, whose handlers settle the round and stop the worker.
  if (RUNS_WORKER.has(command)) for (const [signal, code] of Object.entries(SIGNALS)) process.once(signal, () => process.exit(code));
  const stdinText = await readStdin(argv), result = await runCli(argv, { cwd: process.cwd(), startAfterPush, ...describeReader(argv, command), ...(stdinText !== undefined ? { stdinText } : {}) });
  await print(formatCliStdout(result));
  process.exit(result.exitCode);
}

function describeReader(argv: readonly string[], command: string): Partial<CliRuntimeContext> {
  if (argv.includes("--json")) return {};
  const startedMs = performance.now(), progress = (line: string): void => {
    const seconds = Math.floor((performance.now() - startedMs) / 1000);
    process.stderr.write(`[owlgate${seconds > 0 ? ` +${seconds}s` : ""}] ${line}\n`);
  };
  return { ...(command === "status" ? { statusTextOnly: true } : {}), ...(process.stdout.isTTY && process.stderr.isTTY ? { interactive: true, progress, reviewProgress: progress } : {}) };
}

function isStartedDirectly(program: string | undefined, url: string): boolean {
  if (!program) return false;
  try { return realpathSync(resolve(program)) === realpathSync(fileURLToPath(url)); } catch { return pathToFileURL(resolve(program)).href === url; }
}
if (isStartedDirectly(process.argv[1], import.meta.url)) await runCliMain();
