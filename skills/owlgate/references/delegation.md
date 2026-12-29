# Delegated decisions

Copy the [options](../examples/options.yaml) outside the worktree. Act only on a final `DECIDE` with a valid `data.option_id`. For `ask_human` or `ESCALATE_HUMAN` follow [owner decisions](owner.md).

Put the shared outcome and constraints in `context`. Compare at least two reversible choices under the same conditions. Put evidence and rollback in each `options[].description`. Declare the union of affected paths, commands and change types across all options. Never start or extend your own delegation.

Check presence first. The following are individual actions. Only the owner or an authorized caller may change presence. A running coding agent must explicitly ask Oracle for a decision.
```bash
owlgate presence status
owlgate presence resting --for 4h --repo
owlgate presence test-script
owlgate oracle decide <options.yaml>
owlgate decide-review --help
owlgate presence online
owlgate presence revoke [--repo]
```
- Delegation uses TTL- and quota-bounded leases (`delegation_leases`), optional global `delegation.quiet_window` + `delegation.script` (`online | resting | default`), and repo-level `delegation.enabled` / `delegation.allowed_paths`.
- Before dispatching Oracle, `paused` fails closed with exit `2` without writing ledger rows, and deterministic PEP blocks any L2 `affected_paths`, `commands`, or `change_types` (exit `3`). When `delegation.allowed_paths` is configured, options files MUST supply non-empty `affected_paths` (empty `affected_paths` fails closed with exit `3`). When effective presence is `online`, `oracle decide` never dispatches and returns exit `3` (`ask_human`).
- `owlgate presence online [--repo] [--for <dur> | --until <HH:MM>]` revokes active leases and sets a bounded online override when inside `quiet_window` or `script_resting`; `owlgate presence revoke [--repo]` revokes active leases only without overriding scheduled/script windows.
- When `resting`, Oracle chooses among `>= 2` reversible options and MUST supply `rollback_plan` / `compensation` (low confidence or L2 compensation commands automatically downgrade to `ESCALATE_HUMAN`).
- Include `OwlGate-Decision: <case_id>` as a Git trailer on each commit implementing the choice. Keep unrelated edits separate. The owner can inspect decisions with `owlgate report`.
