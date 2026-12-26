import { errorOutput } from "../output.js";
import { sanitizeTerminalLine } from "../text-format.js";
import { whyCommand } from "../../../usecases/desk.js";
import type { ReviewRefusal } from "../../../usecases/review/refusal.js";

export { trackingLine, whyCommand } from "../../../usecases/desk.js";
export { waitingProgress } from "../../../usecases/worker/run.js";

export const SKIP_ESCAPE_COMMAND = 'owlgate review --skip --reason "<reason>"';
export const FIX_BLOCKERS = "Fix the blocking findings, commit the fixes, then run `owlgate review` again.";

const RECOVERY: Readonly<Record<string, readonly [string, string?]>> = {
  PAUSED: ["Check why dispatch is paused. Run `owlgate resume` when ready.", "owlgate status"],
  NOT_A_GIT_REPO: ["Run inside a Git checkout or pass --repo-root <dir>.", "git status"],
  DIRTY_WORKTREE: ["Inspect the changes and commit or stash them before reviewing.", "git status"],
  WORKTREE_TAMPERED: ["Inspect HEAD and local changes. Review again on a stable, clean checkout.", "git status"],
  BASE_UNRESOLVABLE: ["Check the target branch and supply an existing commit with --base.", "git branch --all"],
  INVALID_TIMEOUT: ["Remove --timeout or specify a positive number of minutes.", "owlgate review --help"],
  POLICY_CONFIG_ERROR: ["Correct the policy errors and test the configuration.", "owlgate policy test"],
  L2_RULES_INVALID: ["Check the installed risk rules and restore a valid copy.", "owlgate policy test"],
  NO_AVAILABLE_MODEL: ["Check provider sign-in, available models and configured candidates. Inspect limits with `owlgate quotas`.", "owlgate doctor"],
  NO_ORCA_TERMINAL: ["Run inside an Orca terminal or chat session in this worktree and check the connection.", "owlgate doctor"],
  ORCA_WORKER_FAILED: ["Inspect the worker in Orca before starting a new round.", "owlgate status --short"],
  ORCA_DISPATCH_FAILED: ["Check the Orca connection and agent availability.", "owlgate doctor"],
  REVIEW_TIMEOUT: ["Check the last round and the reviewer terminal before retrying.", "owlgate status"],
  ORACLE_TIMEOUT: ["Check the last Oracle round and worker terminal before retrying.", "owlgate status"],
  INVALID_CONCLUSION: ["Inspect the invalid reviewer response and the validation errors.", "owlgate status"],
  INVALID_ORACLE_CONCLUSION: ["Inspect the validation errors, then run the same command again. The input file does not need an edit.", "owlgate status"],
  REVIEWER_QUESTION: ["Answer in the reviewer terminal if needed. Run owlgate review as soon as the reviewer finishes.", "owlgate review"],
  ORACLE_QUESTION: ["Add the requested clarification to the plan, --note, or options file and re-run the command.", "owlgate status"],
  PLAN_BASIS_CHANGED: ["Run the same command again. The plan does not need an edit.", "owlgate status"],
  SCOPE_CHANGED: ["Run the review again on the same commit.", "owlgate review"],
  UNCHANGED_PLAN: ['Revise the plan to address blockers or pass `--note "<rationale>"`.', "owlgate oracle plan --help"],
  MISSING_PLAN_FILE: ["Pass the path to the design plan Markdown file.", "owlgate oracle plan --help"],
  PLAN_NOT_FOUND: ["Verify the plan file path exists and retry.", "owlgate oracle plan --help"],
  MISSING_OPTIONS_FILE: ["Pass the path to the YAML or JSON options file.", "owlgate oracle decide --help"],
  OPTIONS_NOT_FOUND: ["Verify the options file path exists and retry.", "owlgate oracle decide --help"],
  INVALID_OPTIONS_FILE: ["Check the YAML or JSON syntax of the options file.", "owlgate oracle decide --help"],
  INSUFFICIENT_OPTIONS: ["Provide at least two distinct reversible options with non-empty ids.", "owlgate oracle decide --help"],
  INVALID_OPTIONS_METADATA: ["Fix affected_paths, commands, or change_types in the options file.", "owlgate oracle decide --help"],
  MISSING_CASE_ID: ["Pass the blocked review case ID from `owlgate status`.", "owlgate status"],
  ARBITRATION_ERROR: ["Inspect active review cases and open findings.", "owlgate status"],
  INVALID_SUBCOMMAND: ["Choose `plan`, `decide`, or `arbitrate`.", "owlgate oracle --help"],
  INVALID_DISPUTE_ARGS: ["Pass `<case_id> <finding_id> --reason <text>`.", "owlgate dispute --help"],
  FINDING_NOT_FOUND: ["Check active case IDs and finding IDs.", "owlgate status"],
  ESCALATE_HUMAN: ["Ask a maintainer to review the change and the policy decision.", "owlgate why HEAD"],
  ARBITRATION_ESCALATE_HUMAN: ["Ask a maintainer to resolve the disputed findings.", "owlgate status"],
  MAX_ROUNDS_REACHED: ["Ask a maintainer to review the remaining findings.", "owlgate status"],
  RECURSIVE_GATE_BLOCKED: ["Return to the parent session. Review workers cannot start or skip reviews."],
  SKIP_REASON_REQUIRED: ["Run a normal review. A manual override requires explicit authorization and a reason.", "owlgate review --help"],
};

