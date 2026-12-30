import type { OracleConclusion, ReviewerConclusion } from "../contracts/index.js";
import type { OrcaEffort } from "../ports/orca.js";
import { collectUniqueMatchedPaths, type L2ReviewMode, type RiskRuleMatch, type RiskTier } from "./risk.js";
import type { OwnerQuestionView } from "./owner-question.js";
import type { PlanReceipt } from "./plan-evidence.js";
import { isPlainObject } from "./utils.js";

interface StoredRiskFields {
  readonly risk?: RiskTier;
  readonly review_blocking?: boolean;
  readonly matched_rule_ids?: readonly string[];
  readonly risk_reasons?: readonly string[];
  readonly risk_matches?: readonly RiskRuleMatch[];
  readonly risk_warnings?: readonly RiskRuleMatch[];
  readonly matched_files?: readonly string[];
}

/** The project scope a round was judged under. A null `key` means that it could not be read. */
export interface ScopeBasis { readonly status: string; readonly path?: string; readonly sha: string | null; readonly key: string | null }

/** Where a plan was judged. `origin` is `host[:port]/path` without credentials, or null when the remote cannot be compared. */
export interface ProjectSource { readonly origin: string | null; readonly common_dir: string }

export interface QuestionCheckpoint { readonly digest: string; readonly deadlineMs: number }

function decodeQuestion(value: unknown): QuestionCheckpoint | null {
  if (!isPlainObject(value)) return null;
  const { digest, deadlineMs } = value;
  return typeof digest === "string" && typeof deadlineMs === "number" && Number.isSafeInteger(deadlineMs) ? { digest, deadlineMs } : null;
}

/** The keys that OwlGate writes, in their on-disk spelling. */
export interface StoredRoundResult extends StoredRiskFields, Partial<Omit<ReviewerConclusion, "findings" | "summary">>, Partial<Omit<OracleConclusion, "findings" | "summary">> {
  readonly findings?: ReviewerConclusion["findings"] | OracleConclusion["findings"];
  readonly summary?: string | null;
  readonly skipped?: true;
  readonly policySkip?: true;
  readonly reason?: string | undefined;
  readonly carried_forward_from?: string;
  readonly carried_forward_from_sha?: string;
  readonly carry_reason?: string | undefined;
  readonly recovered_from?: string;
  readonly attention?: "reviewer_question" | "invalid_conclusion";
  readonly question_checkpoint?: QuestionCheckpoint;
  readonly interrupted_digest?: string;
  readonly timing_ms?: object;
  readonly attempts?: number;
  readonly requested_effort?: OrcaEffort | null;
  readonly base_sha?: string;
  readonly sync_fingerprint?: string;
  readonly status_same_family?: boolean;
  readonly review_scope?: object;
  readonly plan_evidence?: PlanReceipt;
  readonly plan_hash?: string;
  readonly plan_max_rounds?: number;
  readonly plan_rules?: string | null;
  readonly project_scope?: ScopeBasis;
  readonly project_source?: ProjectSource;
  readonly linked_stops?: readonly string[];
  readonly answered_plan_questions?: readonly string[];
  readonly effective_result?: "APPROVE" | "REVISE" | "CONFIRM" | "ESCALATE_HUMAN" | undefined;
  readonly soft_landed?: true;
  readonly confirmed?: true;
  readonly confirmed_from?: string;
  readonly escalated_reason?: string;
  readonly blocked_by?: string | null;
  readonly convergence_downgrades?: readonly unknown[];
  readonly rekeyed_finding_ids?: readonly unknown[];
  readonly rubric_downgrades?: readonly unknown[];
}

type OnlyStoredKeys<T> = T & Readonly<Partial<Record<Exclude<keyof T, keyof StoredRoundResult>, never>>>;

export const encodeRoundResult = <T extends StoredRoundResult>(result: OnlyStoredKeys<T>): string => JSON.stringify(result);

