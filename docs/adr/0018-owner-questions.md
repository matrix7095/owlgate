# ADR-0018: Ask the owner with structured options

> [ADR-0023](0023-verdicts-hold-under-one-scope.md) replaces how a confirmation binds to the plan and which cases a later round continues.

## Context

The plan gate could only approve or request revision. Unresolved blockers soft-land to advisory watchpoints at `oracle.plan_max_rounds`, so a scope-level objection could become an approval without an owner decision. A decide escalation carried one `rationale` line, which left the owner to reconstruct the options.

## Decision

`oracle plan` may return `ASK_OWNER` for five owner-level reasons: `scope_change`, `new_responsibility`, `user_cost`, `low_confidence` and `red_line`. It exits `3`, sets the case status to `human`, issues no `OwlGate-Plan` trailer and never soft-lands. The convergence freeze and the advisory rubric cap keep the result. A `## Owner decision` section that quotes the owner settles the question on the next run. Only a `REVISE` case is reused for later rounds; every run after `ASK_OWNER` dispatches a fresh full review. Finding-ID protection (reserved IDs, convergence downgrades, duplicate and acceptance checks) still applies to the findings an `ASK_OWNER` carries.

`ASK_OWNER` and a decide `ESCALATE_HUMAN` share additive optional fields: `ask_owner_reason`, `recommendation`, `owner_options[]` (`id`, `label`, `tradeoffs`, `reversible`), `if_no_decision` and `ledger`. Fields that decide authority are strict: option ids, the recommendation, the reason and reversibility. Analysis stays free text because formats age as models improve, while the authority boundary does not. Plan `ASK_OWNER` requires the fields; decide may omit them for compatibility, and its option ids must come from the options file. Arbitration does not use them.

The CLI exposes the fields as `data.askOwner` and prints numbered options. The agent asks the owner in the conversation that started the work. OwlGate adds no notification and no session tracking; the existing `human` status surfaces the case. The panel shows the question since 2026-12-25 (see below).

### Plan confirmation (2026-12-18)

`oracle.confirm_plans: true` (global or repository policy, default `false`) makes every plan that Oracle would approve, including a round-cap soft-land, return `CONFIRM` (see below) with fixed options `approve`, `revise` and `drop`. The decision is deterministic, not a model instruction. Only an `OwlGate-Confirm: <case>/r<round> approve` line with the owner's words under `## Owner decision` confirms; it binds to the pending case, round and the plan body without that section. The confirmed round is written as an ordinary approval, so `OwlGate-Plan` evidence works unchanged. An approval made while the switch was off never counts as confirmed: not for `oracle plan`, not as required evidence, not as an optional attachment and not for a PASS that rests on it. Turning the switch off again restores it. The switch is read again after Oracle answers. The latest `OwlGate-Confirm` record outside fenced code decides, so a later `revise` or `drop` withdraws an earlier approval. Re-running an unchanged plan that is still waiting repeats the pending question, findings included, without a new Oracle dispatch, so the owner always answers the case they saw. While the switch is on, the session-start and every turn-start reminder carry one line about it. Oracle-raised questions keep their previous behavior.

### `CONFIRM` result (2026-12-18, breaking)

The confirmation wait first reused `ASK_OWNER` with `askOwner.kind: "confirm_plan"`. One result then meant both "Oracle objects, the owner must choose" and "Oracle approved, the owner's switch holds the plan", and agents that also saw the Oracle worker's own "APPROVE" message could not tell which applied. The wait now returns its own result, `CONFIRM` (exit `3`), with `rawResult`, `recommendation`, `options` and `confirmLine`; `ASK_OWNER` again means only an Oracle owner question, and `askOwner.kind` is removed. A pending round is stored as `effective_result: "CONFIRM"` with `confirm_body_hash`; the `confirm_pending` and `owner_question_kind` flags are gone. No compatibility path is kept: a wait stored in the old format is not recognized, so the next run dispatches Oracle again for that plan. Case status stays `human`, so attention lists and the panel are unchanged; `owlgate why` reports `status: "confirm"`. Workers end `worker_done` without stating a verdict.

### The panel shows the question (2026-12-25)

The first version kept the panel out: it showed `human` and pointed to the original conversation. That left the owner with a red mark, no question and no option, and `owlgate why`, which the panel suggested, did not print them either. The question was stored all along.

A step that waits for the owner now carries `ownerQuestion` (`reason`, `recommendation`, `options[]`, `ifNoDecision`) in `owlgate status`. The panel puts it above the figures of the worktree, with one "Copy answer" button per option. `owlgate why <case>` prints the same question, and as data it has `question` and `askOwner`.

The panel only shows and copies. The answer still goes to the conversation in which the work started, where the agent records the owner's words under `## Owner decision`: the panel does not know that conversation, and an answer given in two places could differ. A button that writes the answer into the ledger or the plan was left out for that reason. The field is optional, so an older host keeps the old pointer, and an older panel ignores it. `CONFIRM` keeps its pointer, because its options are always the same three.

## Consequences

The schema widens an enum and adds optional properties; older consumers that switch on `data.result` see the new value only for new behavior. `CONFIRM` replaced `ASK_OWNER` for the confirmation wait; consumers of `oracle.confirm_plans` must handle the new result. Recording owner choices for statistics is a separate change.
