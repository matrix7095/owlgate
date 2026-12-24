import type { CliOutput } from "../../../contracts/index.js";
import { resolveHeadSha } from "../../../adapters/git/index.js";
import { evaluateLocalReviewGate, type ReviewGateResult } from "../../../usecases/push/gate.js";
import { readPushTargets } from "../../../usecases/push/targets.js";
import { tryResolveRepoRoot } from "../../../usecases/repo.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { SKIP_ESCAPE_COMMAND } from "./review-output.js";

/** The old path of `init` and `doctor`. It goes away with its last importer in src/. */
export { handleV1Doctor, handleV1Init } from "./setup-cmd.js";

interface PushReminder { readonly code: string; readonly message: string; readonly ref?: string; readonly headSha?: string; readonly nextCommand: string }

/** `owlgate check-push`, which the pre-push hook calls. It reminds and never stops the push. */
export function handleCheckPush(args: ParsedArgs, ctx: CliRuntimeContext): { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string } {
  const root = tryResolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  if (!root.ok) return errorOutput("check-push", "NOT_A_GIT_REPO", root.message, 2, "git status");
  const { repoRoot } = root, targets = readPushTargets(repoRoot, ctx.stdinText, args.positionals[1]?.trim() || undefined);
  if (typeof targets === "string") return okOutput("check-push", { allowed: true, reason: targets });

  const lines = new Set<string>(), reminders: PushReminder[] = [];
  let shown: ReviewGateResult | undefined;
  for (const { ref, ...target } of targets) {
    const gate = evaluateLocalReviewGate({ repoRoot, event: "push", ...(ctx.v1DbPath ? { v1DbPath: ctx.v1DbPath } : {}), ...(ctx.env ? { env: ctx.env } : {}), ...target });
    if (gate.notifyBody) lines.add(gate.notifyBody);
    // The result is about the first commit that needs a reminder, or else about the last one.
    if (reminders.length === 0) shown = gate;
    if (gate.decision === "allow" && gate.reason !== "policy_config_error") continue;
    const reminder = remind(repoRoot, gate);
    reminders.push({ ...reminder, ...(ref ? { ref } : {}) });
    lines.add(ref && reminder.code !== "POLICY_CONFIG_ERROR" ? `${reminder.message} (${ref})` : reminder.message);
  }
  const warnings = [...lines], { reason, headSha, carriedForwardFrom, carriedForwardFromSha, elapsedMs } = shown!;
  const ok = okOutput("check-push", {
    allowed: true, reason, ...(headSha ? { headSha } : {}), ...(carriedForwardFrom ? { carriedForwardFrom, carriedForwardFromSha } : {}), ...(reminders.length > 0 ? { reminders } : {}), elapsedMs,
  }, warnings);
  if (warnings.length === 0) return ok;
  return { ...ok, plainText: `${[...warnings, ...(reminders.length > 0 ? ["owlgate: Reminder only. This check does not stop the push."] : [])].join("\n")}\n` };
}

function remind(repoRoot: string, { reason, headSha, denyMessage, notifyBody }: ReviewGateResult): PushReminder {
  const head = headSha ? { headSha } : {};
  if (reason === "plan_owner") return { code: "SCOPE_OWNER_REQUIRED", message: denyMessage!, ...head, nextCommand: "owlgate why HEAD" };
  if (reason === "plan_required") return { code: "PLAN_REVIEW_REQUIRED", message: denyMessage!, ...head, nextCommand: "owlgate review" };
  if (reason === "policy_config_error") return { code: "POLICY_CONFIG_ERROR", message: denyMessage ?? notifyBody ?? "Invalid review policy.", ...head, nextCommand: "owlgate policy test" };
  if (headSha && headSha === readCheckedOutSha(repoRoot)) {
    const message = `owlgate: HEAD ${headSha.slice(0, 7)} has not passed Reviewer. Run \`owlgate review\`. Manual override only with explicit authorization: \`${SKIP_ESCAPE_COMMAND}\`.`;
    return { code: "UNREVIEWED_HEAD", ...head, nextCommand: "owlgate review", message };
  }
  const message = `owlgate: Verify the checkout with \`git rev-parse HEAD\`. Open the worktree for ${headSha ?? "the pushed commit"} before running \`owlgate review\`.`;
  return { code: "UNREVIEWED_HEAD", ...head, nextCommand: "git rev-parse HEAD", message };
}
function readCheckedOutSha(repoRoot: string): string | null {
  try { return resolveHeadSha(repoRoot); } catch { return null; }
}