/** A validated view of a stored result. A missing or malformed value is null, or false for a flag. */
export interface RoundOutcome {
  readonly verdict: "PASS" | "BLOCK" | null;
  /** The stored verdict for display. Old rounds can hold other words, such as ERROR. */
  readonly verdictText: string | null;
  readonly result: string | null;
  /** The result that counts: soft landing, owner confirmation and escalation replace the model's `result`. */
  readonly effectiveResult: string | null;
  readonly optionId: string | null;
  readonly summary: string | null;
  readonly rationale: string | null;
  readonly escalatedReason: string | null;
  readonly skipped: boolean;
  readonly policySkip: boolean;
  readonly carriedForwardFrom: string | null;
  readonly carryReason: string | null;
  readonly recoveredFrom: string | null;
  readonly attention: "reviewer_question" | "invalid_conclusion" | null;
  /** What Oracle asks the owner. Null when the round asks nothing or names no options. */
  readonly ownerQuestion: OwnerQuestionView | null;
  readonly questionCheckpoint: QuestionCheckpoint | null;
  readonly interruptedDigest: string | null;
  readonly softLanded: boolean;
  readonly confirmPending: boolean;
  readonly confirmed: boolean;
  /** The round that waited for the owner, as `<case>/r<round>`. */
  readonly confirmedFrom: string | null;
  readonly planHash: string | null;
  readonly planMaxRounds: number | null;
  readonly planRules: string | null;
  readonly projectScope: { readonly key: string | null } | null;
  /** False when Oracle said that a rework is no longer the same plan. Null when the round does not say. */
  readonly samePlan: boolean | null;
  /** The condition for looking at a stopped plan again. */
  readonly revisitWhen: string | null;
  readonly projectSource: ProjectSource | null;
  /** The earlier stops that this round was linked to. */
  readonly linkedStops: readonly string[];
  /** Earlier ASK_OWNER rounds answered in this plan, as <case>/r<round>. Approval or a completed NO_CHANGE ends their report reminders. */
  readonly answeredPlanQuestions: readonly string[];
  /** The reviewer conclusion exactly as stored, for validating it again. */
  readonly reviewerConclusion: Readonly<Record<keyof ReviewerConclusion, unknown>>;
  readonly baseSha: string | null;
  readonly syncFingerprint: string | null;
  /** Whether the original PASS description marked the review as same-family. Older rounds omit it. */
  readonly statusSameFamily: boolean | null;
  /** Null when the round stored no list, which differs from an empty one. */
  readonly findings: readonly Readonly<Record<string, unknown>>[] | null;
  readonly resolvedPriorIds: readonly string[] | null;
  /** Every stored ruling. `findingId` is empty when the ruling names no finding. */
  readonly rulings: readonly { readonly findingId: string; readonly ruling: string; readonly reason: string }[];
  readonly reviewCaseId: string | null;
  readonly reviewScope: Readonly<Record<string, unknown>> | null;
  /** Null means no new effort was requested. Older records have no evidence. */
  readonly requestedEffort?: string | null;
  readonly planEvidence: Readonly<Record<string, unknown>> | null;
  readonly timingMs: unknown;
  readonly attempts: number | null;
  readonly risk: StoredRiskDetails | null;
}

export const nonEmptyString = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

const objects = (v: unknown): Record<string, unknown>[] | null => (Array.isArray(v) ? v.filter(isPlainObject) : null);
const object = (v: unknown): Record<string, unknown> | null => (isPlainObject(v) ? v : null);

export function parseStored(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try { return object(JSON.parse(raw)); } catch { return null; }
}

const strings = (v: unknown): string[] | null => (Array.isArray(v) ? v.flatMap((id) => nonEmptyString(id) ?? []) : null);
const decodeRuling = (o: Record<string, unknown>): RoundOutcome["rulings"][number] =>
  ({ findingId: nonEmptyString(o["finding_id"] ?? o["findingId"]) ?? "", ruling: nonEmptyString(o["ruling"]) ?? "", reason: nonEmptyString(o["reason"]) ?? "" });
/** Rounds from before `CONFIRM` stored the same state as a question to the owner. */
const waitsForConfirmation = (p: Record<string, unknown>, effective: string | null): boolean =>
  effective === "CONFIRM" || (effective === "ASK_OWNER" && p["confirm_pending"] === true && p["owner_question_kind"] === "confirm_plan");

/** Labels and IDs end up in one line, and the owner pastes them. */
const oneLine = (v: unknown): string | null => (typeof v === "string" ? nonEmptyString(v.replace(/[\s\p{Cc}]+/gu, " ")) : null);
function decodeOption(o: Record<string, unknown>): OwnerQuestionView["options"] {
  const id = oneLine(o["id"]);
  return id ? [{ id, label: oneLine(o["label"]) ?? id, tradeoffs: nonEmptyString(o["tradeoffs"]) ?? "", reversible: o["reversible"] === true }] : [];
}
function decodeOwnerQuestion(p: Record<string, unknown>, result: string | null): OwnerQuestionView | null {
  const options = result === "ASK_OWNER" || result === "ESCALATE_HUMAN" ? (objects(p["owner_options"]) ?? []).flatMap(decodeOption) : [];
  return options.length === 0 ? null : {
    options, reason: nonEmptyString(p["ask_owner_reason"]), recommendation: oneLine(p["recommendation"]), confidence: nonEmptyString(p["confidence"]),
    ifNoDecision: nonEmptyString(p["if_no_decision"]), ledger: nonEmptyString(p["ledger"]),
  };
}

