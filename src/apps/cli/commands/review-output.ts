import { errorOutput } from "../args.js";

export const SKIP_ESCAPE_COMMAND = 'owlgate review --skip --reason "<reason>"';
export const FIX_BLOCKERS = "Fix the blocking findings, commit the fixes, then run `owlgate review` again.";

const RECOVERY: Readonly<Record<string, readonly [string, string?]>> = {
  PAUSED: ["Check why dispatch is paused. Run `owlgate resume` when ready.", "owlgate status"],
  DIRTY_WORKTREE: ["Inspect the changes and commit or stash them before reviewing.", "git status"],
  WORKTREE_TAMPERED: ["Inspect HEAD and local changes. Review again on a stable, clean checkout.", "git status"],
  BASE_UNRESOLVABLE: ["Check the target branch and supply an existing commit with --base.", "git branch --all"],
  INVALID_TIMEOUT: ["Remove --timeout or specify a positive number of minutes.", "owlgate review --help"],
  POLICY_CONFIG_ERROR: ["Correct the policy errors and test the configuration.", "owlgate policy test"],
  L2_RULES_INVALID: ["Check the installed risk rules and restore a valid copy.", "owlgate policy test"],
  NO_AVAILABLE_MODEL: ["Check provider sign-in, available models and configured candidates. Inspect limits with `owlgate quotas`.", "owlgate doctor"],
  NO_ORCA_TERMINAL: ["Run inside an Orca terminal or chat session in this worktree and check the connection.", "owlgate doctor"],
  ORCA_DISPATCH_FAILED: ["Check the Orca connection and agent availability.", "owlgate doctor"],
  REVIEW_TIMEOUT: ["Check the last round and the reviewer terminal before retrying.", "owlgate status"],
  INVALID_CONCLUSION: ["Inspect the invalid reviewer response and the validation errors.", "owlgate status"],
  REVIEWER_QUESTION: ["Answer the question in the reviewer terminal.", "owlgate status"],
  ESCALATE_HUMAN: ["Ask a maintainer to review the change and the policy decision.", "owlgate why HEAD"],
  ARBITRATION_ESCALATE_HUMAN: ["Ask a maintainer to resolve the disputed findings.", "owlgate status"],
  MAX_ROUNDS_REACHED: ["Ask a maintainer to review the remaining findings.", "owlgate status"],
  RECURSIVE_GATE_BLOCKED: ["Return to the parent session. Review workers cannot start or skip reviews."],
  SKIP_REASON_REQUIRED: ["Run a normal review. A manual override requires explicit authorization and a reason.", "owlgate review --help"],
};

export function withSkipFooter(lines: readonly string[], recovery: string): string {
  return [...lines, `Next: ${recovery}`, "Manual override requires explicit authorization outside a worker.", SKIP_ESCAPE_COMMAND].join("\n") + "\n";
}

export function failReview(code: string, message: string, exitCode: number, details?: Record<string, unknown>, extraLines: readonly string[] = []) {
  const [recovery, command] = RECOVERY[code] ?? ["Check the repository and the Orca environment.", "owlgate doctor"];
  return {
    ...errorOutput("review", code, message, exitCode, command, { ...details, recovery, skipCommand: SKIP_ESCAPE_COMMAND }),
    plainText: withSkipFooter([`owlgate review [${code}]: ${message}`, ...extraLines], command ? `Run \`${command}\`. ${recovery}` : recovery),
  };
}

export function reviewProgress(write: ((line: string) => void) | undefined) {
  return (line: string) => {
    try { write?.(line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")); }
    catch { /* A detached terminal must not change the review result. */ }
  };
}

export function waitingProgress(write: (line: string) => void) {
  let lastUpdate = 0;
  return (elapsedMs: number, remainingMs: number) => {
    if (elapsedMs - lastUpdate < 30_000) return;
    lastUpdate = elapsedMs;
    write(`Waiting for reviewer · ${Math.floor(elapsedMs / 1000)}s elapsed · ${Math.ceil(remainingMs / 1000)}s until timeout`);
  };
}
