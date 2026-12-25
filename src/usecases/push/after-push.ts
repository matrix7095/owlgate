import { remoteIdentity, resolveHeadSha, resolveOriginUrl, tryRunGit } from "../../adapters/git/index.js";
import type { ForgePort } from "../../ports/forge.js";
import { openDesk } from "../desk.js";
import { resolveForgeSafe } from "../publish.js";
import { tryResolveRepoContext } from "../repo.js";
import { review } from "../review/review.js";
import type { RuntimeContext } from "../runtime.js";
import type { ReviewGateResult } from "./gate.js";
import type { PushTarget } from "./targets.js";

/** The forge takes no status for a commit that it does not have, so the PASS of a push can be published only after the push. The program calls itself with this flag to do so. */
export const AFTER_PUSH_FLAG = "--owlgate-after-push-v1", AFTER_PUSH_LIMIT_MS = 60_000;
const POLL_MS = 2_000;
/** More than the forge adapter needs for one publication with its own retries, so that the end of the process never cuts one off. */
const SEND_ROOM_MS = 20_000;

/** What is being pushed, fixed before the push runs. `origin` names host and repository and holds no password. */
export interface PushedReview { readonly repoRoot: string; readonly ref: string; readonly headSha: string; readonly origin: string }

/** Null unless this push brings the checked-out commit, with its reviewer PASS, to a branch of the repository that gets the status. Git passes `remote` and `url` to the hook; Lefthook does not. */
export function findPushedReview(repoRoot: string, { ref, targetHeadSha }: PushTarget, { isReviewerPass }: ReviewGateResult, remote: string | undefined, url: string | undefined): PushedReview | null {
  if (!isReviewerPass || remote !== "origin" || !url || !targetHeadSha || !ref?.startsWith("refs/heads/")) return null;
  const origin = remoteIdentity(url);
  return origin && origin === readOrigin(repoRoot) && resolveHeadSha(repoRoot) === targetHeadSha ? { repoRoot, ref, headSha: targetHeadSha, origin } : null;
}

const readOrigin = (repoRoot: string): string | null => remoteIdentity(resolveOriginUrl(repoRoot));
const readRemoteRef = (repoRoot: string, ref: string): string | null =>
  tryRunGit(repoRoot, ["ls-remote", "origin", ref])?.split("\n").map((line) => line.split("\t")).find(([, name]) => name === ref)?.[0] ?? null;

/** Waits until the remote branch is at the pushed commit, then publishes its PASS once, as `owlgate review --sync-only` does. A push that failed never gets there. */
export async function publishAfterPush(ctx: RuntimeContext, pushed: PushedReview, { pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); }), readRef = readRemoteRef } = {}): Promise<void> {
  const { repoRoot, ref, headSha, origin } = pushed, lastSendAt = Date.now() + AFTER_PUSH_LIMIT_MS - SEND_ROOM_MS;
  const mayGoOn = (): boolean => Date.now() < lastSendAt && readOrigin(repoRoot) === origin;
  do {
    await pause(POLL_MS);
    if (!mayGoOn()) return;
  } while (readRef(repoRoot, ref) !== headSha);

  const place = tryResolveRepoContext(repoRoot);
  if (!place.ok) return;
  // Asked again right before the one request: the checkout, the remote or the time may have moved on while the PASS was verified.
  const forge = async (): Promise<ForgePort> => {
    const real = await resolveForgeSafe(ctx, repoRoot);
    return {
      kind: real.kind, getPullRequest: (pr) => real.getPullRequest(pr),
      setCommitStatus: async (status) => status.sha === headSha && mayGoOn() ? real.setCommitStatus(status) : { ok: false, message: "The push is no longer current." },
    };
  };
  const desk = { ...openDesk(ctx, place, { isReadOnly: true, progress: () => {} }), forge };
  try { await review(desk, { isSyncOnly: true, isForced: false, base: undefined, pr: undefined, baseSource: "default", timeoutMinutes: undefined }); }
  finally { await desk.ledger.close(); }
}
