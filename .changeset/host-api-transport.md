---
"owlgate": minor
---

Add Orca Host API in-process transport (`workspace.list` + `terminal.create`/`read`/`close` with `terminal:send` and `terminal:read` capabilities, unique nonce markers, and 2000-line truncation guard) as the primary paired-remote transport, with automatic fallback to the `orca` CLI subprocess path with 2000ms Happy Eyeballs `NODE_OPTIONS` timeout, non-redundant version probes, and smart model-catalog cache TTLs.
