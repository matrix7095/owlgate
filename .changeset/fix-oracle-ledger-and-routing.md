---
"owlgate": patch
---

Fix Oracle and arbitration visibility, model role fallback, and extended round enforcement:

- Emit `run_created` (and failure events on errors) for `decision` and `plan-review` runs, and project `escalated` and top-level `events.decision` into the `runs` table so Oracle decisions, plan reviews, and arbitration verdicts appear accurately in `owlgate status` and the Orca panel.
- Persist `decision` in arbitration settlement payloads and display `EXTEND` (`延长复审`), `Arbitrator` / `Planner` active roles, and `ARBITRATION` escalation tiers in the cockpit snapshot.
- Fall back `arbitrator` to the configured `oracle` role and `planner` / `ketchup` to `oracle` -> `reviewer` in detailed model mode.
- Require a ledger arbitration `EXTEND` verdict for the current round before `owlgate submit --extended` unlocks an extended QA round beyond `maxQaRounds`.
