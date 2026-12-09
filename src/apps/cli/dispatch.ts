import type { CliOutput } from "../../contracts/index.js";
import { defaultV1DbPath } from "../../adapters/sqlite/store.js";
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
import { handleV1Upgrade } from "./commands/upgrade-cmd.js";
import type { CliRuntimeContext } from "./context.js";

export const CLI_VERSION = "1.11.0";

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
  upgrade: { stability: "stable", summary: "Self-upgrade OwlGate CLI to a pinned or latest verified release (`--version`, `--check`, `--force`)" },
  version: { stability: "stable", summary: "Print CLI version and protocolRange" },
};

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
  self: "owlgate upgrade",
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
  const envDbPath =
    !ctx.v1DbPath && ctx.env && (ctx.env["OWLGATE_V1_DB_PATH"]?.trim() || ctx.env["OWLGATE_STATE_DIR"]?.trim())
      ? defaultV1DbPath(ctx.env)
      : undefined;
  const runtimeCtx: CliRuntimeContext = {
    ...ctx,
    ...(ctx.cliVersion ? {} : { cliVersion: CLI_VERSION }),
    ...(envDbPath ? { v1DbPath: envDbPath } : {}),
  };
  const parsed = parseCliArgs(argv);
  const command = parsed.positionals[0] ?? "help";

  try {
    const versionRes = () =>
      okOutput("version", {
        version: CLI_VERSION,
        protocolVersion: PROTOCOL_VERSION,
        protocolRange: PROTOCOL_RANGE,
        nodeVersion: process.version,
      });
    const helpRes = () => okOutput("help", { version: CLI_VERSION, commands: CLI_COMMANDS });
    const handlers: Readonly<Record<string, () => Promise<CliExecutionResult> | CliExecutionResult>> = {
      version: versionRes,
      "--version": versionRes,
      "-v": versionRes,
      help: helpRes,
      "--help": helpRes,
      "-h": helpRes,
      init: () => handleV1Init(parsed, runtimeCtx),
      doctor: () => handleV1Doctor(parsed, runtimeCtx),
      config: () => handleConfig(parsed, runtimeCtx),
      guidance: () => handleGuidance(parsed, runtimeCtx),
      remind: () => handleRemind(parsed, runtimeCtx),
      policy: () => handlePolicy(parsed, runtimeCtx),
      why: () => handleWhy(parsed, runtimeCtx),
      review: () => handleReview(parsed, runtimeCtx),
      oracle: () => handleOracle(parsed, runtimeCtx),
      dispute: () => handleV1Dispute(parsed, runtimeCtx),
      status: () => handleV1Status(parsed, runtimeCtx, runtimeCtx.cliVersion ?? CLI_VERSION),
      report: () => handleV1Report(parsed, runtimeCtx),
      "check-push": () => handleCheckPush(parsed, runtimeCtx),
      presence: () => handleV1Presence(parsed, runtimeCtx),
      pause: () => handleV1PauseResume("pause", runtimeCtx),
      resume: () => handleV1PauseResume("resume", runtimeCtx),
      upgrade: () => handleV1Upgrade(parsed, runtimeCtx, runtimeCtx.cliVersion ?? CLI_VERSION),
    };
    const handler = Object.hasOwn(handlers, command) ? handlers[command] : undefined;
    let res: CliExecutionResult;
    if (handler) {
      res = await handler();
    } else {
      const replacement = Object.hasOwn(REMOVED_COMMAND_HINTS, command)
        ? REMOVED_COMMAND_HINTS[command]
        : undefined;
      if (replacement) {
        const msg = `未知命令 "${command}"（已在 v1 移除）。请改用：${replacement}`;
        const errRes = errorOutput(command, "UNKNOWN_COMMAND", msg, 1, replacement);
        res = { ...errRes, plainText: `${msg}\n` };
      } else {
        const msg = `未知命令 "${command}"。`;
        const errRes = errorOutput(command || "unknown", "UNKNOWN_COMMAND", msg, 1, "owlgate help --json");
        res = { ...errRes, plainText: `${msg} 请运行 \`owlgate help\` 查看 v1 命令列表。\n` };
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
