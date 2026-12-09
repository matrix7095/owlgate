---
"owlgate": minor
---

Redesign the Orca plugin panel into a worktree-centric gate pipeline timeline and fix paired remote host session jumping:

- **Worktree pipeline timeline**: Replace the separate Reviewer and Oracle tabs with a unified reverse-chronological gate timeline (`worktree | 项目 | 机器`), inline single-step expansion, finding lifecycle tracking, and a worktree Git diff summary line (`+added -deleted`).
- **Legacy remote CLI fallback & token deduplication**: Emit `pipelines` and `worktreeDiff` in local snapshots and `owlgate status --all` while keeping `reviewers` and `oracles` for compatibility; automatically fall back to simplified pipelines on older remote CLIs. Deduplicate per-transcript-file token counts across rounds in `resolveCaseRoundTokens` so shared-session rounds are not double-counted.
- **Compact Settings behind top-bar gear (`⚙`)**: Move Policy and Host/System settings under the header gear button with neutral active segments, compact system cards, repo-vs-global scope toggle, and automatic migration of persisted tab/scope atoms.
- **Paired remote host jump fix**: Fall back to `orca terminal switch` / `create` / `worktree activate --environment <envName>` when desktop `workspace.list` lacks a remote worktree ID, skipping `[owlgate ...]` sync terminals.
