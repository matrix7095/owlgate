---
"owlgate": patch
---

Improve OwlGate panel findings summary to separate blockers from advisory notes and remove the sibling worktrees block from the `worktree` tab:

- **Blocker-first KPI & summaries**: add optional `blockers`, `blockersResolved`, `blockersOpen`, and `advisories` counts to `PipelineTotals` (with automatic fallback for older remote CLIs) and treat soft-landed `APPROVE` plan items as advisory rather than open blockers. Display 4 clear states in the `问题` KPI cell (`剩 N` / `剩 N · 修 M`, `修 M`, `无阻断 · K 建议`, and `无` / `—`), tag open advisory notes on approved/passed steps as `参考`, and align Project/Host inline summaries to blocker counts.
- **Cleaner `worktree` tab**: remove the redundant `同项目其他 worktree` section from the `worktree` scope (available in the `项目` tab).
