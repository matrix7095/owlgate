---
"owlgate": patch
---

Preserve per-agent CLI model catalog cache across retryable and renewal-due discovery failures (such as `Claude login renewal is due`), surface unavailable model catalog skip reasons alongside quota skip notes in selection output and ledger reasons, and classify direct renewal-due catalog warnings as `stale_token` in the settings panel.
