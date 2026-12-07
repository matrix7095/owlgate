import type { CliOutput } from "../../contracts/index.js";
import { encodeFrame } from "../../adapters/frame/codec.js";
import { PROTOCOL_RANGE, PROTOCOL_VERSION } from "../../kernel/ports.js";
import { errorOutput, okOutput, parseCliArgs } from "./args.js";
import { handleAttest, handleAudit, handleVerifyPush } from "./commands/attest-push.js";
import { handleCheckPush, handleV1Doctor, handleV1Init } from "./commands/check-push-cmd.js";
import { handleConfig } from "./commands/config-cmd.js";
import {
  handleDecision,
  handleDismiss,
  handlePlanReview,
  handleShow,
  handleStatus,
  handleSubmit,
} from "./commands/gates.js";
import {
  handleForge,
  handleKey,
  handleSelf,
  type CliRuntimeContext,
} from "./commands/init-doctor.js";
import {
  handleInsights,
  handleKetchup,
  handleMerge,
  handleTrail,
} from "./commands/merge-ops.js";
import {
  handleOracle,
  handleV1Dispute,
  handleV1PauseResume,
  handleV1Presence,
} from "./commands/oracle-cmd.js";
import { handlePolicy, handleWhy } from "./commands/policy-cmd.js";
import { handleReview } from "./commands/review-cmd.js";

export const CLI_VERSION = "0.4.3";

export const CLI_COMMANDS: Readonly<
  Record<string, { readonly stability: "stable" | "experimental"; readonly summary: string }>
> = {
  init: { stability: "stable", summary: "Zero-config repository initialization" },
  doctor: { stability: "stable", summary: "Self-check environment, keys, hooks, and defense tier" },
  review: { stability: "stable", summary: "Run v1 Reviewer on current commit via Orca orchestration" },
  oracle: { stability: "stable", summary: "Run Oracle plan review, L1 decide, or dispute arbitration" },
  submit: { stability: "stable", summary: "Start release-qa gate (or --pr <n> maintainer review)" },
  "plan-review": { stability: "stable", summary: "Run read-only pre-coding plan review" },
  decision: { stability: "stable", summary: "Request Oracle L1 proxy decision or human escalation" },
  dispute: { stability: "experimental", summary: "Dispute a QA finding and invoke arbitration" },
  status: { stability: "stable", summary: "List gate runs and current status" },
  show: { stability: "stable", summary: "Inspect run verdict (--open opens .owlgate view)" },
  dismiss: { stability: "stable", summary: "Dismiss an escalated run from pending decisions" },
  "verify-push": { stability: "stable", summary: "pre-push hook verification entrypoint" },
  "check-push": { stability: "stable", summary: "v1 pre-push hook check (reads git push refs from stdin)" },
  attest: { stability: "stable", summary: "Push, verify, GC, or manually issue attestations" },
  merge: { stability: "stable", summary: "Rebase-aware conditional merge with read-back check" },
  audit: { stability: "stable", summary: "Audit default branch commits for valid attestations" },
  ketchup: { stability: "stable", summary: "Generate overnight morning briefing" },
  trail: { stability: "stable", summary: "Export decision trail as TSV" },
  insights: { stability: "experimental", summary: "Summarize recurring rejections and ranked fixes" },
  presence: { stability: "stable", summary: "Override online/resting presence state" },
  pause: { stability: "stable", summary: "Pause new dispatches" },
  resume: { stability: "stable", summary: "Resume paused gate runs" },
  key: { stability: "stable", summary: "Export, import, or rotate repository attestation keys" },
  forge: { stability: "stable", summary: "Configure forge branch protection and CI checks" },
  config: { stability: "stable", summary: "Inspect or update repository policy, model, and hook settings" },
  policy: { stability: "stable", summary: "Dry-run v1 policy engine against current changes (`policy test`)" },
  why: { stability: "stable", summary: "Explain which policy rule matched and why a model was chosen" },
  self: { stability: "stable", summary: "Pin or rollback owlgate version" },
  version: { stability: "stable", summary: "Print CLI version and protocolRange" },
};

export interface CliExecutionResult {
  readonly exitCode: number;
  readonly output: CliOutput;
  readonly framed: boolean;
  readonly plainText?: string;
}

export async function dispatchCli(
  argv: readonly string[],
  ctx: CliRuntimeContext,
  allowVerdictInjection: boolean,
): Promise<CliExecutionResult> {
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
          features: ["serve"],
        });
        break;
      case "help":
      case "--help":
      case "-h":
        res = okOutput("help", { version: CLI_VERSION, commands: CLI_COMMANDS });
        break;
      case "init":
        res = await handleV1Init(parsed, ctx);
        break;
      case "doctor":
        res = await handleV1Doctor(parsed, ctx);
        break;
      case "forge":
        res = await handleForge(parsed, ctx);
        break;
      case "config":
        res = await handleConfig(parsed, ctx);
        break;
      case "policy":
        res = await handlePolicy(parsed, ctx);
        break;
      case "why":
        res = await handleWhy(parsed, ctx);
        break;
      case "review":
        res = await handleReview(parsed, ctx);
        break;
      case "oracle":
        res = await handleOracle(parsed, ctx);
        break;
      case "key":
        res = handleKey(parsed, ctx);
        break;
      case "self":
        res = handleSelf(parsed);
        break;
      case "verify-push":
        res = handleVerifyPush(parsed, ctx);
        break;
      case "check-push":
        res = handleCheckPush(parsed, ctx);
        break;
      case "attest":
        res = handleAttest(parsed, ctx);
        break;
      case "audit":
        res = handleAudit(parsed, ctx);
        break;
      case "submit":
        res = await handleSubmit(parsed, ctx, allowVerdictInjection);
        break;
      case "plan-review":
        res = await handlePlanReview(parsed, ctx, allowVerdictInjection);
        break;
      case "decision":
        res = await handleDecision(parsed, ctx, allowVerdictInjection);
        break;
      case "dispute":
        res = await handleV1Dispute(parsed, ctx);
        break;
      case "status":
        res = handleStatus(ctx);
        break;
      case "show":
        res = handleShow(parsed, ctx);
        break;
      case "dismiss":
        res = handleDismiss(parsed, ctx);
        break;
      case "merge":
        res = await handleMerge(parsed, ctx);
        break;
      case "ketchup":
        res = await handleKetchup(parsed, ctx);
        break;
      case "trail":
        res = handleTrail(parsed, ctx);
        break;
      case "insights":
        res = handleInsights(parsed, ctx);
        break;
      case "presence":
        res = handleV1Presence(parsed, ctx);
        break;
      case "pause":
        res = handleV1PauseResume("pause", ctx);
        break;
      case "resume":
        res = handleV1PauseResume("resume", ctx);
        break;
      default:
        res = errorOutput(command || "unknown", "UNKNOWN_COMMAND", `Unknown command "${command}".`, 1, "owlgate help --json");
        break;
    }
    return {
      exitCode: res.exitCode,
      output: res.output,
      framed: parsed.framed,
      ...(!parsed.json && !parsed.framed && res.plainText ? { plainText: res.plainText } : {}),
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
      framed: parsed.framed,
      ...(isReview && !parsed.json && !parsed.framed
        ? { plainText: `owlgate review [COMMAND_ERROR]: ${msg}\nowlgate review --skip --reason "<原因>"\n` }
        : {}),
    };
  }
}

export function formatCliStdout(result: CliExecutionResult): string {
  if (!result.framed && result.plainText !== undefined) {
    return result.plainText;
  }
  const json = JSON.stringify(result.output);
  return result.framed ? encodeFrame(json) : `${json}\n`;
}
