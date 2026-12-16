---
"owlgate": patch
---

Separate strictly superseded retry errors out of `owlgate report` `attention` into `supersededErrors` with `errorSummary` totals, and persist `base_sha` on completed review rounds so later clean-sync carry-forward updates keep round-level recovery evidence intact.
