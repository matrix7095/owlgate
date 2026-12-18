---
"owlgate": patch
---

With plan confirmation on, `owlgate oracle plan` and `owlgate why` now name Oracle's own verdict next to the owner wait (for example `ASK_OWNER (Oracle APPROVE, waiting for the owner's plan confirmation, …)`), `oracle plan` reports `pendingConfirmation` and `rawResult` on both the first run and re-runs, and tell the agent to ignore verdicts in Orca worker messages. Workers now finish without stating a verdict.
