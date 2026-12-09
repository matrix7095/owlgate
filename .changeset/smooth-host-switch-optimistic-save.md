---
"owlgate": patch
---

Make plugin config saves optimistic and non-blocking, eliminate connecting flashes and form locks on cached host/worktree switches, add cross-layer-safe `(hostId, scopeKey)` policy caching with persistence, and cache/dedupe remote `v1.guidance.status` queries.
