# Plan review, code review and overnight delegation in Orca

[简体中文](./agent-workflow.zh-CN.md) · [Setup](../../README.md#quick-start) · [Operator skill](../../skills/owlgate/SKILL.md)

Use this workflow when an agent in Orca can ask another agent to inspect its plan or commit. A running agent can also request a routine decision during authorized delegation. Orca supplies the sessions, available models and account information. OwlGate applies policy, requests a review and records the outcome. The Git host decides whether to allow a merge.

## Start with a preview

From an existing checkout with the CLI installed, try `owlgate policy test --explain --json`. Inspect `data.action`, `data.ruleIndex` and `data.explanation`. The preview can query Orca. It does not start a review or publish a status. If a user asks for a preview, stop here.

The paths below assume an OwlGate source checkout. In another project copy the sample inputs outside the working tree, replace the example details with your actual change and pass the resulting file paths. Run each command only at the corresponding stage in an Orca session. The three steps can dispatch agents and record results.

## 1. Plan review before coding

Two hosts use the same project path. Keying the cache by host fixes one problem. What if the previous host replies late? The [sample plan](../../skills/owlgate/examples/plan.md) also checks the active host before displaying results.

```sh
owlgate oracle plan skills/owlgate/examples/plan.md --json
```

Read `data.result`. On `REVISE`, address blockers and resubmit. On `APPROVE`, carry any remaining watchpoints into implementation. Plan approval does not pass a commit.

![Plan detail in Orca. Ignore late replies from the previous host.](../media/plan.png)

## 2. Pre-push code review

The author implements the change, tests it and commits it. Start with a clean worktree. Keep the files and HEAD unchanged during review.

```sh
owlgate review --json
```

On `BLOCK`, address the findings, commit and rerun. On `PASS`, compare the reviewed SHA with the intended commit. Check `owlgate/review` on the remote after pushing. A skipped review can also return exit code zero. Use `owlgate why HEAD` to investigate. See [result fields and exit codes](../protocol.md).

![The first review found a missing host ID. The second review verified the fix.](../media/fix.png)

## 3. Overnight delegation when a choice comes up

A repository owner can choose **Delegate**, **8h**, **Current repo only** and **Grant lease**. Confirm the effective state with `owlgate presence status`. Delegation does not start a background coding job.

![Orca delegation settings with eight hours and the current repository selected.](../media/lease.png)

During authorized delegation, the coding agent describes two reversible approaches, the affected paths and relevant constraints. The [sample options](../../skills/owlgate/examples/options.yaml) compare reusing a tested key helper with writing a separate one.

```sh
owlgate oracle decide skills/owlgate/examples/options.yaml --json
```

Continue only on `DECIDE` with a valid `data.option_id`. The coding agent implements the choice. Keep the case ID in the commit trailer as described in the [operator skill](../../skills/owlgate/SKILL.md). On `ask_human`, `ESCALATE_HUMAN` or exit code 3, leave the affected action pending. See [delegation limits](./overnight-autopilot.md).

## How OwlGate shipped a change

In [PR #236](https://github.com/matrix7095/owlgate/pull/236), Claude Opus reviewed the plan, Codex made the changes and Gemini 4 Carbon reviewed commit `bfdf867` through Antigravity. The role assignments come from the maintainers' local records. GitHub shows CI and merge commit `3f2d10b`. The author could request both reviews in the same workspace without manually copying changes between chats.

The following is a separate example. Start the author in Antigravity with Gemini 4 Carbon, then configure Oracle and Reviewer in **Settings → Policy**. Fable 5.2 and GPT-6.3-Astra are example first choices. Actual routing depends on policy, model availability and quotas.

![Example model order. Codex is first for Reviewer and Claude is first for Oracle.](../media/policy.png)

For a morning handoff, run `owlgate report` or open **Host** and select **Needs attention**. [Compare all worktrees](../media/host.png) with the [filtered list](../media/attention.png). The totals still cover the full host.

Screenshots use isolated example data rendered in Orca. Names, timings, token counts and outcomes illustrate the workflow. Scenario replay uses placeholders for model icons. These are independent examples, not measurements of PR #236.
