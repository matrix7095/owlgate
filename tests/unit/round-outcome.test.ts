import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodeRoundOutcome, encodeConfirmedPlan, encodeRoundResult, INTERRUPTED_SUFFIX, isInterrupted, isSameFamily, type RoundOutcome, type StoredRoundResult,
} from "../../src/kernel/round-outcome.js";

const sha = "a".repeat(40);
const planFinding = { id: "P1", severity: "blocker", section: "Design", claim: "c", acceptance_criteria: null, prior_id: null } as const;
const match = { id: "L2-X", reason: "r", matchedPaths: ["a.ts"], reviewMode: "block" } as const;
const plan: StoredRoundResult = { kind: "plan", result: "REVISE", summary: "s", findings: [planFinding], resolved_prior_ids: [], plan_hash: "h1", plan_max_rounds: 2 };

describe("round outcome", () => {
  it.each<[string, StoredRoundResult, Partial<RoundOutcome>]>([
    ["user skip", { skipped: true, reason: "why" }, { skipped: true, policySkip: false, verdict: null, findings: null }],
    ["policy skip", { skipped: true, policySkip: true }, { skipped: true, policySkip: true }],
    ["human escalation", { result: "ESCALATE_HUMAN", summary: "s", risk: "L2", review_blocking: true, matched_rule_ids: ["L2-X"], risk_reasons: ["r"], risk_matches: [match], matched_files: ["a.ts"] },
      { effectiveResult: "ESCALATE_HUMAN", risk: { tier: "L2", reviewBlocking: true, ruleIds: ["L2-X"], reasons: ["r"], matchedFiles: ["a.ts"], matches: [match] } }],
    ["carry forward", { verdict: "PASS", head_sha: sha, summary: "s", findings: [], resolved_prior_ids: [], carried_forward_from: "rev-1", carried_forward_from_sha: sha, carry_reason: "exact" },
      { verdict: "PASS", carriedForwardFrom: "rev-1", carryReason: "exact", findings: [], resolvedPriorIds: [] }],
    ["review", { verdict: "BLOCK", head_sha: sha, summary: "s", findings: [], resolved_prior_ids: ["F1"], recovered_from: "rev-0", timing_ms: { queue: 1 }, attempts: 2, base_sha: sha, sync_fingerprint: "f", review_scope: { fileCount: 3 } },
      { verdict: "BLOCK", effectiveResult: null, resolvedPriorIds: ["F1"], recoveredFrom: "rev-0", timingMs: { queue: 1 }, attempts: 2, baseSha: sha, syncFingerprint: "f", reviewScope: { fileCount: 3 } }],
    ["failed review", { attention: "reviewer_question", timing_ms: {}, attempts: 1 }, { attention: "reviewer_question", verdict: null }],
    ["plan", plan, { result: "REVISE", effectiveResult: "REVISE", planHash: "h1", planMaxRounds: 2, softLanded: false, confirmPending: false }],
    ["soft-landed plan", { ...plan, effective_result: "APPROVE", soft_landed: true }, { result: "REVISE", effectiveResult: "APPROVE", softLanded: true }],
    ["plan waiting for the owner", { ...plan, result: "APPROVE", effective_result: "CONFIRM", plan_rules: "r", project_scope: { status: "present", path: "AGENTS.md", sha, key: "k" } }, { result: "APPROVE", effectiveResult: "CONFIRM", confirmPending: true, planRules: "r", projectScope: { key: "k" }, samePlan: null }],
    ["stopped plan", { ...plan, result: "NO_CHANGE", findings: [], revisit_when: "New caller.", project_source: { origin: "git.example.com/a/b", common_dir: "/r/.git" } },
      { result: "NO_CHANGE", effectiveResult: "NO_CHANGE", revisitWhen: "New caller.", projectSource: { origin: "git.example.com/a/b", common_dir: "/r/.git" }, confirmPending: false }],
    ["decision", { kind: "decide", result: "DECIDE", option_id: "a", rationale: "r" }, { effectiveResult: "DECIDE", optionId: "a", rationale: "r" }],
    ["escalated decision", { kind: "decide", result: "DECIDE", option_id: "a", effective_result: "ESCALATE_HUMAN", escalated_reason: "low" }, { result: "DECIDE", effectiveResult: "ESCALATE_HUMAN", escalatedReason: "low" }],
    ["blocked decision", { kind: "decide", result: "ESCALATE_HUMAN", rationale: "r", blocked_by: "l2_risk", matched_rule_ids: [] }, { effectiveResult: "ESCALATE_HUMAN", risk: null }],
    ["arbitration", { kind: "arbitrate", result: "RULED", rulings: [{ finding_id: "F1", ruling: "upheld", reason: "r" }] }, { effectiveResult: "RULED", rulings: [{ findingId: "F1", ruling: "upheld", reason: "r" }] }],
    ["interrupted", { interrupted_digest: "d" }, { interruptedDigest: "d", verdict: null, result: null }],
  ])("reads what OwlGate writes for a %s round", (_name, stored, expected) => {
    expect(encodeRoundResult(stored)).toBe(JSON.stringify(stored));
    expect(decodeRoundOutcome(encodeRoundResult(stored))).toMatchObject(expected);
  });

  it("rejects an unknown key at compile time, also from a variable or a conditional spread", () => {
    const misspelled = { verdict: "PASS", sync_fingerprnt: "f" } as const, recovered = Boolean(1);
    // @ts-expect-error sync_fingerprnt is not a stored key
    encodeRoundResult(misspelled);
    // @ts-expect-error recoverd_from is not a stored key
    encodeRoundResult({ verdict: "PASS", ...(recovered ? { recoverd_from: "rev-0" } : {}) });
  });

  it("reads a question to the owner only from a round that asks one, and drops options without an ID", () => {
    const asked = { ...plan, ask_owner_reason: "scope_change", recommendation: " a ", owner_options: [{ id: "a", label: "One\n\u001b[31mline", tradeoffs: "t\nu", reversible: true }, { label: "no ID" }, 1, { id: "b" }], if_no_decision: "Stop." };
    const read = (stored: object) => decodeRoundOutcome(JSON.stringify({ ...asked, ...stored }))!.ownerQuestion;
    const question = { reason: "scope_change", recommendation: "a", confidence: null, ledger: null, ifNoDecision: "Stop.", options: [{ id: "a", label: "One [31mline", tradeoffs: "t\nu", reversible: true }, { id: "b", label: "b", tradeoffs: "", reversible: false }] };
    expect(read({ result: "ASK_OWNER" })).toEqual(question);
    expect(read({ kind: "decide", result: "DECIDE", effective_result: "ESCALATE_HUMAN" })).toEqual(question);
    for (const other of [{ result: "REVISE" }, { result: "APPROVE", effective_result: "CONFIRM" }, { result: "ASK_OWNER", owner_options: [] }, { result: "ASK_OWNER", owner_options: "a" }, { effective_result: "ASK_OWNER", confirm_pending: true, owner_question_kind: "confirm_plan" }]) expect(read(other)).toBeNull();
  });

  it("returns null for anything but a JSON object", () => {
    for (const raw of [null, undefined, "", "{", "[1]", "null", '"x"', "1"]) expect(decodeRoundOutcome(raw)).toBeNull();
  });

  it("ignores values of the wrong type and keeps the stored conclusion unchanged for validation", () => {
    const raw = { verdict: "MAYBE", result: 1, summary: " ", skipped: "true", soft_landed: 1, findings: [1, { id: "F1" }], resolved_prior_ids: [2, " F1 "], rulings: [null, { reason: "r" }], attempts: "2", plan_max_rounds: 1.5, review_scope: [] };
    const outcome = decodeRoundOutcome(JSON.stringify(raw))!;
    expect(outcome).toMatchObject({
      verdict: null, verdictText: "MAYBE", result: null, summary: null, skipped: false, softLanded: false, findings: [{ id: "F1" }], resolvedPriorIds: ["F1"], rulings: [{ findingId: "", ruling: "", reason: "r" }], attempts: null, planMaxRounds: null, reviewScope: null,
      reviewerConclusion: { verdict: "MAYBE", summary: " ", findings: [1, { id: "F1" }], resolved_prior_ids: [2, " F1 "] },
    });
  });

  it("confirms a plan without changing any other stored key or the key order", () => {
    const input = { planHash: "h2", from: "plan-1/r2" };
    const base = '{"kind":"plan","result":"REVISE","findings":[],"future_key":{"a":[1]},"plan_hash":"h1","plan_max_rounds":2,"effective_result":"CONFIRM","rubric_downgrades":[{"id":"P1"}]}';
    expect(encodeConfirmedPlan(base, input)).toBe(
      '{"kind":"plan","result":"REVISE","findings":[],"future_key":{"a":[1]},"plan_hash":"h2","plan_max_rounds":2,"rubric_downgrades":[{"id":"P1"}],"confirmed":true,"confirmed_from":"plan-1/r2"}');
    const soft = base.replace('"effective_result":"CONFIRM"', '"effective_result":"CONFIRM","soft_landed":true');
    expect(encodeConfirmedPlan(soft, input)).toBe(
      '{"kind":"plan","result":"REVISE","findings":[],"future_key":{"a":[1]},"plan_hash":"h2","plan_max_rounds":2,"effective_result":"APPROVE","soft_landed":true,"rubric_downgrades":[{"id":"P1"}],"confirmed":true,"confirmed_from":"plan-1/r2"}');
  });

  it("recognizes interrupted and same-family rounds by their reason", () => {
    expect(INTERRUPTED_SUFFIX).toBe(" [coordinator interrupted]");
    expect(isInterrupted({ reason: `x${INTERRUPTED_SUFFIX}` })).toBe(true);
    expect(isInterrupted({ reason: `x${INTERRUPTED_SUFFIX} y` })).toBe(false);
    expect([isSameFamily({ reason: "same-family" }), isSameFamily({ reason: "Same family fallback" }), isSameFamily(null), isSameFamily({ reason: null })]).toEqual([true, true, false, false]);
  });

  it("is the only module that spells the stored keys", () => {
    const keys = /\["(?:effective_result|soft_landed|carried_forward_from|recovered_from|policySkip|project_scope|plan_rules|same_plan|interrupted_digest|plan_max_rounds|sync_fingerprint)"\]|\[coordinator interrupted\]|JSON\.parse\([^)]*\.result\b/;
    const offenders = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.endsWith("round-outcome.ts") && keys.test(readFileSync(join("src", file), "utf8")));
    expect(offenders).toEqual([]);
  });
});
