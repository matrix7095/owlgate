# ADR-0006: Merge-Tree Clean-Sync Proof Path & Renamed-Branch Worktree Continuity (Amending `ADR-0005` / `INV-16`)

- **Status**: Accepted
- **Date**: 2026-12-08
- **Author**: matrix7095
- **Amends**: [ADR-0005](./0005-clean-sync-pass-carry-forward.md) (`INV-16`)

## Context

In multi-worktree development, concurrent PR merges and rolling `Version Packages` releases frequently modify lines within 3 context lines of a feature branch's hunks (for example, bumping `DEFAULT_RELEASE_TAG` or adding an adjacent import). Under ADR-0005, `canCarryForwardCleanSync` compares `git diff -U3` text verbatim, so any shifted unchanged context line invalidates carry-forward even when Git auto-merges every non-generated file with zero conflicts and zero post-merge edits.

Separately, Orca creates worktrees on placeholder branch names (such as `matrix7095/<fish>`) and asynchronously renames them to topic slugs (`matrix7095/<slug>`). Strict `(repo, branch)` lookups lose prior review cases, clean-sync carry-forward eligibility, approved plan attachments, and Oracle plan round continuity immediately after the rename. Transient Round-1 dispatch errors (`status === "error"` with `last_reviewed_sha === null`) also shadowed earlier completed `pass` cases.

## Decision

Amend ADR-0005 and `INV-16` with two deterministic, fail-closed extensions while keeping `canCarryForwardCleanSync` intact for rebase syncs, generated-only PRs, and Git < 2.38 fallbacks:

1. **Second `INV-16` proof path — Git-native 3-way merge-tree equivalence (`src/adapters/git/index.ts#runMergeTreeWriteTree`, `src/kernel/roles.ts#evaluateMergeTreeCleanSync`, `src/apps/shared/clean-sync.ts`)**:
   - Applies only when all ADR-0005 preconditions hold (`risk.tier !== "L2"`, `!usedRollingParentFallback`, `!hasExplicitBase`, `latest.status === "pass"`, `isCommitAncestor(prevBase, newBase)`, `isCommitAncestor(newBase, headSha)`) AND merge-sync lineage holds:
     - `isCommitAncestor(lastReviewedSha, headSha)` is true;
     - plain `git merge-base <lastReviewedSha> <newBase>` equals `prevBase` (exact 3-way merge base).
   - Runs `git merge-tree --write-tree --name-only --no-messages -z <lastReviewedSha> <newBase>` (in-memory 3-way merge; zero working-tree changes) and diffs the resulting tree against `headSha` via `git diff --raw -z --no-renames --no-ext-diff <mergedTree> <headSha>`.
   - Carries forward `PASS` iff:
     - `currRaw` is non-empty and both `prevRaw` and `currRaw` contain at least one non-generated file (generated-only PRs still require exact blob equality via `canCarryForwardCleanSync`);
     - every path reported as conflicted by `merge-tree` satisfies `isGeneratedArtifactPath`;
     - `postMergeDiffRaw` contains **zero** non-generated entries (byte-exact tree equivalence including whitespace, indentation, file mode, and binary blobs);
     - every generated artifact changed/added/removed relative to `prevRaw` or `mergedTree` appears in `upstreamRaw` (`prevBase..newBase`).
   - If `merge-tree` succeeds and proves a non-generated conflict or post-merge source edit, carry-forward fails closed immediately (no permissive fallback). If `merge-tree` is unavailable or returns an error exit code, execution falls back to `canCarryForwardCleanSync`.

2. **Constrained renamed-branch `worktreePath` fallback (`src/apps/shared/clean-sync.ts#isRenamedWorktreeLineage`, `findEffectiveLatestReviewCase`)**:
   - Primary lookup remains `(repo, branch)` (skipping only never-started transient dispatch failures where `status === "error" && lastReviewedSha === null`; any newer `block`, `human`, `running`, or `tampered` case still fails closed).
   - When `(repo, branch)` returns no effective case, lookup may fall back to `(repo, worktreePath)` **only if** the candidate satisfies `isRenamedWorktreeLineage`:
     - `candidate.branch` is non-empty and not `"HEAD"`;
     - `git show-ref --verify --quiet refs/heads/<candidate.branch>` fails (confirming the prior branch ref was renamed away rather than still existing as a sibling branch in a reused worktree);
     - `candidate.lastReviewedSha` is non-null and `isCommitAncestor(candidate.lastReviewedSha, headSha)` holds.
   - The same `isRenamedWorktreeLineage` guard applies consistently across review lookup, clean-sync / pre-push gate, `approvedPlan` attachment, `oracle plan` case lookup, and `collectBranchOverruledContext`.

## Accepted Risk & Trade-Offs

- **Auto-merged adjacent upstream hunks**: When an upstream commit on `main` modifies lines within 3 context lines of a reviewed hunk and Git 3-way merge resolves both sides cleanly without conflict, the merge-tree proof path carries forward `PASS` without re-running the AI Reviewer on the auto-merged interaction. Repository CI (`typecheck` and test suites on the merged commit) remains the safeguard against semantic integration regressions, and `owlgate review --force` remains the explicit full re-review opt-out.
- **Unreferenced tree objects from `merge-tree --write-tree`**: Each merge-sync check writes a small loose tree object into `.git/objects` (reclaimed by standard `git gc`) without touching `HEAD` or the working tree; in read-only object stores `merge-tree` fails and falls back cleanly to `canCarryForwardCleanSync`.
