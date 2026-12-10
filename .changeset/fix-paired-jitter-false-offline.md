---
"owlgate": patch
---

Reduce false offline banners on high-latency paired hosts by raising `terminal read` timeout to 12s with bounded transient timeout retries, fast-failing exited sync terminals, sanitizing subprocess terminal error messages, lowering initial snapshot failure backoff from 60s to 10s, deduplicating and caching `v1.policyTest` for 30s with mutation/force invalidation, and widening paired empty-worktree preview timeout to 25s.
