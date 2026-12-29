---
owlgate: patch

---

Retrying `owlgate decide-review <case_id> --rollback` after a failed ledger write now preserves later independent commits. OwlGate records a verified earlier Git rollback without running it again. If it cannot verify the result, it asks you to inspect the worktree before confirming.
