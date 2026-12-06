import type { CliTestHarnessContext } from "../../src/apps/cli/commands/init-doctor.js";
import { dispatchCli, type CliExecutionResult } from "../../src/apps/cli/dispatch.js";

export async function runCliForTests(
  argv: readonly string[],
  ctx: CliTestHarnessContext,
): Promise<CliExecutionResult> {
  return dispatchCli(argv, ctx, Boolean(ctx.allowVerdictInjection));
}
