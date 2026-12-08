---
"owlgate": patch
---

Deduplicate and streamline internal CLI, kernel, adapter, and plugin implementation modules while preserving behavior and reducing bundle sizes (`owlgate.bundle.mjs` -6.0%, `owlgate-worker.bundle.mjs` -8.2%), and avoid opening SQLite twice per hook evaluation in `review-gate.ts`.
