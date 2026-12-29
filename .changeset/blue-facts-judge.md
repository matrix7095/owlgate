---
owlgate: patch

---

After a rollback, `owlgate decide-review <case_id> --accept` now reports that the decision was already rolled back. It preserves the original review time, and retrying `--rollback` skips compensation.
