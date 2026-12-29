# Delegated decisions

<!-- owlgate:delegation -->
Make routine choices. If authorized reversible options tie, run `owlgate oracle decide <file>` before asking.

Check the owner's instructions and the available evidence. Use the better approach within your authority. Missing evidence does not establish a tie. Leave product direction, missing permissions, protected actions and any decision the owner reserved to the owner.

For a tie, copy the [options](../examples/options.yaml) outside the worktree. Put the shared outcome and constraints in `context`. Compare at least two reversible choices under the same conditions. Put evidence and rollback in each `options[].description`. Declare the union of affected paths, commands and change types across all options.

Run `owlgate oracle decide <file> --json` when the choice arises. It checks current authority before dispatch. Act only within that authority on exit `0` with a final `data.result` of `DECIDE` and a `data.option_id` from the submitted options. Otherwise stop the affected action. For `ask_human` or `ESCALATE_HUMAN` follow [owner decisions](owner.md).

Include `OwlGate-Decision: <case_id>` as a Git trailer on each commit implementing the choice. Keep unrelated edits separate. The owner can inspect decisions with `owlgate report`.

## Diagnostics and owner controls

Use `owlgate presence status` for diagnostics only. These commands are separate actions. Only the owner or an authorized caller may change presence. Never start or extend your own delegation.

```bash
owlgate presence status
owlgate presence delegate --for 4h --repo
owlgate presence test-script
owlgate decide-review --help
owlgate presence online
owlgate presence revoke [--repo]
```
- Delegation uses revocable, time-limited grants (`delegation_leases`), optional global `delegation.quiet_window` + `delegation.script` (`online | resting | default`), and repo-level `delegation.enabled` / `delegation.allowed_paths`.
- Before dispatching Oracle, `paused` fails closed with exit `2` without writing ledger rows, and deterministic PEP blocks any L2 `affected_paths`, `commands`, or `change_types` (exit `3`). When `delegation.allowed_paths` is configured, options files MUST supply non-empty `affected_paths` (empty `affected_paths` fails closed with exit `3`). For an otherwise eligible choice while online, `oracle decide` returns `ask_human` (exit `3`) without dispatch.
- `owlgate presence online [--repo] [--for <dur> | --until <HH:MM>]` revokes active leases and sets a bounded online override when inside `quiet_window` or `script_resting`; `owlgate presence revoke [--repo]` revokes active leases only without overriding scheduled/script windows.
- When `resting`, Oracle chooses among `>= 2` reversible options and MUST supply `rollback_plan` / `compensation` (low confidence or L2 compensation commands automatically downgrade to `ESCALATE_HUMAN`).