export function withSkipFooter(lines: readonly string[], recovery: string): string {
  return [...lines, `Next: ${recovery}`, "Manual override requires explicit authorization outside a worker.", SKIP_ESCAPE_COMMAND].join("\n") + "\n";
}

export function publishNote(status: { readonly written: boolean; readonly kind: string }, carried = false): string {
  if (status.written) return "\nCommit status published.";
  return status.kind === "generic-git" ? "\nCommit status unavailable for this remote."
    : carried ? "\nCommit status not published. Push the commit, then run `owlgate review` again without --base: it publishes this result without a new review. If that fails, check access with `owlgate doctor`."
    : "\nCommit status not published. If the commit is not on the remote yet, push it: with the pre-push hook from `owlgate init`, OwlGate publishes the status within a minute. If it is still missing, check access with `owlgate doctor`, then use `owlgate review --sync-only` on the same commit. Keep the original comparison base.";
}

/** `--sync-only` needs a PASS from a reviewer. An arbitrated PASS is published again by a plain `owlgate review`, but only when the reviewed base is the default one. */
export function arbitrationPublishNote(arb: { readonly outcome: string; readonly forgeStatus?: { readonly written: boolean; readonly kind: string } }): string {
  if (arb.outcome !== "pass_by_arbitration" || !arb.forgeStatus) return "";
  return arb.forgeStatus.written || arb.forgeStatus.kind === "generic-git" ? publishNote(arb.forgeStatus)
    : "\nCommit status not published. Push the commit, check access with `owlgate doctor`, then run `owlgate review` without --base. It publishes this PASS if the review used the default base. For another base it starts a new review.";
}

/** Refusals that name one next command and need no advice on skipping. */
const NEXT_COMMANDS: Readonly<Record<string, string>> = {
  PLAN_POLICY_UNAVAILABLE: "owlgate doctor", SCOPE_OWNER_REQUIRED: "owlgate why HEAD", PLAN_REVIEW_REQUIRED: "owlgate review", PLAN_BASE_MISMATCH: "owlgate review", PLAN_REQUIRED: "owlgate oracle plan <file>",
  SYNC_UNAVAILABLE: "owlgate why HEAD", SYNC_OWNER_REQUIRED: "owlgate policy test --explain", SYNC_PUBLISH_FAILED: "owlgate doctor", INVALID_ARGUMENT: "owlgate review --help",
  SCOPE_CHANGED: "owlgate review", PLAN_EVIDENCE_CHANGED: "owlgate review",
};
const ABOUT_ONE_CASE = new Set(["REVIEW_CHANGED", "REVIEW_IN_PROGRESS"]);

export function showReviewRefusal({ code, message, exitCode, details, needsPlainReview, needsFreshReview }: ReviewRefusal) {
  if (needsFreshReview) {
    const recovery = "Answer in the reviewer terminal. When the reviewer finishes, rerun the original command with the same options, including any --base or --pr. This starts a new review.";
    return failReview(code, message, exitCode, details, [], [recovery, whyCommand(details?.["caseId"]) ?? "owlgate status"]);
  }
  const next = needsPlainReview ? "owlgate review" : ABOUT_ONE_CASE.has(code) ? `owlgate why ${String(details?.["caseId"])}` : NEXT_COMMANDS[code];
  return next ? errorOutput("review", code, message, exitCode, next, details) : failReview(code, message, exitCode, details);
}

export function failReview(code: string, message: string, exitCode: number, details?: Record<string, unknown>, extraLines: readonly string[] = [], advice = RECOVERY[code]) {
  const inspect = /concurrency slot/i.test(message) ? undefined : whyCommand(details?.["caseId"]);
  const [recovery, command] = advice ?? ["Check the repository and the Orca environment.", "owlgate doctor"];
  return {
    ...errorOutput("review", code, message, exitCode, command, { ...details, recovery, skipCommand: SKIP_ESCAPE_COMMAND }),
    plainText: withSkipFooter([`owlgate review [${code}]: ${message}`, ...extraLines, ...(inspect ? [`Inspect: ${inspect}`] : [])], command && code !== "REVIEWER_QUESTION" ? `Run \`${command}\`. ${recovery}` : recovery),
  };
}

export function failOracle(command: string, code: string, message: string, exitCode: number, details?: Record<string, unknown>) {
  const [recovery, defaultCmd] = RECOVERY[code] ?? ["Check the repository and the Orca environment.", "owlgate doctor"];
  const nextCmd = code === "INVALID_TIMEOUT" ? `owlgate ${command} --help` : defaultCmd;
  return errorOutput(command, code, message, exitCode, nextCmd, { ...details, recovery });
}

export function reviewProgress(write: ((line: string) => void) | undefined) {
  return (line: string) => {
    try { write?.(sanitizeTerminalLine(line)); }
    catch { /* A detached terminal must not change the review result. */ }
  };
}
