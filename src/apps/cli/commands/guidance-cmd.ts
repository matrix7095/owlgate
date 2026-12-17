import type { CliOutput } from "../../../contracts/index.js";
import { defaultV1DbPath } from "../../../adapters/sqlite/store.js";
import {
  buildGuidanceStatus, checkGateInitiationWithDb, executeGuidanceAction, resolveWorkerLivenessMaxAgeMs,
  type GuidanceRuntimeOptions,
} from "../../shared/guidance-ops.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

export { buildGuidanceStatus, checkGateInitiationWithDb, resolveWorkerLivenessMaxAgeMs, type GuidanceRuntimeOptions };

export async function handleGuidance(
  args: ParsedArgs, ctx: CliRuntimeContext, extraOpts?: Omit<GuidanceRuntimeOptions, "v1DbPath" | "env">,
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const action = (args.positionals[1] ?? "status").toLowerCase();
  const agent = stringFlag(args.flags, "agent");
  const res = await executeGuidanceAction({
    action,
    ...(agent !== undefined ? { agent } : {}),
    v1DbPath: ctx.v1DbPath ?? defaultV1DbPath(),
    ...(ctx.env ? { env: ctx.env } : {}),
    ...(ctx.cliVersion ? { cliVersion: ctx.cliVersion } : {}),
    ...(extraOpts ?? {}),
  });
  if (!res.ok) {
    return errorOutput("guidance", res.code, res.message, res.exitCode, res.nextCommand);
  }
  return {
    ...okOutput("guidance", res.data, res.warnings),
    plainText: res.plainText,
  };
}
