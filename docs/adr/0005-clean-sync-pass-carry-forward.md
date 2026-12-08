# ADR-0005: Whitespace-Sensitive Clean-Sync `PASS` Carry-Forward (Reactivating `INV-16`)

- **Status**: Accepted
- **Date**: 2026-12-08
- **Author**: matrix7095
- **Supersedes**: `INV-16` retirement row in ADR-0003

## Context

In ADR-0003 (`owlgate` v1.0.0), `INV-16` (`git patch-id --stable` attestation reuse) was retired alongside HMAC attestation tags. Every `owlgate review` and `owlgate check-push` required exact equality `last_reviewed_sha === HEAD`.

In multi-developer and multi-PR workflows, whenever `origin/main` advances with unrelated commits (such as releases or PRs touching disjoint files or non-overlapping lines), merging or rebasing `origin/main` into an already-`PASS`ed feature branch changes `HEAD` and forces repeated full multi-round Reviewer + Oracle cycles even when the branch's own source patch did not change.

Meanwhile, `git patch-id --stable` alone is unsuitable as a safety check because it strips all whitespace before hashing (making whitespace/indentation changes indistinguishable).

## Decision

Reactivate `INV-16` in v1 using **whitespace-sensitive normalized unified diff comparison** over v1 `cases` (`status === "pass"`) and platform `owlgate/review` commit statuses (still no attestation tags or HMAC signing):

1. **Strict fail-closed preconditions (`src/apps/shared/clean-sync.ts`, `src/kernel/roles.ts#canCarryForwardCleanSync`)**:
   - Lookup is strictly scoped to `(repo, branch)` (never `worktreePath` fallback) and requires the **latest** review case for that branch to be a genuine `status === "pass"` (never `skipped`, and never overriding a newer `block`, `human`, or `running` case).
   - Never carries forward when `risk.tier === "L2"` (`INV-02`/`INV-18`), when base resolution used the rolling `HEAD~1` fallback (`usedRollingParentFallback`), or when an explicit `--base`/`--pr` was supplied.
   - Base must not move backward: `isCommitAncestor(prevBase, newBase)` and `isCommitAncestor(newBase, headSha)` must both hold.
   - Non-generated source files must match 1:1 in path set, file mode, and status; text files must have byte-identical normalized diffs (stripping only `index ...` lines and `@@` line numbers while preserving every whitespace/indentation character); binary files must have identical `oldBlob` and `newBlob` hashes.
   - Generated artifacts (bundles, lockfiles, codegen) may differ only when `prevBase..newBase` (upstream) also modified the same artifact; generated-only PRs require exact raw blob equality.
   - All git/storage errors inside carry-forward are caught locally and fail closed (returning `null` -> normal review or `unreviewed_head` deny, never `error_pass_through`).
2. **Pre-push vs Forge status boundary**:
   - `evaluateLocalReviewGate` / `owlgate check-push` stay 100% local and synchronous (no network call before objects exist on the remote), allowing `git push` on a clean-sync match.
   - Running `owlgate review` after pushing (or before pushing on non-forge repos) records the carried-forward `pass` case with provenance (`carried_forward_from`, `carried_forward_from_sha`), preserves prior `overruled` findings for still-changed files, and writes `owlgate/review = success` (`carried forward from <sha7>`).
   - `owlgate review --force` disables both clean-sync carry-forward and same-SHA status-sync fast paths for an explicit full re-review.

## Accepted Risk & Trade-Offs

- **Semantic interaction with unrelated upstream changes**: If an upstream commit on `main` modifies a different file or non-overlapping lines in a way that breaks the branch semantically without changing the branch's patch, carry-forward does not re-run the AI Reviewer. Repository CI (`typecheck` and test suites on the merged commit) remains the primary safeguard against cross-file integration regressions, and `--force` provides an explicit full re-review opt-out.
