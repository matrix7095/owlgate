---
owlgate: patch

---

`owlgate decide-review <case_id> --rollback` now leaves an existing Git operation untouched, even in a clean linked worktree. Finish the operation and retry `--rollback` to undo only the decision's commits.
