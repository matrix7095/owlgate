import type { CliOutput } from "../../../contracts/index.js";
import { tryResolveRepoRoot } from "../../../usecases/repo.js";
import { diagnoseRepo, setUpRepo } from "../../../usecases/setup.js";
import { stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { errorOutput, okOutput } from "../output.js";

/** `owlgate init` and `owlgate doctor`. */
type SetupResult = Promise<{ readonly exitCode: number; readonly output: CliOutput }>;

const inRepo = (command: "init" | "doctor", work: typeof setUpRepo) => async (args: ParsedArgs, ctx: CliRuntimeContext): SetupResult => {
  const root = tryResolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  if (!root.ok) return errorOutput(command, "NOT_A_GIT_REPO", root.message, 2, "git status");
  const { data, warnings } = await work(root.repoRoot, ctx);
  return okOutput(command, data, warnings);
};
export const handleV1Init = inRepo("init", setUpRepo);
export const handleV1Doctor = inRepo("doctor", diagnoseRepo);
