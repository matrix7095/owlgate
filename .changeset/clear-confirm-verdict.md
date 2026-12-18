---
"owlgate": minor
---

**Breaking for `oracle.confirm_plans` users:** when Oracle approves a plan and plan confirmation is on, `owlgate oracle plan` now returns `CONFIRM` (exit 3) instead of `ASK_OWNER`, with `rawResult`, `recommendation`, `options` and `confirmLine`. `ASK_OWNER` now means only an Oracle owner question, and `askOwner.kind` is removed. `owlgate why` reports a waiting plan as `confirm`. A wait stored by an older version is not reused; the next run asks Oracle again. Workers finish without stating a verdict, and the output tells agents to ignore verdicts in Orca worker messages.
