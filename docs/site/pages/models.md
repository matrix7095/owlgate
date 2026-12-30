<!-- See how OwlGate selects a plan reviewer and a code reviewer in Orca, and how to check the actual selection for a case. -->

# Who reviews the change?

[简体中文](./models-zh.md) · [Overview](./index.md)

You choose the coding agent in Orca. In **Settings → Policy**, configure the candidates for Oracle and Reviewer. Oracle checks plans and can compare authorized options or arbitrate findings. Reviewer inspects commits and verifies fixes.

## Preview the candidates

```sh
owlgate policy test --explain
```

The policy, model availability, sign-in state and quota affect the choice. The reviewer runs separately and may use the same model family as the author. A preview shows candidates. It cannot prove which review ran.

## Check the actual selection

```sh
owlgate why HEAD
```

Look for the matched policy, selected model and any fallback. Use a case ID to inspect the current case if the latest answer differs from an older commit. Reused passes and skipped reviews need separate labels.

If no candidate is available, verify sign-in and quota before changing settings. Keep the owner’s model and effort settings unless they authorize a change.

[Check a commit](./review.md) · [CLI reference](./cli.md)
