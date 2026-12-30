<!-- Look up OwlGate commands, preview policy and interpret exit codes. Tell a new review, a reused pass and a skipped review apart. -->

# CLI reference

[简体中文](./cli-zh.md) · [Overview](./index.md)

Look up one command at a time. A plan request or review can start an Orca session. Some commands change local state. Do not paste the whole table into a terminal.

```sh
owlgate --help
owlgate <command> --help
owlgate <command> <subcommand> --help
```

## Setup, plans and reviews

| Command or example | What it does |
| --- | --- |
| `owlgate version` | Check the installed CLI and protocol range. |
| `owlgate doctor --json` | Check Orca, scope, policy and reminders without writing to the project. |
| `owlgate policy test --explain` | Preview matched rules and candidates. No review is started. |
| `owlgate guidance status` | Check which agents have the operator skill and reminders. |
| `owlgate init` | Install the local push reminder after owner agreement. |
| `owlgate oracle plan <file>` | Assess the plan before coding. |
| `owlgate oracle decide <file>` | Compare eligible reversible choices within the current authorization. |
| `owlgate oracle arbitrate <case_id>` | Arbitrate disputed review findings individually. |
| `owlgate review --json` | Review the committed change from a clean worktree, or return an eligible prior result. |
| `owlgate dispute <case_id> <finding_id> --reason <text>` | Record a specific objection with evidence. |

### Status, delegation and maintenance

| Command or example | What it does |
| --- | --- |
| `owlgate why HEAD` | Look up the result and policy for this commit. Use a case ID to check current case state. |
| `owlgate status --all --attention` | Find recent worktrees needing attention. Check the selected host and visibility first. |
| `owlgate report --project --days 30 --json` | Read a project summary. Only use a ledger you may read in full. |
| `owlgate presence status` | Inspect effective delegation and any active grant. |
| `owlgate decide-review --help` | Inspect the options for reviewing a delegated choice. |
| `owlgate pause` | Pause new dispatches. Existing work may finish. |
| `owlgate resume` | Allow new dispatches again. |
| `owlgate check-push --stdin` | Local reminder entry for Git. The Git host controls required checks. |
| `owlgate config show` | Inspect settings before changing policy. |
| `owlgate badge status` | Inspect the worktree badge setting. |
| `owlgate quotas --json` | Read current subscription quotas from Orca. |
| `owlgate remind` | Experimental entry for non-blocking agent reminders. |
| `owlgate upgrade --check` | Check for an update to the paired CLI. |

<a id="unified-exit-codes"></a>

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Successful operation. Read the result because a skip can also exit zero. |
| `1` | `BLOCK`, `REVISE`, `NO_CHANGE` or an unknown top-level command. |
| `2` | A precondition, subcommand or argument failed validation. |
| `3` | A human decision is required. |
| `4` | No eligible model is available. |
| `5` | The worktree or commit changed during review. The round is invalid. |
| `10` | Internal or Orca dispatch error. |

<a id="progress-preconditions-and-recovery"></a>

## When something goes wrong

Read `error.code` and any `error.details.recovery` or `error.next_command`. For a block, inspect `data.findings` and `data.recovery`. A preview cannot stand in for a review. Only an explicit grant permits skipping a review.

[Read the answer](./agents.md#read-the-answer) · [Protocol and exit codes](https://github.com/matrix7095/owlgate/blob/main/docs/protocol.md#unified-cli-exit-codes)

## Detailed examples

<a id="preview-a-review"></a>

[Preview a review and interpret its JSON](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#preview-a-review)

<a id="reading-the-morning-report"></a>

[Read the morning report](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#reading-the-morning-report)

<a id="check-what-needs-attention"></a>

[Find work that needs you](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#check-what-needs-attention)

<a id="two-roles"></a>

[Choose a plan reviewer and a code reviewer](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#two-roles)

<a id="composable-rubrics"></a>

[Add project-specific review criteria](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#composable-rubrics)
