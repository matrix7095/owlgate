import { spawn } from "node:child_process";
import { expect, it } from "vitest";
import { CLI_ARGS } from "../helpers/bundles.js";

const runWithClosedReader = (args: readonly string[]) => new Promise<{ readonly code: number | null; readonly stderr: string }>((done) => {
  const child = spawn(process.execPath, [...CLI_ARGS, ...args], { stdio: ["ignore", "pipe", "pipe"], timeout: 20_000 });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
  child.stdout.destroy();
  child.once("close", (code) => done({ code, stderr }));
});

it.each([[["version", "--json"], 0], [["reveiw", "--json"], 1]] as const)("keeps the exit code of %j when the reader has closed the pipe, as `| head` does", async (args, code) => {
  expect(await runWithClosedReader(args)).toEqual({ code, stderr: "" });
});
