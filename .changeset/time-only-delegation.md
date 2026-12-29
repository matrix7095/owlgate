---
"owlgate": major
---

Manual delegation now lasts until expiry or revocation. Use `owlgate presence delegate --for 4h --repo` to grant it. Pause, repository policy, protected operations and model quotas still apply.

Upgrade the CLI and plugin together. Retire `presence resting`, `--max-decisions` and `delegation.max_decisions_per_lease` in your scripts and settings. Older grants require an explicit new grant. Decision history is preserved. The shared status format is now version 2.
