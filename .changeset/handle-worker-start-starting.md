---
"owlgate": patch
---

Handle Orca `worker-start` `state: "starting"` receipts as live workers across `review` and `oracle` runs, wait for agent readiness and completion (or stop cleanly on timeout), surface `blockedReason` in progress output, and recognize `workerState: "starting"` while polling.
