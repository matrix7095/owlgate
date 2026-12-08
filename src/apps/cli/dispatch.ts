import type { CliOutput } from "../../contracts/index.js";
import { PROTOCOL_RANGE, PROTOCOL_VERSION } from "../../kernel/index.js";
import { errorOutput, okOutput, parseCliArgs } from "./args.js";
import { handleCheckPush, handleV1Doctor, handleV1Init } from "./commands/check-push-cmd.js";
import { handleConfig } from "./commands/config-cmd.js";
import { handleGuidance } from "./commands/guidance-cmd.js";
import {
  handleOracle,
  handleV1Dispute,
  handleV1PauseResume,
  handleV1Presence,
} from "./commands/oracle-cmd.js";
import { handlePolicy, handleWhy } from "./commands/policy-cmd.js";
import { handleRemind } from "./commands/remind-cmd.js";
import { handleReview } from "./commands/review-cmd.js";
import { handleV1Report, handleV1Status } from "./commands/status-report-cmd.js";
import type { CliRuntimeContext } from "./context.js";

export const CLI_VERSION = "1.9.1";

export const CLI_COMMANDS: Readonly<
  Record<string, { readonly stability: "stable" | "experimental"; readonly summary: string }>
> = {
  init: { stability: "stable", summary: "Generate .owlgate/policy.yaml, install pre-push hook, and configure required check" },
  doctor: { stability: "stable", summary: "Check Orca version, available models, candidate chains, forge permissions, and hooks" },
  review: { stability: "stable", summary: "Run Reviewer on current HEAD via Orca orchestration (or --skip --reason <text>)" },
  oracle: { stability: "stable", summary: "Run Oracle plan review (`plan`), L1 decision (`decide`), or arbitration (`arbitrate`)" },
  dispute: { stability: "stable", summary: "Dispute a Reviewer finding and escalate to Oracle arbitration" },
  policy: { stability: "stable", summary: "Dry-run policy engine against current diff (`policy test`)" },
  why: { stability: "stable", summary: "Explain which policy rule matched and why a model was chosen" },
  status: { stability: "stable", summary: "List branch review statuses and recent Oracle cases" },
  report: { stability: "stable", summary: "Generate morning/period summary for Orca automation (`--since <iso>`)" },
  presence: { stability: "stable", summary: "Get or set online/resting presence state (`online` | `resting`)" },
  pause: { stability: "stable", summary: "Pause new Reviewer/Oracle dispatches" },
  resume: { stability: "stable", summary: "Resume paused dispatches" },
  "check-push": { stability: "stable", summary: "pre-push hook entrypoint (reads pushed refs from stdin)" },
  config: { stability: "stable", summary: "Inspect or update layered policy (`show` | `set` | `unset` | `promote` | `path`)" },
  guidance: { stability: "stable", summary: "Manage user-level agent reminder hooks (`install` | `uninstall` | `on` | `off` | `status`)" },
  remind: { stability: "experimental", summary: "Non-blocking agent hook entrypoint for just-in-time Oracle/Reviewer reminders" },
  version: { stability: "stable", summary: "Print CLI version and protocolRange" },
};

/**
 * §11 removed v0 commands: must report "未知命令" with the v1 replacement command (no aliases kept).
 */
export const REMOVED_COMMAND_HINTS: Readonly<Record<string, string>> = {
  submit: "owlgate review",
  "plan-review": "owlgate oracle plan <file>",
  decision: "owlgate oracle decide <file>",
  show: "owlgate why <sha|case_id>",
  dismiss: 'owlgate review --skip --reason "<原因>"',
  "verify-push": "owlgate check-push --stdin",
  attest: "owlgate review",
  merge: "请在代码平台（GitHub/GitLab/Gitea）直接合并 PR（v1 不接管合并）",
  audit: "owlgate status",
  ketchup: "owlgate report --since <iso>",
  trail: "owlgate report --since <iso>",
  insights: "owlgate report --since <iso>",
  key: "owlgate init（v1 已取消本地签名密钥，改用平台 owlgate/review 必需状态检查）",
  forge: "owlgate init",
  self: "npm update -g owlgate",
};

