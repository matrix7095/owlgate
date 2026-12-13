---
"owlgate": patch
---

Extract shared delegation, guidance, and worktree badge operations into `src/apps/shared/` so `bin/owlgate-worker.bundle.mjs` ships with zero leaked `src/apps/cli/` code.
