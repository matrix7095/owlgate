---
"owlgate": patch
---

A plan approval or a review PASS is no longer reused after the project scope on the default branch changes. `owlgate oracle plan`, `owlgate review`, `--sync-only`, the push check and arbitration all compare the scope that was judged with the scope in force, and judge the work again when they differ. Unrelated commits on the default branch still reuse earlier results. Reworking a plan keeps its round count only while it is the same plan: a new goal under the same heading gets a full first review, and a new blocker is no longer turned into an approval at the round limit. A plan confirmation now needs the exact waiting plan with one answer appended, so an edited deadline or object no longer passes. Oracle questions and unusable answers in a later round stay visible in `owlgate status --attention`, and an invalid scope is reported with its reason.
