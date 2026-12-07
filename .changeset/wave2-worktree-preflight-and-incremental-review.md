---
"owlgate": patch
---

Improve preflight reliability in linked worktrees, merge-base accuracy, and post-approval review speed:

- Inherit the primary checkout's `.owlgate/config.json` in Git linked worktrees when no worktree-local override exists (with strict linked-worktree `commondir` guards excluding submodules and bare repos), restoring configured `preflight.commands` and setup settings inside Orca worktrees.
- Update `getMergeBase` to compare local `<defaultBranch>` against `refs/remotes/origin/<defaultBranch>` and select the fresher merge-base (preferring origin on divergence), preventing stale local `main` refs from pulling already-merged PRs into review diffs.
- Route post-approval docs-, comment-, or test-only increments on the same `(repo, branch, baseSha)` through a settled incremental `diff_review` scoped to `approvedHead..head`, preserving `INV-01`, `INV-02`, and `INV-16`.
- Add deterministic GitHub Actions workflow guard `npm run check:workflows` (`R-17`) verifying 40-hex SHA pins, referenced `package.json`/`tools/` scripts, and `run:` event-interpolation safety.
