---
"owlgate": patch
---

Speed up local Orca plugin snapshot refreshes by caching completed session transcript token counts, deduplicating layered policy reads, overlapping host and git diff I/O, coalescing persistence and workspace/agent refresh events, fixing `syncRemoteHosts` active-host clobbering, and disposing worker event subscriptions on deactivation.
