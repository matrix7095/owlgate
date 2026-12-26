import { execFileSync } from "node:child_process";

// Static checks need the original checkout. Stryker's instrumented copy is untracked.
export function sourceRoot(): string {
  if (!process.env["STRYKER_MUTATOR_WORKER"]) return process.cwd();
  return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trimEnd();
}
