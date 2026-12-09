---
"owlgate": patch
---

Reduce redundant multi-worktree rejections with deterministic Git/SQLite continuity:

- Use `git merge-tree --write-tree` (`evaluateMergeTreeCleanSync`, ADR-0006 / INV-16) for merge-based clean-sync `PASS` carry-forward so adjacent upstream context-line shifts (such as release version bumps) do not force full re-reviews while keeping whitespace, indentation, binary, conflict, and L2 checks fail-closed.
- Preserve `block` case continuity, upstream-excluded incremental deltas, and `overruled` arbitration history when `origin/main` advances, and restore prior `block` state on transient `dispatch_failed` / `timeout` errors.
- Scope post-`PASS` follow-up commits and partial-conflict merges to an incremental follow-up review with dedicated full-hunk instructions and out-of-scope convergence freeze.
- Preserve `review` and `oracle plan` continuity across Orca branch auto-renames via renamed-branch `worktreePath` lineage checks, return idempotent `APPROVE` with zero LLM calls on unchanged approved plans, and filter generated artifacts from `oracle arbitrate` diffs.
