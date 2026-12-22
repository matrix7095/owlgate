import type { OracleConclusion, OraclePlanFinding } from "../contracts/index.js";
import { validateOwnerQuestion } from "./owner-question.js";

export function validatePlanResult(errors: string[], c: OracleConclusion): void {
  if (c.result === "ASK_OWNER") {
    validateOwnerQuestion(errors, c, null, true);
    return;
  }
  if (c.ask_owner_reason || c.recommendation || c.owner_options?.length || c.if_no_decision) {
    errors.push("An owner question requires ASK_OWNER");
  }
  if (c.result === "NO_CHANGE") {
    if (!c.summary?.trim() || !c.revisit_when?.trim()) errors.push("NO_CHANGE requires a summary and revisit_when");
  } else if (c.result !== "APPROVE" && c.result !== "REVISE") errors.push(`invalid plan result "${c.result}"`);
}

export function planResultAfterFindings(result: OracleConclusion["result"], findings: readonly OraclePlanFinding[]) {
  if (result !== "APPROVE" && result !== "REVISE") return result;
  return findings.some(f => f.severity === "blocker") ? "REVISE" : "APPROVE";
}

export function settlePlan(result: OracleConclusion["result"], atLimit: boolean, confirm: boolean) {
  const softLanded = result === "REVISE" && atLimit;
  const effectiveResult = result === "APPROVE" || softLanded ? (confirm ? "CONFIRM" : "APPROVE") : result;
  switch (effectiveResult) {
    case "APPROVE": return { effectiveResult, status: "approve", softLanded, exitCode: 0 } as const;
    case "CONFIRM":
    case "ASK_OWNER": return { effectiveResult, status: "human", softLanded, exitCode: 3 } as const;
    case "NO_CHANGE": return { effectiveResult, status: "decided", softLanded, exitCode: 1 } as const;
    case "REVISE": return { effectiveResult, status: "revise", softLanded, exitCode: 1 } as const;
    default: throw new Error(`Invalid plan result: ${result}`);
  }
}
