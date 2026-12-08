---
"owlgate": patch
---

Optimize OwlGate plugin remote paired-host performance and fix Host API `runtimeId` matching:
- Backfill `runtimeId` from `orca-environments.json` / `orca environment list` into discovered paired hosts and match `runtime:<runtimeId>` in both `resolvePairedEnvViaHostApi` and `canonicalizeWorkspaceHost` (fixing 100% Host API fallback and remote workspace misclassification as `local`).
- Add a 60s TTL cache for Host API `workspace.list` lookups and persistent Host API terminal reuse via `terminal.sendText` (with confirmed handle-gone recreate, mutating command no-replay protection, `rate_limited` backoff, scrollback truncation retry, and 1.2s deactivate shutdown budget).
- Cache resolved Node >= 24 binary paths (`_OG_N` / `$script:_ogN`) inside reused remote shells and tune Host API read polling (`40ms -> 80ms -> 120ms -> 200ms`).
- Include optional `globalPolicy` in `owlgate status --all --include-policy`, consume it in the worker/panel to eliminate redundant `config show` RPCs on host switch and global saves, persist snapshot/model caches in `orca.storage`, and prevent model probes from blocking host-switch snapshots.
- Unwrap macOS `Orca.app` CLI symlinks directly to the bundled Node helper with `--dns-result-order=ipv4first` and Happy Eyeballs timeout flags.
