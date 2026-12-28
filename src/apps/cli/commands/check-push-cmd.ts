import { resolveHeadSha } from "../../../adapters/git/index.js";
import { parsePushUpdates } from "../../../kernel/git-output.js";
import { findPushedReview } from "../../../usecases/push/after-push.js";
import { evaluateLocalReviewGate, type ReviewGateResult } from "../../../usecases/push/gate.js";
import { readPushTargets, type PushTarget } from "../../../usecases/push/targets.js";
import { tryResolveRepoRoot } from "../../../usecases/repo.js";
import { checkGateInitiationWithDb } from "../../../usecases/start-guard.js";
import { stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { errorOutput, okOutput, type CommandResult } from "../output.js";
import { SKIP_ESCAPE_COMMAND } from "./review-output.js";

interface PushReminder { readonly code: string; readonly message: string; readonly ref?: string; readonly headSha?: string; readonly nextCommand: string }

/** `owlgate check-push`, which the pre-push hook calls. It reminds and never stops the push. A reviewed commit gets its status once the push is through. */
export function handleCheckPush(args: ParsedArgs, ctx: CliRuntimeContext): CommandResult {
  const root = tryResolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  if (!root.ok) return errorOutput("check-push", "NOT_A_GIT_REPO", root.message, 2, "git status");
  const { repoRoot } = root, targets = readPushTargets(repoRoot, ctx.stdinText, args.positionals[1]?.trim() || undefined);
  if (typeof targets === "string") return okOutput("check-push", { allowed: true, reason: targets });

  // readPushTargets omits deletions, but their local tracking refs are stale evidence too.
  const advertisedRefs = new Map(parsePushUpdates(ctx.stdinText ?? "").map(update => [update.remoteRef, update.remoteSha]));
  const lines = new Set<string>(), reminders: PushReminder[] = [];
  let shown: ReviewGateResult | undefined;
  const judged: JudgedTarget[] = [];
  for (const target of targets) {
    const { ref } = target;
    const gate = evaluateLocalReviewGate({ repoRoot, event: "push", advertisedRefs, ...(ctx.v1DbPath ? { v1DbPath: ctx.v1DbPath } : {}), ...(ctx.env ? { env: ctx.env } : {}), ...target });
    judged.push({ target, gate });
    if (gate.notifyBody) lines.add(gate.notifyBody);
    // The result is about the first commit that needs a reminder, or else about the last one.
    if (reminders.length === 0) shown = gate;
    if (gate.decision === "allow" && gate.reason !== "policy_config_error") continue;
    const reminder = remind(repoRoot, gate);
    reminders.push({ ...reminder, ...(ref ? { ref } : {}) });
    lines.add(ref && reminder.code !== "POLICY_CONFIG_ERROR" ? `${reminder.message} (${ref})` : reminder.message);
  }
  publishLater(ctx, repoRoot, judged, args);
  const warnings = [...lines], { reason, headSha, carriedForwardFrom, carriedForwardFromSha, elapsedMs } = shown!;
  const ok = okOutput("check-push", {
    allowed: true, reason, ...(headSha ? { headSha } : {}), ...(carriedForwardFrom ? { carriedForwardFrom, carriedForwardFromSha } : {}), ...(reminders.length > 0 ? { reminders } : {}), elapsedMs,
  }, warnings);
  if (warnings.length === 0) return ok;
  return { ...ok, plainText: `${[...warnings, ...(reminders.length > 0 ? ["owlgate: Reminder only. This check does not stop the push."] : [])].join("\n")}\n` };
}

interface JudgedTarget { readonly target: PushTarget; readonly gate: ReviewGateResult }
/** An error here must not stop the push. The status can still be published by hand. */
function publishLater(ctx: CliRuntimeContext, repoRoot: string, judged: readonly JudgedTarget[], { positionals: [, remote, url] }: ParsedArgs): void {
  if (!ctx.startAfterPush) return;
  try {
    const pushed = judged.map(({ target, gate }) => findPushedReview(repoRoot, target, gate, remote?.trim(), url?.trim())).find((found) => found !== null);
    if (pushed && checkGateInitiationWithDb(ctx).allowed) ctx.startAfterPush(pushed);
  } catch {}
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
