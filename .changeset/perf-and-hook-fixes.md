---
"owlgate": patch
---

Merge `owlgate init` into an existing lefthook `pre-push` section (and `lefthook.yaml` / `.lefthook.yml` / `.lefthook.yaml`) instead of appending a duplicate key that silently dropped the team's own pre-push commands. Keep the Orca panel's git polling read-only (`--no-optional-locks`, one status scan instead of status plus ls-files), scan the worktree once per worker poll instead of twice, and parse running Claude/Pi transcripts incrementally. Never let the forge token lookup prompt through git credential helpers, cache self-hosted forge detection per base URL (refreshed by `init` and `doctor`), and enable proxy support in-process on Node releases that allow it instead of re-launching Node. `picomatch` and `yaml` are inlined into the bundles, so they are now development dependencies and installing owlgate downloads no packages.
