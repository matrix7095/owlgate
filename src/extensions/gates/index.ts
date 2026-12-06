import type { Verdict } from "../../contracts/index.js";
import type { GateKind } from "../../kernel/ports.js";
import {
  assertSupportedApiVersion,
  type GateHandler,
  type GateRequestContext,
} from "../../kernel/seams.js";

function createGateHandler(config: {
  readonly kind: GateKind;
  readonly allowedDecisions: readonly Verdict["decision"][];
  readonly blocksPush: boolean;
}): GateHandler {
  const allowed = new Set(config.allowedDecisions);
  const handler: GateHandler = {
    apiVersion: 1,
    kind: config.kind,
    allowedDecisions: config.allowedDecisions,
    blocksPush: config.blocksPush,
    buildPromptContext(ctx: GateRequestContext): Readonly<Record<string, unknown>> {
      return {
        gate: config.kind,
        run_id: ctx.runId,
        head_sha: ctx.headSha,
        base_sha: ctx.baseSha,
        nonce: ctx.nonce,
        allowed_decisions: config.allowedDecisions,
      };
    },
    isDecisionAllowed(decision: Verdict["decision"]): boolean {
      return allowed.has(decision);
    },
  };
  assertSupportedApiVersion("GateHandler", config.kind, handler.apiVersion);
  return handler;
}

export const planReviewGateHandler = createGateHandler({
  kind: "plan-review",
  allowedDecisions: ["APPROVED", "REJECTED"],
  blocksPush: false,
});

export const decisionGateHandler = createGateHandler({
  kind: "decision",
  allowedDecisions: ["DECIDE", "ESCALATE_HUMAN"],
  blocksPush: false,
});

export const releaseQaGateHandler = createGateHandler({
  kind: "release-qa",
  allowedDecisions: ["APPROVED", "REJECTED"],
  blocksPush: true,
});

export const arbitrationGateHandler = createGateHandler({
  kind: "arbitration",
  allowedDecisions: ["WAIVE_AND_MERGE", "EXTEND", "ESCALATE_HUMAN"],
  blocksPush: true,
});

export const BUILTIN_GATE_HANDLERS: readonly GateHandler[] = [
  planReviewGateHandler,
  decisionGateHandler,
  releaseQaGateHandler,
  arbitrationGateHandler,
];
