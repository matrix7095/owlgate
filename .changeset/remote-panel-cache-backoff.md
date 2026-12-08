---
"owlgate": patch
---

Keep the Orca plugin responsive on remote host switches by serving cached snapshots immediately with write-action protection and >1m stale red banners, deduplicating in-flight snapshots with 1m cooldown and exponential backoff up to 5m, deferring model catalog fetches to Settings, and preserving host/worktree caches on manual refresh.
