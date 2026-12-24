import type { CliOutput } from "../../../contracts/index.js";
import type { RubricStage } from "../../../kernel/rubrics.js";
import { normalizeRepoPath } from "../../../kernel/utils.js";
import { previewPolicy } from "../../../usecases/preview/policy.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { sanitizeTerminalLine } from "../text-format.js";
import { explainPreview, previewData, readEvent, showPreviewProblem } from "./policy-output.js";

/** The old path of `why`. It goes away with its last importer in src/. */
export { handleWhy } from "./why-cmd.js";

interface Shown { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }
const STAGES: readonly RubricStage[] = ["review", "plan", "decide"];

/** `owlgate policy test`. */
export async function handlePolicy(args: ParsedArgs, ctx: CliRuntimeContext): Promise<Shown> {
  const { positionals: [, sub], flags } = args, command = "policy test";
  if (sub !== "test") {
    return errorOutput("policy", "INVALID_SUBCOMMAND", `Unsupported policy subcommand "${sub ?? ""}". Expected: owlgate policy test [--event <push|pr_create|pr_merge|manual>] [--stage <review|plan|decide>] [--paths <p1,p2>] [--explain] [--json]`, 2, "owlgate policy test --json");
  }
  const event = readEvent(args, command), rawStage = stringFlag(flags, "stage") ?? "review", stage = STAGES.find((s) => s === rawStage), rawPaths = stringFlag(flags, "paths");
  if (typeof event !== "string") return event;
  if (!stage) return errorOutput(command, "INVALID_STAGE", `Invalid --stage "${rawStage}". Expected one of: ${STAGES.join(", ")}.`, 2, "owlgate policy test --help");
  const paths = rawPaths === undefined ? {} : { paths: [...new Set(rawPaths.split(",").map(normalizeRepoPath).filter(Boolean))] };
  const preview = await previewPolicy({ event, stage, dir: stringFlag(flags, "repo-root") ?? ctx.cwd, ...paths }, ctx);
  if ("problem" in preview) return showPreviewProblem(command, preview);
  const data = previewData(preview), { quotas, warnings } = preview, wantsReasons = boolFlag(flags, "explain"), explanation = explainPreview(preview, data).map(sanitizeTerminalLine).join("\n");
  return {
    ...okOutput(command, wantsReasons ? { ...data, explanation, quota: quotas.reviewer, oracleQuota: quotas.oracle } : { ...data }, warnings),
    ...(!args.json && (wantsReasons || ctx.reviewProgress) ? { plainText: `${explanation}\n` } : {}),
  };
}