export function decodeRoundOutcome(raw: string | null | undefined): RoundOutcome | null {
  const p = parseStored(raw);
  if (!p) return null;
  const { verdict, attention, project_source: source } = p, result = nonEmptyString(p["result"]), effective = nonEmptyString(p["effective_result"]);
  const confirmPending = waitsForConfirmation(p, effective), effectiveResult = confirmPending ? "CONFIRM" : effective ?? result;
  const maxRounds = p["plan_max_rounds"], attempts = p["attempts"], requested = p["requested_effort"];
  return {
    verdict: verdict === "PASS" || verdict === "BLOCK" ? verdict : null,
    verdictText: nonEmptyString(verdict),
    result,
    effectiveResult,
    optionId: nonEmptyString(p["option_id"]),
    summary: nonEmptyString(p["summary"]),
    rationale: nonEmptyString(p["rationale"]),
    escalatedReason: nonEmptyString(p["escalated_reason"]),
    skipped: p["skipped"] === true,
    policySkip: p["policySkip"] === true,
    carriedForwardFrom: nonEmptyString(p["carried_forward_from"]),
    carryReason: nonEmptyString(p["carry_reason"]),
    recoveredFrom: nonEmptyString(p["recovered_from"]),
    attention: attention === "reviewer_question" || attention === "invalid_conclusion" ? attention : null,
    ownerQuestion: decodeOwnerQuestion(p, effectiveResult),
    questionCheckpoint: attention === "reviewer_question" ? decodeQuestion(p["question_checkpoint"]) : null,
    interruptedDigest: nonEmptyString(p["interrupted_digest"]),
    softLanded: p["soft_landed"] === true,
    confirmPending,
    confirmed: p["confirmed"] === true,
    confirmedFrom: nonEmptyString(p["confirmed_from"]),
    planHash: nonEmptyString(p["plan_hash"]),
    planMaxRounds: typeof maxRounds === "number" && Number.isInteger(maxRounds) ? maxRounds : null,
    planRules: nonEmptyString(p["plan_rules"]),
    projectScope: isPlainObject(p["project_scope"]) ? { key: nonEmptyString(p["project_scope"]["key"]) } : null,
    samePlan: typeof p["same_plan"] === "boolean" ? p["same_plan"] : null,
    revisitWhen: nonEmptyString(p["revisit_when"]),
    projectSource: isPlainObject(source) && typeof source["common_dir"] === "string" ? { origin: nonEmptyString(source["origin"]), common_dir: source["common_dir"] } : null,
    linkedStops: strings(p["linked_stops"]) ?? [],
    answeredPlanQuestions: strings(p["answered_plan_questions"]) ?? [],
    reviewerConclusion: { verdict, head_sha: p["head_sha"], summary: p["summary"], findings: p["findings"], resolved_prior_ids: p["resolved_prior_ids"] },
    baseSha: nonEmptyString(p["base_sha"]),
    syncFingerprint: nonEmptyString(p["sync_fingerprint"]),
    statusSameFamily: typeof p["status_same_family"] === "boolean" ? p["status_same_family"] : null,
    findings: objects(p["findings"]),
    resolvedPriorIds: strings(p["resolved_prior_ids"]),
    rulings: (objects(p["rulings"]) ?? []).map(decodeRuling),
    reviewCaseId: nonEmptyString(p["review_case_id"] ?? p["reviewCaseId"]),
    reviewScope: object(p["review_scope"]),
    ...(requested === null || typeof requested === "string" && requested.trim() ? { requestedEffort: requested } : {}),
    planEvidence: object(p["plan_evidence"]),
    timingMs: p["timing_ms"],
    attempts: typeof attempts === "number" && Number.isSafeInteger(attempts) ? attempts : null,
    risk: extractRoundRiskDetails(p),
  };
}

/** True for a plan round with a verdict. A question, an unusable answer, a failure or an abandoned rework judged nothing. */
export const isJudgedPlan = (outcome: RoundOutcome | null): outcome is RoundOutcome => Boolean(outcome?.planHash) && outcome?.samePlan !== false;

/** Rewrites a round that waited for the owner as an approved one. Every other stored key and the key order stay the same. */
export function encodeConfirmedPlan(pending: string, input: { readonly planHash: string; readonly from: string }): string {
  const stored = parseStored(pending) ?? {};
  return JSON.stringify({
    ...stored, effective_result: stored["soft_landed"] === true ? "APPROVE" : undefined,
    plan_hash: input.planHash, confirmed: true, confirmed_from: input.from,
  });
}

