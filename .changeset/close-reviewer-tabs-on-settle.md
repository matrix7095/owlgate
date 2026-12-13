---
"owlgate": patch
---

Close reviewer tabs when a review round settles. `BLOCK` and arbitration results now release the reviewer like `PASS`; the next round starts a fresh reviewer with re-review context. `--skip`, policy skip/human, and later rounds release every earlier dispatch of the case, so no tab stays retained after the user closes one by hand. An interrupted run stops and releases its worker. The coordinator consumes its own completion mail before Orca wakes the author terminal. Badge leases of deleted worktrees are cleared. Case artifacts follow `OWLGATE_STATE_DIR` or the database directory passed in-process. The plugin closes idle `[owlgate · sync]`/`[owlgate · models]` tabs after 5 minutes and sweeps finished `[owlgate · install]` tabs.
