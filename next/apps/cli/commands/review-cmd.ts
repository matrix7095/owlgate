import type { ForgePort } from "../../../ports/forge.js";
import { openDesk } from "../../../usecases/desk.js";
import { resolveForgeSafe } from "../../../usecases/publish.js";
import { tryResolveRepoContext } from "../../../usecases/repo.js";
import type { ReviewRequest } from "../../../usecases/review/basis.js";
import { skipReview } from "../../../usecases/review/instant.js";
import { refuseReview } from "../../../usecases/review/refusal.js";
import { review } from "../../../usecases/review/review.js";
import { checkGateInitiationWithDb } from "../../../usecases/start-guard.js";
import { boolFlag, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { parseTimeoutFlag } from "./review-helpers.js";
import { failReview, reviewProgress, showReviewRefusal } from "./review-output.js";
import { showReview, type ReviewCommandResult } from "./review-result-output.js";

export type { ReviewCommandResult } from "./review-result-output.js";

/** `owlgate review`. */
export async function handleReview(args: ParsedArgs, ctx: CliRuntimeContext): Promise<ReviewCommandResult> {
  const { flags } = args, progress = reviewProgress(args.json ? undefined : (ctx.progress ?? ctx.reviewProgress));
  progress("Checking review prerequisites");
  const gate = checkGateInitiationWithDb(ctx), timeout = parseTimeoutFlag(flags.get("timeout")), isSyncOnly = boolFlag(flags, "sync-only"), isSkip = boolFlag(flags, "skip"), reason = stringFlag(flags, "reason")?.trim();
  if (!gate.allowed) return failReview("RECURSIVE_GATE_BLOCKED", gate.reason, 2);
  if (!timeout.ok) return failReview("INVALID_TIMEOUT", timeout.message, 2);
  if (flags.has("sync-only") && !isPlainSync(args)) return showReviewRefusal(refuseReview("INVALID_ARGUMENT", "Use --sync-only with at most one of --base or --pr and without --skip, --reason or --force."));
  if (isSkip && !reason) return failReview("SKIP_REASON_REQUIRED", "`owlgate review --skip` requires non-empty `--reason <text>`.", 2);
  const place = tryResolveRepoContext(stringFlag(flags, "repo-root") ?? ctx.cwd);
  if (!place.ok) return failReview("COMMAND_ERROR", place.message, 10);

  let forge: Promise<ForgePort> | undefined;
  const desk = { ...openDesk(ctx, place, { namedAuthor: stringFlag(flags, "from"), isReadOnly: isSyncOnly, progress }), forge: () => (forge ??= resolveForgeSafe(ctx, place.repoRoot)) };
  try { return showReview(isSkip && reason ? await skipReview(desk, reason) : await review(desk, readRequest(args, timeout.minutes))); }
  finally { await desk.ledger.close(); }
}

/** `--sync-only` starts nothing, so an option that asks for a review contradicts it. */
function isPlainSync({ flags }: ParsedArgs): boolean {
  const isAsked = ["skip", "force", "reason"].some((name) => flags.has(name)) || (flags.has("pr") && flags.has("base")), hasEmpty = ["base", "pr"].some((name) => flags.has(name) && !stringFlag(flags, name)?.trim());
  return boolFlag(flags, "sync-only") && !isAsked && !hasEmpty;
}

function readRequest({ flags }: ParsedArgs, timeoutMinutes: number | undefined): ReviewRequest {
  const pr = stringFlag(flags, "pr");
  return { isSyncOnly: boolFlag(flags, "sync-only"), isForced: boolFlag(flags, "force"), base: stringFlag(flags, "base"), pr, baseSource: flags.has("base") ? "explicit" : pr ? "pr" : "default", timeoutMinutes };
}