export const INTERRUPTED_SUFFIX = " [coordinator interrupted]";
export const isInterrupted = (round: { readonly reason: string }): boolean => round.reason.endsWith(INTERRUPTED_SUFFIX.trim());
export const isSameFamily = (round: { readonly reason: string | null } | null | undefined): boolean => /same[- ]family/i.test(round?.reason ?? "");

export interface StoredRiskDetails {
  readonly tier: RiskTier;
  readonly reviewBlocking: boolean;
  readonly ruleIds: readonly string[];
  readonly reasons: readonly string[];
  readonly matchedFiles: readonly string[];
  readonly matches: readonly RiskRuleMatch[];
}

const cleanStringArray = (raw: unknown): readonly string[] => {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [], seen = new Set<string>();
  for (const item of raw) {
    const s = nonEmptyString(item);
    if (s && !seen.has(s)) { seen.add(s); out.push(s); }
  }
  return out;
};

const parseRiskMatchEntry = (raw: unknown, defaultMode: L2ReviewMode): RiskRuleMatch | null => {
  if (!isPlainObject(raw)) return null;
  const id = nonEmptyString(raw["id"]);
  if (!id) return null;
  const reason = typeof raw["reason"] === "string" ? raw["reason"].trim() : "";
  const matchedPaths = cleanStringArray(raw["matchedPaths"] ?? raw["matched_paths"]);
  const modeRaw = raw["reviewMode"] ?? raw["review_mode"];
  const reviewMode: L2ReviewMode = modeRaw === "warn" || modeRaw === "block" ? modeRaw : defaultMode;
  return { id, reason, matchedPaths, reviewMode };
};

/** The first value that is present. Old rounds spell some keys in camel case. */
const firstOf = (p: Record<string, unknown>, ...keys: string[]): unknown => keys.map((k) => p[k]).find((v) => v !== undefined && v !== null);

function storedMatches(p: Record<string, unknown>, mode: L2ReviewMode): readonly RiskRuleMatch[] {
  const raw = ["risk_matches", "riskMatches", "risk_warnings", "riskWarnings"].map((k) => p[k]).find((v): v is unknown[] => Array.isArray(v)) ?? [];
  const byRule = new Map<string, RiskRuleMatch>();
  for (const match of raw.map((item) => parseRiskMatchEntry(item, mode))) {
    const key = match && `${match.id}\0${match.reviewMode}`;
    if (key && !byRule.has(key)) byRule.set(key, match);
  }
  return [...byRule.values()];
}

const describeMatch = (m: RiskRuleMatch): string => `${m.id}${m.reason ? `: ${m.reason}` : ""}${m.matchedPaths.length ? ` (${m.matchedPaths.join(", ")})` : ""}`;

/** The risk that a stored round was judged under. A round from before per-rule matches has only the lists of IDs, reasons and files. */
export function extractRoundRiskDetails(parsed: Record<string, unknown> | null): StoredRiskDetails | null {
  if (!parsed) return null;
  const { risk } = parsed, blocking = firstOf(parsed, "review_blocking", "reviewBlocking"), mode: L2ReviewMode = blocking === false ? "warn" : "block";
  const ids = cleanStringArray(firstOf(parsed, "matched_rule_ids", "matchedRuleIds", "riskRuleIds")), reasons = cleanStringArray(firstOf(parsed, "risk_reasons", "riskReasons"));
  const files = cleanStringArray(firstOf(parsed, "matched_files", "matchedFiles")), stored = storedMatches(parsed, mode);
  if (stored.length === 0 && ids.length === 0) return null;
  const anyReason = reasons[0] ?? nonEmptyString(parsed["rationale"]) ?? nonEmptyString(parsed["summary"]) ?? "";
  const matches = stored.length > 0 ? stored : ids.map((id, i): RiskRuleMatch => ({ id, reason: reasons[i] ?? anyReason, matchedPaths: i === 0 ? files : [], reviewMode: mode }));
  return {
    tier: risk === "L0" || risk === "L1" ? risk : "L2",
    reviewBlocking: typeof blocking === "boolean" ? blocking : matches.some((m) => m.reviewMode === "block"),
    ruleIds: ids.length > 0 ? ids : matches.map((m) => m.id),
    reasons: reasons.length > 0 ? reasons : matches.map(describeMatch),
    matchedFiles: files.length > 0 ? files : collectUniqueMatchedPaths(matches),
    matches,
  };
}
