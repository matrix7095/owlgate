---
"owlgate": minor
---

`owlgate oracle plan` can now answer `NO_CHANGE` (exit 1) for a plan that is not worth doing. The answer gives the reason and the condition for looking again, and no commit trailer. Resubmitting the same plan under the same conditions returns the stored answer without a new Oracle run. When an earlier stop is linked to a plan, Oracle sees its reason, and an approval must say what changed. `status`, `why` and `report` show stopped plans. Tools that read exit code 1 as "revise" must read `data.result` instead.
