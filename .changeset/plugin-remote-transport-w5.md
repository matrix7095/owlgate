---
"owlgate": patch
---

Batch paired-host workspace fallback root probes into a single remote round-trip, coalesce identical in-flight read-only remote commands with a per-environment write barrier, back off remote terminal read polling (`80 -> 150 -> 300 -> 600 -> 1000 ms`), abort pre-deactivation CLI subprocesses cleanly, and introduce typed `callHost<M>` Orca Host RPC helpers.
