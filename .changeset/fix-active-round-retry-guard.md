---
"owlgate": patch
---

Prevent overlapping `owlgate submit --extended` runs from consuming an extended QA round while the preceding round is still active:

- Require the preceding round to have explicitly failed (`status = 'failed'` with no decision) or received an arbitration `EXTEND` verdict before `reserveReleaseQaRound` grants an extended round, rejecting in-progress rounds with `ROUND_IN_PROGRESS`.
- Record a `failed` ledger event in `owlgate submit` when worker dispatch, settlement validation, or an unexpected error terminates a reserved release-QA run before settlement.
