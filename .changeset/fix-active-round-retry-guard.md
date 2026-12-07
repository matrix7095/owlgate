---
"owlgate": patch
---

Prevent overlapping `owlgate submit --extended` runs from consuming an extended QA round while the preceding round is still active:

- Require the preceding round to have explicitly failed (`status = 'failed'` with no decision), been abandoned (exited local owner process or exceeded stale timeout), completed an unattested approval, or received an arbitration `EXTEND` verdict before `reserveReleaseQaRound` grants an extended round, rejecting live in-progress rounds with `ROUND_IN_PROGRESS`.
- Record a `failed` ledger event in `owlgate submit` when worker dispatch, settlement validation, or an unexpected error terminates a reserved release-QA run before settlement, and persist `repo`/`patch_id` on `settled` release-QA events so `owlgate submit` can resume attestation via reuse after a tag-write failure.
