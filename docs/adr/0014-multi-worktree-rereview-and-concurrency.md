# ADR-0014: Multi-Worktree Re-Review Reduction, Cross-Worktree Concurrency Control, and Feature-PR Bundle Decoupling

- **Status**: Accepted
- **Date**: 2026-12-13
- **Author**: matrix7095
- **Amends**: [ADR-0005](./0005-clean-sync-pass-carry-forward.md), [ADR-0006](./0006-merge-tree-clean-sync-and-worktree-continuity.md) (`INV-16`, `INV-18`)

## Context

Production ledger telemetry (`owlgate.v1.sqlite`, 341 reviewer cases / 517 rounds; 145 rounds on `matrix7095/owlgate` during the 2026-12-12–13 multi-worktree peak) showed that 40.3% of Reviewer LLM wall-clock time (108.4 / 268.9 min) and 66% of review records came from post-R1 repeat runs:

1. **Pure-additive test/doc merge conflicts**: Concurrent worktrees appending independent tests or docs at the same file boundary hit line-based `git merge-tree` conflicts and forced LLM re-reviews even when zero lines were modified (`0` blockers across all 17 post-ADR-0006 merge re-reviews).
2. **Skippable post-PASS deltas and empty diffs**: Docs-only conflicts on an already-`PASS`ed code branch triggered LLM review because `skip` rules ran only against the full `base..head` diff; branches already squash-merged into `main` triggered LLM review on a 0-file diff (`empty_current_diff`).
3. **Unrecognized codegen artifacts**: Built-in `isGeneratedArtifactPath` omitted common codegen filename suffixes (`.pb.go`, `_pb2.py`, `.g.dart`) and repositories had no opt-in policy key for custom generated directories.
4. **Carry-forward friction & noise**: `owlgate review` probed Orca models/quotas before checking `trySyncExisting` and spawned a fresh `rev-xxxx` case on every carry-forward sync.
5. **Cross-worktree concurrent burst timeouts**: Simultaneous reviews across parallel worktrees saturated a single agent (7 concurrent failures / 64.8 min wasted on Dec 12).
6. **Committed bundle conflict storm**: Rebuilding tracked `bin/owlgate.bundle.mjs` and `bin/owlgate-worker.bundle.mjs` on every feature PR guaranteed merge conflicts and prevented GitHub Merge Queue adoption.

## Decision

1. **Extend `INV-16` fail-closed clean-sync carry-forward across all repositories**:
   - **Precise codegen suffixes + L2-guarded `review.generated_paths`**: Extend built-in `isGeneratedArtifactPath` only with precise codegen filename suffixes (`.pb.go`, `_pb2.py`, `_pb2.pyi`, `.pb.ts`, `.g.dart`, `.freezed.dart`). Arbitrary directory globs (such as `**/generated/**` or `src/apps/plugin/i18n/generated/**`) are never built-in; they are opt-in via `review.generated_paths`. Adding or broadening `review.generated_paths` in policy is detected by `detectPolicyRelaxation` as `gate-relaxation` (`INV-18` L2). At runtime, `review.generated_paths` loads from the trusted base-ref policy (`loadPolicyForRef(repoRoot, baseSha)`, falling back to built-in suffixes only) and is threaded consistently to all callers (`kernel/policy.ts`, `kernel/roles.ts`, `kernel/rubric-precheck.ts`, `apps/shared/clean-sync.ts`, `apps/shared/review-gate.ts`, `apps/cli/commands/review-cmd.ts`, `apps/cli/commands/oracle-cmd.ts`).
   - **Pure-additive test/doc conflict proof (`isAdditiveConflictEligiblePath`, `isPureAdditiveDiff3Resolution`)**: Run `git -c merge.conflictStyle=diff3 merge-tree --write-tree`. Conflicted non-generated paths may carry forward only when every such path is a non-binary, unchanged-mode test or documentation file (`tests/**`, `**/*.test.*`, `**/*.spec.*`, `test_*.py`, `*_test.go`, `**/*.md`, `docs/**`), every diff3 conflict block has an empty base section (`||||||| ... =======` empty) and non-empty `ours`/`theirs`, every non-conflict line matches byte-for-byte, and every conflict resolves byte-for-byte to `ours + theirs` or `theirs + ours`. Any missing diff3 markers, non-empty base, modified/whitespace-altered line, or production-code conflict fails closed.
   - **Empty-diff short-circuit & path-only incremental policy-skip**: When `currRaw.length === 0` after syncing a previously `PASS`ed branch with valid ancestry, carry forward `PASS` (`clean_sync_empty_diff_landed`). When a post-`PASS` incremental delta (`riskTier !== "L2"`) matches a `paths` + `only: true` skip rule (rejecting `lines_changed`-only skip rules), carry forward `PASS` (`clean_sync_incremental_policy_skip`) in both `owlgate review` and `owlgate check-push`.
   - **Fast-path & case folding**: Run `trySyncExisting` before model/author probes and fold carry-forward rounds onto the existing `PASS` case (`round = prev.round + 1`, preserving `carried_forward_from` in round JSON for quality/activity metrics).
2. **Host-wide cross-worktree concurrency control (`review.max_concurrent_per_agent`, default `2`)**:
   - Count active fresh `running` cases per agent across both `reviewer` and `oracle` roles across all repositories sharing `owlgate.v1.sqlite` (scoped to the local host via `round-owner:*`, using the configured `timeout_minutes` liveness window).
   - Prefer idle candidates before busy candidates within each health/cross-family tier in `decide()` without weakening `cross_family` constraints; atomically reserve slots with `tryBeginRunningCaseWithSlot` (`BEGIN IMMEDIATE`) and wait with live progress + tamper checks when all eligible agents are at capacity.
3. **Decouple feature PRs from `bin/*.bundle.mjs` & enable `merge_group` CI**:
   - `pnpm run build` writes gitignored `dist/owlgate.mjs` and `dist/owlgate-worker.mjs`; `pnpm run build:shipped` (`node tools/build.ts --shipped`) updates tracked `bin/owlgate.bundle.mjs` and `bin/owlgate-worker.bundle.mjs` exclusively during `version-packages` / release builds (or manual local `orca plugin dev load`).
   - `.github/workflows/ci.yml` adds `merge_group` support and checks `bin/*.bundle.mjs` cleanliness on `changeset-release/main`, while `tools/release-window.ts` falls back to `--auto` when Merge Queue requires enqueueing.

## Accepted Risk & Trade-Offs

- **Pure-additive test/doc conflicts**: Two parallel tests appended at the same line could define duplicate helper names or fail compilation; repository CI (`typecheck` and test suite) deterministically catches these, while production code conflicts always fail closed to LLM review.
- **Untagged `main` lag on `bin/*.bundle.mjs`**: Between a feature PR merge and the rolling `Version Packages` PR (~20 min quiet window), committed `bin/*.bundle.mjs` on `main` lags behind `src/`; release tags (`vX.Y.Z`) remain 100% fresh via `version-packages:ci`, local CLI invocations prefer `dist/owlgate.mjs`, and `pnpm run build:shipped` refreshes local bundles on demand.
- **Default concurrency cap (`2` per agent)**: Serializes burst dispatches > 2 per agent on the same host (trading worst-case queue wait for eliminating multi-agent timeout cascades); users can tune `review.max_concurrent_per_agent` in policy.
