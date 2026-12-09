---
"owlgate": minor
---

Fix remote paired-host sync truncation, add `owlgate upgrade` CLI self-upgrade, and fix stale version badge / timestamp display:

- **Remote sync resilience**: add `owlgate status --compact` to trim redundant rows and bound historical pipeline payloads while preserving active/urgent worktrees and totals; switch paired terminal transport to gzip-compressed Base64 (`@@OG-BEGIN-GZB64`) with automatic paged temp-file reads (`@@OG-CHUNKED`) when outputs exceed safe terminal scrollback bounds; drain `process.stdout` before `process.exit()` to prevent pipe truncation; add per-call nonce and scrollback eviction tracking on `orca_subprocess`.
- **CLI self-upgrade**: add `owlgate upgrade [--version <x.y.z>] [--check] [--force] [--source auto|github|npm]` with SHA-256 verification, version self-check, downgrade protection, `.install.lock`, atomic swap/rollback, and embedded asset syncing; update remote plugin upgrades to invoke `owlgate upgrade --version <pluginVersion>` first with automatic fallback to offline bundled push for first-time/legacy/offline hosts.
- **Version & connection UI fixes**: recompute `cliUpdateAvailable` strictly from semver comparison in worker hydration/decoration and panel rendering so `vX → vX` and stale `版本过旧` badges never appear; surface `CLI 较新` when remote CLI is ahead of the plugin; align stale sync timestamp labels (`最后同步`) and channel telemetry (`最近通信`).