export interface CliExecutionResult {
  readonly exitCode: number;
  readonly output: CliOutput;
  readonly plainText?: string;
}

export async function dispatchCli(
  argv: readonly string[],
  ctx: CliRuntimeContext,
): Promise<CliExecutionResult> {
  const runtimeCtx: CliRuntimeContext = ctx.cliVersion ? ctx : { ...ctx, cliVersion: CLI_VERSION };
  const parsed = parseCliArgs(argv);
  const command = parsed.positionals[0] ?? "help";

  try {
    let res: { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string };
    switch (command) {
      case "version":
      case "--version":
      case "-v":
        res = okOutput("version", {
          version: CLI_VERSION,
          protocolVersion: PROTOCOL_VERSION,
          protocolRange: PROTOCOL_RANGE,
          nodeVersion: process.version,
        });
        break;
      case "help":
      case "--help":
      case "-h":
        res = okOutput("help", { version: CLI_VERSION, commands: CLI_COMMANDS });
        break;
      case "init":
        res = await handleV1Init(parsed, runtimeCtx);
        break;
      case "doctor":
        res = await handleV1Doctor(parsed, runtimeCtx);
        break;
      case "config":
        res = await handleConfig(parsed, runtimeCtx);
        break;
      case "guidance":
        res = await handleGuidance(parsed, runtimeCtx);
        break;
      case "remind":
        res = handleRemind(parsed, runtimeCtx);
        break;
      case "policy":
        res = await handlePolicy(parsed, runtimeCtx);
        break;
      case "why":
        res = await handleWhy(parsed, runtimeCtx);
        break;
      case "review":
        res = await handleReview(parsed, runtimeCtx);
        break;
      case "oracle":
        res = await handleOracle(parsed, runtimeCtx);
        break;
      case "dispute":
        res = await handleV1Dispute(parsed, runtimeCtx);
        break;
      case "status":
        res = handleV1Status(parsed, runtimeCtx, runtimeCtx.cliVersion ?? CLI_VERSION);
        break;
      case "report":
        res = handleV1Report(parsed, runtimeCtx);
        break;
      case "check-push":
        res = handleCheckPush(parsed, runtimeCtx);
        break;
      case "presence":
        res = handleV1Presence(parsed, runtimeCtx);
        break;
      case "pause":
        res = handleV1PauseResume("pause", runtimeCtx);
        break;
      case "resume":
        res = handleV1PauseResume("resume", runtimeCtx);
        break;
      default: {
        const replacement = REMOVED_COMMAND_HINTS[command];
        if (replacement) {
          const msg = `未知命令 "${command}"（已在 v1 移除）。请改用：${replacement}`;
          const errRes = errorOutput(command, "UNKNOWN_COMMAND", msg, 1, replacement);
          res = { ...errRes, plainText: `${msg}\n` };
        } else {
          const msg = `未知命令 "${command}"。`;
          const errRes = errorOutput(command || "unknown", "UNKNOWN_COMMAND", msg, 1, "owlgate help --json");
          res = { ...errRes, plainText: `${msg} 请运行 \`owlgate help\` 查看 v1 命令列表。\n` };
        }
        break;
      }
    }
    return {
      exitCode: res.exitCode,
      output: res.output,
      ...(command === "remind" && res.plainText !== undefined
        ? { plainText: res.plainText }
        : !parsed.json && res.plainText
          ? { plainText: res.plainText }
          : {}),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isReview = command === "review";
    const res = errorOutput(
      command || "unknown",
      "COMMAND_ERROR",
      msg,
      isReview ? 10 : 1,
      isReview ? 'owlgate review --skip --reason "<原因>"' : undefined,
    );
    return {
      exitCode: res.exitCode,
      output: res.output,
      ...(isReview && !parsed.json
        ? { plainText: `owlgate review [COMMAND_ERROR]: ${msg}\nowlgate review --skip --reason "<原因>"\n` }
        : {}),
    };
  }
}

export function formatCliStdout(result: CliExecutionResult): string {
  if (result.plainText !== undefined) {
    return result.plainText;
  }
  return `${JSON.stringify(result.output)}\n`;
}
