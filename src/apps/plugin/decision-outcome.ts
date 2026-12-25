import { isPlainObject } from "../../kernel/utils.js";
import type { DecisionAction, DecisionOutcome } from "./hosts/client.js";
import { m, type SupportedLocale } from "./i18n/index.js";

/** What the owner reads after they accepted a delegated decision or took it back. */
type Fields = Readonly<Record<string, unknown>>;
type Locale = { readonly locale: SupportedLocale };
interface ManualReason {
  readonly code: string;
  /** The values that the text needs, in the order in which `sentence` holds them. */
  readonly params: readonly string[];
  /** The English text, for a CLI that sends no code. */
  readonly sentence: RegExp;
  readonly say: (values: readonly string[], o: Locale) => string;
}

const MANUAL_REASONS: readonly ManualReason[] = [
  { code: "no_direct_shell", params: [], sentence: /^Model-generated commands or manual steps are never executed directly in a shell$/, say: (_, o) => m.worker_decision_reason_no_direct_shell({}, o) },
  {
    code: "base_sha_mismatch", params: ["recorded", "baseline"], sentence: /^Recorded base_sha \(([^)]+)\) does not match pre-decision baseline \(([^)]+)\)$/,
    say: ([recorded = "", baseline = ""], o) => m.worker_decision_reason_base_sha_mismatch({ recorded, baseline }, o),
  },
  {
    code: "repo_mismatch", params: ["current", "expected"], sentence: /^Current repository \(([^)]+)\) does not match decision repository \(([^)]+)\)$/,
    say: ([current = "", expected = ""], o) => m.worker_decision_reason_repo_mismatch({ current, expected }, o),
  },
  { code: "worktree_unverified", params: ["worktree"], sentence: /^Unable to verify repository ownership for worktree (.+)$/, say: ([worktree = ""], o) => m.worker_decision_reason_worktree_unverified({ worktree }, o) },
  {
    code: "branch_mismatch", params: ["current", "expected"], sentence: /^Current branch \(([^)]+)\) does not match decision branch \(([^)]+)\)$/,
    say: ([current = "", expected = ""], o) => m.worker_decision_reason_branch_mismatch({ current, expected }, o),
  },
  {
    code: "missing_attribution_trailer", params: ["count", "baseSha7", "caseId"],
    sentence: /^None of the (\d+) commit\(s\) in ([^\s]+)\.\.HEAD contain the attribution trailer \(OwlGate-Decision: ([^)]+)\); refusing to blindly revert the range$/,
    say: ([count = "", baseSha7 = "", caseId = ""], o) => m.worker_decision_reason_missing_trailer({ count, baseSha7, caseId }, o),
  },
  {
    code: "revert_conflict", params: ["commits", "detail"], sentence: /^Automatic revert of attributed commit\(s\) \(([^)]+)\) hit a conflict and was aborted: ([\s\S]+)$/,
    say: ([commits = "", detail = ""], o) => m.worker_decision_reason_revert_conflict({ commits, detail }, o),
  },
];

const textOf = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const fieldsOf = (v: unknown): Fields => (isPlainObject(v) ? v : {});

function translateReason({ reason, reasonCode, reasonParams }: Fields, o: Locale): string {
  const byCode = MANUAL_REASONS.find(({ code }) => code === textOf(reasonCode)), given = fieldsOf(reasonParams), sentence = textOf(reason);
  const values = byCode?.params.map((key) => (typeof given[key] === "string" || typeof given[key] === "number" ? String(given[key]) : ""));
  if (byCode && values?.every(Boolean)) return byCode.say(values, o);
  for (const known of MANUAL_REASONS) {
    const found = known.sentence.exec(sentence);
    if (found) return known.say(found.slice(1), o);
  }
  return sentence;
}

function sayManual(data: Fields, o: Locale): string {
  const { summary, command } = fieldsOf(data["compensation"]), [what, how, reason, next] = [textOf(summary), textOf(command), translateReason(data, o), textOf(data["nextCommand"])];
  const steps = what && how && what !== how ? m.worker_decision_manual_summary_cmd({ summary: what, command: how }, o) : what || how || m.worker_decision_manual_fallback({}, o);
  return m.worker_decision_manual_rollback({ reason: !reason ? "" : o.locale === "zh-CN" ? `（${reason}）` : ` (${reason})`, summary: steps, next: next ? m.worker_decision_manual_next({ cmd: next }, o) : "" }, o);
}

/** Null when the data does not say what happened. */
export function formatDecisionReviewOutcome(caseId: string, action: DecisionAction, data: Fields | null, o: Locale): DecisionOutcome | null {
  const { alreadyAccepted, alreadyRolledBack, manualRequired, executed, decision, optionId, revertedCommits } = data ?? {}, isAccept = action === "accept";
  if (isAccept && alreadyAccepted === true) return { ok: true, message: m.worker_decision_already_accepted({ caseId }, o) };
  if (alreadyRolledBack === true) return { ok: true, alreadyRolledBack: true, message: m.worker_decision_already_rolled_back({ caseId }, o) };
  if (data && (manualRequired === true || (!isAccept && executed === false))) return { ok: false, manualRequired: true, error: sayManual(data, o) };
  if (isAccept) {
    const chosen = [fieldsOf(decision)["optionId"], optionId].find((id): id is string => textOf(id) !== "");
    return { ok: true, message: chosen ? m.worker_decision_accepted_opt({ caseId, optionId: chosen }, o) : m.worker_decision_accepted({ caseId }, o) };
  }
  if (executed !== true) return null;
  const commits = (Array.isArray(revertedCommits) ? revertedCommits : []).filter((sha) => typeof sha === "string" && sha).map((sha: string) => sha.slice(0, 7)).join(", ");
  return { ok: true, message: commits ? m.worker_decision_rolled_back_commits({ caseId, commits }, o) : m.worker_decision_rolled_back({ caseId }, o) };
}

/** True when the reply describes an outcome, even one that the CLI reports with an error code. */
export const hasDecisionOutcome = (isOk: boolean, action: DecisionAction, data: Fields | null): boolean =>
  data?.["alreadyRolledBack"] === true || data?.["manualRequired"] === true || (action === "rollback" && data?.["executed"] === false) || (isOk && (action === "accept" || data?.["executed"] === true));
