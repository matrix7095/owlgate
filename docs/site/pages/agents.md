<!-- Choose the right procedure for research, setup or delivery. Check plan results and commit verdicts before taking the next action. -->

# For agents

[简体中文](./agents-zh.md) · [Overview](./index.md)

Start with the authority granted in the original task. Research, project setup and delivery are separate permissions.

| What you were asked to do | Start here | Where to stop |
| --- | --- | --- |
| Investigate without making changes | [Read-only research](./index.md#explore) | Return evidence privately. |
| Connect a repository | [Set up a project](./setup.md) | Wait for the owner before writing. |
| Handle a request, defect or new idea | [Improve a project](./improve.md) | Respect the delivery limit, even after a pass. |
| Pick up work from GitHub Issues | [Scheduled Orca bot example](./improve.md#scheduled-handoff) | Check permission and existing work before claiming a task. |
| Check a proposal or commit | [Plan review](./plan.md) or [Code review](./review.md) | Act on the actual result. |
| Resolve a tie between reversible choices | [Delegation](./overnight.md) | Act only on an authorized decision. |

Read the [agent workflow](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md) for the full procedure. Use the [operator skill](https://github.com/matrix7095/owlgate/blob/main/skills/owlgate/SKILL.md) in a project. For work on OwlGate itself see [AGENTS.md](https://github.com/matrix7095/owlgate/blob/main/AGENTS.md#project-scope).

## Leave these to the owner

Changing direction, taking on permanent duties, granting permission or making an irreversible choice needs an owner. Use any existing answer only for its stated object, action and period. When no approval is available, leave the affected action pending.

## Start with a preview

```sh
owlgate version
owlgate doctor --json
owlgate policy test --explain --json
```

Read `data.scope` in the diagnostic output, then `data.action`, `data.ruleIndex` and `data.explanation` in the preview. If asked only for a preview, stop here. See the [workflow guide](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#read-the-answer) and [CLI reference](./cli.md).

## Read the answer

Inspect `data.result` for a plan, `data.verdict` for a commit and `error.code` for an error. A process exit code alone cannot tell you what happened.

| Answer | What to do |
| --- | --- |
| `APPROVE` | Implement the approved plan. Keep `data.commitTrailer`. The commit still needs review. |
| `REVISE` | Address only the named blockers and resubmit the same file. |
| `NO_CHANGE` | Stop. Give `data.summary` and `data.revisitWhen`. Do not reword and resubmit. |
| `ASK_OWNER` | Pause the affected action. Check existing answers first. Show every open option in `data.askOwner`. |
| `CONFIRM` | Show this plan, its watchpoints and `data.options`. Wait for the owner’s approval of this version. |
| `PASS` | Match `data.headSha` to your commit. Check what you may do next. |
| `BLOCK` | Fix the findings, test, commit and request review again. |
| `data.status: skipped` | Report the skip. No agent reviewed the commit in this round. |
| `SCOPE_OWNER_REQUIRED` | Stop the affected action and obtain the owner’s words on scope or policy. |
