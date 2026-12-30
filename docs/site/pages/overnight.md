<!-- Give a running agent a way to resolve a tie between reversible choices. Set a scope and duration and keep product decisions with the owner. -->

# Delegate a reversible choice

[简体中文](./overnight-zh.md) · [Overview](./index.md)

Delegation helps an agent that is already working. It does not start a coding session. Use it when two permitted, reversible approaches remain tied after comparing evidence. Reuse an existing solution when it already meets the need.

## Choose a limit

In the sidebar, you could choose **Delegate → 8h → Current repo only → Start delegation**. A manual grant lasts until expiry or revocation. New responsibilities, product direction, high-risk actions and broader permissions stay with the owner.

To inspect the current state, run the diagnostic below.

```sh
owlgate presence status
```

An expired manual grant can give way to other configured availability rules. Check the effective state before relying on it. When upgrading from an older grant with a decision limit, check for `lease_requires_renewal`.

## When the choice comes up

Adapt [options.yaml](../../../skills/owlgate/examples/options.yaml) to the decision you face.

In the options file, give the shared outcome, constraints, affected paths and commands, evidence and a way to roll back each option. This command can start an Oracle session. Use your own file in the active session.

```sh
owlgate oracle decide ./options.yaml --json
```

Continue only with exit `0`, `data.result` equal to `DECIDE` and a submitted `data.option_id`. Record the choice and its rollback. On `ask_human` or `ESCALATE_HUMAN` keep the action pending. Never turn a one-time decision into a standing permission.

<a id="why-a-choice"></a>

## What did it decide last night?

Use the exact ID from the morning report in `owlgate why <decision-id>`. For settled decisions with a record, you can see the choice, the reason, its review status and any recorded way to undo it. You can step in at any time.

[Read the answer](./agents.md#read-the-answer) · [Check the record](./report.md)
