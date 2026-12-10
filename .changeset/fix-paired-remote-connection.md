---
"owlgate": patch
---

Fix paired remote host connection stability and latency by compressing reused POSIX sync commands to single-line invocations (with SHA-256 verified chunked `--og-eval-b64` fallback and safe `@@OG-REINIT` recovery), isolating parallel `[owlgate · models]` probing behind a two-level priority queue, reusing worktree-alias scoped policy caches, and sweeping orphaned managed sync terminals.
