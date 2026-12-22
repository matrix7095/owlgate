# ADR-0020: Push checks remind and never block

- **Date**: 2026-12-22
- **Supersedes**: the blocking consequence of [ADR-0008](0008-remove-policy-enforce-toggle.md), and the enforcement row and `init` branch-protection step of [ADR-0003](0003-oracle-reviewer-policy-layer.md)

## Context

The project scope says OwlGate guides agents through reminders and evidence and does not impose hard enforcement through Git hooks, tool interception, required CI checks or branch protection. The code still did all four: the Orca `agent.tool.before` hook denied unreviewed pushes, `pre-push` aborted them, and `owlgate init` added `owlgate/review` to branch protection.

The owner was offered two options on 2026-12-22: keep blocking and correct the scope, or remind only, knowing that unreviewed commits can then be pushed. The owner chose reminders only.

## Decision

- `owlgate check-push` evaluates every pushed ref, prints one reminder per finding and exits 0. `data.reminders` carries `code`, `message`, `ref`, `headSha` and `nextCommand`. Usage and repository errors still exit 2.
- The Orca hook shows a notification for a missing review and lets the command run. Orca offers a plugin only "deny" or "continue", so the agent itself reads the reminder in the `git push` output.
- An agent's force push to `main` or `master` stays denied. This is a safety red line, not a review gate, so it no longer depends on the review record. The hook splits the shell line into commands, reads the arguments of each `git push` and checks the branch checked out where that push runs. The rule is code, so a branch policy cannot weaken it. Aliases, variables and scripts are not expanded.
- `owlgate init` no longer writes branch protection, and `ForgePort.requireStatus` is removed. Existing rules on a host are left as they are. An owner who wants a hard stop requires `owlgate/review` on the Git host.
- `owlgate doctor` still reads branch rules, but a missing requirement is not a warning. Rules it cannot read still are.

Review verdicts, exit codes of `owlgate review`, commit statuses, plan evidence, L2 escalation and `--skip` rules do not change.

## Consequences

An agent that ignores the reminder can push unreviewed code. `owlgate why HEAD`, the panel and the commit status still show that no review passed. Scripts that relied on exit 1 from `check-push`, or on `requiredStatusConfigured` and `manualSteps` from `init`, must read `data.reminders` or inspect the host instead, so this ships as a major release.
