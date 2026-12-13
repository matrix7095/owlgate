---
"@matrix7095/owlgate": patch
---

Make `owlgate guidance status` action hints CLI-neutral for `partial` and `paused_by_switch` states (keeping panel i18n keys independent), eliminate `src/kernel/` non-const type casts (`40 -> 1`), add `R-04` `assertNever` exhaustiveness on kernel union switches, and backward-compatibly narrow port/kernel literal fields (`RoundRecord.effort`, `DelegationDecisionRecord.confidence`, `OrcaWorkerReadResult.outcome`, `WorktreeBadgeLease.validWhileCaseStatus`, `ArbitrationFindingContext.severity`).
