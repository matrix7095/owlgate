import { tryRunGit } from "../../adapters/git/index.js";
import { isObjectId, parsePushUpdates } from "../../kernel/git-output.js";
import type { ReviewGateInput } from "./gate.js";

/** Which commits a push contains, from the lines that Git gives to a pre-push hook. */
export type PushTarget = Pick<ReviewGateInput, "targetHeadSha" | "targetBaseSha" | "targetBranch" | "targetRemote" | "isNewRemoteRef"> & { readonly ref?: string };

// Git writes a missing ref as all zeros: 40 in SHA-1 repositories, 64 in SHA-256 ones.
const isMissing = (sha: string): boolean => /^0+$/.test(sha);

/** Without any line, the check is about the checkout. A string says why there is nothing to check. */
export function readPushTargets(repoRoot: string, stdinText: string | undefined, targetRemote: string | undefined): readonly PushTarget[] | "branch_deletion_only" | "non_commit_tags_only" {
  const updates = parsePushUpdates(stdinText ?? ""), pushed = updates.filter((u) => !isMissing(u.localSha)), commits = new Map<string, string>();
  if (updates.length === 0) return [{}];
  if (pushed.length === 0) return "branch_deletion_only";
  const commitOf = (sha: string): string | null => {
    const commit = commits.get(sha) ?? tryRunGit(repoRoot, ["rev-parse", "--verify", `${sha}^{commit}`]);
    // Only a full id always means the same object.
    if (commit && isObjectId(sha)) commits.set(sha, commit);
    return commit;
  };
  const targets = pushed.flatMap(({ localRef, localSha, remoteRef, remoteSha }): PushTarget[] => {
    const commit = commitOf(localSha), isNewRemoteRef = isMissing(remoteSha);
    if (!commit && localRef.startsWith("refs/tags/")) return [];
    return [{
      ref: remoteRef, targetHeadSha: commit ?? localSha, ...(localRef.startsWith("refs/heads/") ? { targetBranch: localRef.slice("refs/heads/".length) } : {}),
      ...(targetRemote ? { targetRemote } : {}), ...(isNewRemoteRef ? { isNewRemoteRef } : { targetBaseSha: commitOf(remoteSha) ?? remoteSha }),
    }];
  });
  return targets.length > 0 ? targets : "non_commit_tags_only";
}
