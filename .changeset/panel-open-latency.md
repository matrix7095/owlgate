---
"owlgate": minor
---

perf(plugin,cli): serve cached snapshots immediately with background refresh (SWR), consolidate snapshot fetches into a single `config show` roundtrip, run read-only `owlgate serve` commands concurrently with push `ledger.changed` events, add exponential SSH reconnect backoff and ControlMaster multiplexing on non-Windows hosts, persist paired-env caches with startup warmup, and gate only write buttons via `liveReady`
