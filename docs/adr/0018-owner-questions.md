# ADR-0018: Ask the owner with structured options

## Context

The plan gate could only approve or request revision. Unresolved blockers soft-land to advisory watchpoints at `oracle.plan_max_rounds`, so a scope-level objection could become an approval without an owner decision. A decide escalation carried one `rationale` line, which left the owner to reconstruct the options.

## Decision

`oracle plan` may return `ASK_OWNER` for five owner-level reasons: `scope_change`, `new_responsibility`, `user_cost`, `low_confidence` and `red_line`. It exits `3`, sets the case status to `human`, issues no `OwlGate-Plan` trailer and never soft-lands. The convergence freeze and the advisory rubric cap keep the result. A `## Owner decision` section that quotes the owner settles the question on the next run. Only a `REVISE` case is reused for later rounds; every run after `ASK_OWNER` dispatches a fresh full review. Finding-ID protection (reserved IDs, convergence downgrades, duplicate and acceptance checks) still applies to the findings an `ASK_OWNER` carries.

`ASK_OWNER` and a decide `ESCALATE_HUMAN` share additive optional fields: `ask_owner_reason`, `recommendation`, `owner_options[]` (`id`, `label`, `tradeoffs`, `reversible`), `if_no_decision` and `ledger`. Fields that decide authority are strict: option ids, the recommendation, the reason and reversibility. Analysis stays free text because formats age as models improve, while the authority boundary does not. Plan `ASK_OWNER` requires the fields; decide may omit them for compatibility, and its option ids must come from the options file. Arbitration does not use them.

The CLI exposes the fields as `data.askOwner` and prints numbered options. The agent asks the owner in the conversation that started the work. OwlGate adds no notification, session tracking or panel view; the existing `human` status already surfaces the case.

## Consequences

The schema widens an enum and adds optional properties; older consumers that switch on `data.result` see the new value only for new behavior. Recording owner choices for statistics is a separate change.
