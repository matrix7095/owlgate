---
"owlgate": patch
---

Fail fast on CLI preconditions before opening SQLite or probing Orca models, add live Oracle progress feedback, and unify recovery hints:

- Validate `--timeout` (`INVALID_TIMEOUT`, exit `2`), `--skip` arguments, missing files, and Orca session context (`NO_ORCA_TERMINAL`, exit `2`) in `review` and `oracle` before creating/mutating the SQLite ledger or probing Forge/Orca models, while still allowing `already_passed` and `carried_forward` `review` status syncs outside an Orca terminal.
- Return `NOT_A_GIT_REPO` (exit `2`) with `--repo-root <dir>` guidance for `oracle`, `dispute`, `init`, `doctor`, and `check-push` outside a Git checkout (and include `--repo-root <dir>` guidance on `review`'s `COMMAND_ERROR` envelope).
- Stream `[owlgate] ...` stage lines and 30-second `Waiting for Oracle` heartbeats to `stderr` during interactive `oracle plan`, `oracle decide`, and `oracle arbitrate` runs (suppressed for `--json` and non-TTY callers), attach `next_command` and `details.recovery` to Oracle/dispute errors, and probe `listAvailableModels` across installed agents in parallel.
