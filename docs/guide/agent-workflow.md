# Plan review, code review and overnight delegation in Orca

[简体中文](./agent-workflow.zh-CN.md) · [Setup](../../README.md#quick-start) · [Operator skill](../../skills/owlgate/SKILL.md)

Use this workflow when an agent in Orca can ask another agent to inspect its plan or commit. A running agent can also request a routine decision during authorized delegation. Orca supplies the sessions, available models and account information. OwlGate applies policy, requests a review and records the outcome. The Git host decides whether to allow a merge.

## Start with a preview

From an existing checkout with the CLI installed, try `owlgate policy test --explain --json`. Inspect `data.action`, `data.ruleIndex` and `data.explanation`. The preview can query Orca. It does not start a review or publish a status. If a user asks for a preview, stop here.

Check the environment and available quota from the project's Orca terminal. These commands query the host without granting delegation.

~~~sh
owlgate doctor --json
owlgate quotas --json
owlgate policy test --explain --json
~~~

In **Settings → Policy**, inspect the Oracle and Reviewer candidate order. If no candidate is available, check sign-in and quota before changing preferences. Run `owlgate init` only with repository owner authorization. It writes a pre-push reminder. See [Set up a project](./agent-workflow.md#set-up-a-project).

The paths below assume an OwlGate source checkout. In another project copy the sample inputs outside the working tree, replace the example details with your actual change and pass the resulting file paths. Run each command only at the corresponding stage in an Orca session. The three steps can dispatch agents and record results.

The empty Worktree view offers a copy button for the preview. Paste it in the intended checkout on the selected host. Copying never runs the command.

## Set up a project

This is the only setup procedure. It works with or without the OwlGate skill.

1. **Look first and write nothing.** Run `owlgate version` and `owlgate doctor --json`. Read `data.scope`, `data.checks.policy` and `data.checks.prePushHook`. Check Lefthook, uncommitted work, and open branches or pull requests for an earlier draft. Continue that draft and do not ask its questions again.
   - Before 5.0.0, `owlgate init` could change branch protection on the host. Without `data.scope` the client cannot report the scope. In both cases stay read-only, name what you could not check and ask the owner to upgrade.
2. **Act on `data.scope.status`.**
   - `present`: show the scope and reuse it. Draft nothing.
   - `missing`: normal. Go on only when the owner asked for setup. In an ordinary task say nothing and continue the task.
   - `invalid`: report `reason` and `path`. Repairs within existing permissions can continue, also without a valid scope.
   - `unavailable`: the reason names what is missing. Local text is not a trusted scope. For a new repository, draft in the root `AGENTS.md` and push the default branch after the owner agrees. Otherwise fetch it and look again.
3. **Draft from evidence.** Read the entry points, who uses them, who handles a failure and which features were refused before. Write the shortest scope: who uses the project, what it does and what belongs elsewhere. Label assumptions. Ask only questions whose answer changes the direction. Keep the draft in the conversation until the owner agrees. No answer means no change.
4. **After the owner agrees**, run `owlgate init`. It installs the `pre-push` reminder and keeps existing settings and hooks. With Lefthook it adds one command to the Lefthook file. That is a project change: show it and commit it, also when nothing else changed. Then commit the scope with `OwlGate-Scope-Approved: <the owner's words>` and run `owlgate review`.
5. **Write the hand-off in the original task**: repository and base commit, OwlGate version, how far delivery may go (research, reviewed pull request or merge), budget, what may be shared and who is notified, and how to stop. Setup permits none of these by itself. Delegation, a schedule and automatic delivery each need their own approval.

## Project scope

The scope is one section in the root `AGENTS.md`. For example:

~~~md
## Project Scope

Show the selected host's review results. Leave task scheduling to the host.
~~~

Alternatively put a single link such as `[Scope](docs/scope.md)` in that section. Only a simple repository-relative Markdown path is supported. Keep the linked file dedicated to scope. Its entire text goes to the model. Do not include secrets.

Fresh plan, decision and review dispatches use local `origin/HEAD` or, when missing, the sole available `origin/main` or `origin/master`. They never source scope from the worktree or a caller's review base. Merge and fetch first. A change to scope cannot govern its own review. A stale remote-tracking ref gives stale context. A pass or an approved plan is reused without another worker only while the scope on the default branch is unchanged. After a scope change the next command judges the work again.

A missing baseline, absent or duplicate section, unreadable file, file larger than 128 KiB or scope over 2,048 UTF-16 units leaves the scope out of the prompt. OwlGate names the problem in a warning. The scope is evidence for the model. It grants no delegation. Compare the actual request with the diff, even when an approved plan is available. A scheduled research job belongs to the external agent. See [Improve a project](./agent-workflow.md#improve-a-project).

### Scope lock

When the default branch has a valid baseline, `owlgate review` stops on a change to the effective scope (the section plus its linked file) until the owner agrees, and the push check reminds about it. After the owner agrees in the conversation, the agent adds `OwlGate-Scope-Approved: <owner's words>` after a blank line in the commit that sets the new scope. The approval binds to that content: a later edit needs a new approval. A review worker never adds this trailer, and an agent never adds it while the owner is away. Git errors fail closed. A branch with no shared history with the default branch is not checked. See [ADR-0017](../adr/0017-plan-evidence.md).

## Required plan evidence

This optional repository rule applies after the policy reaches the default branch and the author fetches it. Enable only after all clients support [ADR-0017](../adr/0017-plan-evidence.md). Example repository overlay:

~~~yaml
version: 1
oracle:
  require_plan_for: ["src/kernel/**", "contracts/schemas/**"]
~~~

Use positive repository-relative globs. Run `owlgate policy test --explain` to preview paths. In the implementing worktree run `owlgate oracle plan <file> --json` before editing. On approval, append the exact `data.commitTrailer` line, such as `OwlGate-Plan: plan-12345678`, after a blank line in every covered commit, including merge resolutions. Keep one plan per delivery. A clean merge from main needs no trailer.

Review the full default-branch range. Run `owlgate why HEAD` to inspect the recorded evidence. If a commit lacks attribution, keep the work and prepare a correctly attributed delivery from an approved baseline. Never silently rewrite shared history or claim retroactive review preceded the edits. Changing scope or weakening the rule requires the owner. Missing evidence cannot be fixed with a skip reason. After push, use `owlgate review --sync-only` on the unchanged commit to sync a missing status and check the platform before merge.

## 1. Plan review before coding

Two hosts use the same project path. Keying the cache by host fixes one problem. What if the previous host replies late? The [sample plan](../../skills/owlgate/examples/plan.md) also checks the active host before displaying results.

```sh
owlgate oracle plan skills/owlgate/examples/plan.md --json
```

Read `data.result`. On `REVISE`, address blockers and resubmit the same file. Oracle first checks that it is still the same plan; a different goal or a new long-term duty starts a full first review. On `NO_CHANGE` (exit 1), stop: do not implement or reword the plan. Report `data.summary` and `data.revisitWhen`. Submit it again only when that condition is met, and cite the case ID. On `ASK_OWNER` (exit 3), show the owner the numbered options in `data.askOwner`, quote the answer under `## Owner decision` in the plan and run `owlgate oracle plan` again. On `CONFIRM` (exit 3), the plan cleared Oracle (`APPROVE`, or a round-cap soft-land with watchpoints) and the owner asked to confirm plans: show the plan and `data.options`, then stop until the owner approves. Append the answer to the plan without editing the text above it. A quoted owner decision counts only for the object, action and period it names: before you act on it, confirm that it is still in force. On `APPROVE`, carry any remaining watchpoints into implementation. Plan approval does not pass a commit.

![Plan detail in Orca. Ignore late replies from the previous host.](../media/plan.png)

## 2. Pre-push code review

The author implements the change, tests it and commits it. Start with a clean worktree. Keep the files and HEAD unchanged during review.

```sh
owlgate review --json
```

On `BLOCK`, address the findings, commit and rerun. On `PASS`, compare the reviewed SHA with the intended commit. Check `owlgate/review` on the remote after pushing. A skipped review can also return exit code zero. Use `owlgate why HEAD` to investigate. See [result fields and exit codes](../protocol.md).

![The first review found a missing host ID. The second review verified the fix.](../media/fix.png)

### Try a project-specific check

The optional [API compatibility](../../skills/owlgate/examples/rubrics/api-compatibility.md) and [editor save](../../skills/owlgate/examples/rubrics/editor-save.md) examples ask Reviewer to trace a changed response to its caller or check that an edit survives reopening. In a disposable checkout, copy the files you want into `.owlgate/rubrics/` without replacing existing rules. Adjust `paths` to match your project.

```sh
owlgate policy test --paths src/api/profile.ts --json
owlgate policy test --paths web/editor/save.ts --json
```

With the example paths, look for `repo/api-compatibility` in the first preview and `repo/editor-save` in the second under `data.rubrics.active`. Check `data.rubrics.skipped` for exclusions. These advisory checks apply to the first review round and can be omitted when the prompt budget is full.

Preview reads the working copy. Review reads the trusted base commit. Adding, changing or removing a repository rubric requires human review. After adoption, verify it on a subsequent change.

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

For a morning handoff, run `owlgate report` or open **Host** and select **Needs attention**. [Compare all worktrees](../media/host.png) with the [filtered list](../media/attention.png). The totals still cover the full host. Retry errors that later passed on the exact same snapshot move out of `Needs attention` into `Superseded retry errors` (`supersededErrors` and `errorSummary` in JSON), and each error remains traceable through `owlgate why`.

Screenshots use isolated example data rendered in Orca. Names, timings, token counts and outcomes illustrate the workflow. Scenario replay uses placeholders for model icons. These are independent examples, not measurements of PR #236.

## Improve a project

One workflow covers a request from the owner, a defect and an idea that an agent found. The same evidence gets the same answer, whoever proposed it. An external agent or scheduler starts the round, does the research and makes the change. OwlGate judges the plan and the commit. It has no schedule, search or memory of its own.

1. **Start from facts.** In the original task, check the project and its current scope, how far delivery may go, whether the work is paused, the last commit that was actually checked, what has merged since and which promises are open. Confirm that earlier work was not already delivered.
2. **Study one thing.** Read the primary source: the interface, the change record, the upstream code or the maintainers' decision. Hold it against waiting users, corrections by people, repeated causes and the cost of existing code. Compare no change, removal, reuse, simplification and addition. Pick the one with the best net benefit that you can verify completely, including current callers, failure paths and users without the skill.
3. **Submit the plan.** Every substantial improvement goes through `owlgate oracle plan`. The usual exemption for docs, tests, typos and one-line changes ends where a responsibility moves: one line that makes the project store, schedule, call out or recover something new needs a plan. `owlgate oracle decide` picks between reversible engineering options inside an approved direction. It never replaces the plan.
4. **Check again before every outward write.** Pause state, permission and the current state of the target can change during a round. If you do not know whether an earlier write arrived, look it up before you repeat it. Stopping a timer does not undo what was sent.
5. **Close in the original task.** Record the result, cost, evidence and the next condition. Keep these apart: delivered, no change, failed, missed run and could not verify. No record means unconfirmed, not "nothing to do". Do not look for more work to fill a round.

Research permission ends at research. Permission to improve a project on your own should end at a reviewed pull request unless the owner allows merging. Passing tests raise no permission, and neither does this page.

### When a responsibility moves

Compare the project now with the last commit that was checked, not only with the parent commit. Ask who starts the work, stores the data, uses the network, writes to other systems and answers for failures and compatibility. A series of small changes can move one of these without any single diff showing it. When one moved, look at the whole capability again. In each round, also look at one existing cost in turn. Check who allowed it and what it delivered before you propose to remove it.

### When the scope changes

While the owner confirms a new scope, check behavior that the pull request does not touch against the new text, and attach the conflicts to the same pull request. OwlGate missed this once. The scope that `64f8afa` added ruled out hard enforcement through Git hooks, while `check-push` still stopped unreviewed pushes. The code followed the scope only 48 commits later, in `c633a8b`. Safety rules that stand on their own, such as the block on force pushes to `main`, stay.

### Another agent, machine or client

Without Orca, continue the research and preparation that you may do and hand over in the original task. Whoever continues takes new evidence in the worktree that implements the change. An approval does not move there. If nobody can run the required review, report the work as blocked.

### A promise to look again

Most work needs no such file. Use `.owlgate/checks/<id>.json` only when the main benefit cannot be verified at delivery, a later observation would change whether the change stays, and the original task cannot carry the promise reliably.

~~~json
{
  "id": "confirmation-wait",
  "source": "https://example.com/task/123",
  "claim": "Fewer repeated questions",
  "check": "Compare waiting time and repeated confirmations in similar tasks. No required confirmation is lost.",
  "due": "2027-02-01T00:00:00Z",
  "ifMiss": "Shrink or withdraw the reminder. Keep the confirmation."
}
~~~

- Never store commands or credentials in it. OwlGate does not read these files, remind you or block on them.
- Run `git check-ignore .owlgate/checks/<id>.json` first. If the file is ignored, keep the promise in the original task. It counts as registered only once it is on the default branch.
- Read it from the default branch: `git ls-tree -r --name-only origin/HEAD -- .owlgate/checks`, then `git show origin/HEAD:.owlgate/checks/<id>.json`. If `origin/HEAD` is missing, run `git remote set-head origin --auto` first.
- Before you close one, compare the file sets at both ends with `git diff --no-renames --name-status <first>..origin/HEAD -- .owlgate/checks` and read the first version of the promise. Moving, deleting, renaming, relaxing or postponing it needs new measurements and an independent review.
- A shallow clone without the first version, no sample, a skipped check or a damaged file means unconfirmed. A missing file never closes a promise.
- When it is due, keep the change if the benefit is real, shrink or withdraw it if the evidence is against it, and leave it unconfirmed without enough samples. A correction goes through the same plan and review.

## Measure outcomes

In an existing project, collect a local summary without reading conversation transcripts.

```sh
owlgate report --project --days 30 --json
```

| Question | Evidence under `data` | Interpretation |
| --- | --- | --- |
| How many reviews passed on the first round? | `quality.firstPassCount / quality.reviewedCases` | Only cases with a qualifying review round count. |
| How many decisions were delegated? | Length of `delegationDecisions` | Decisions recorded in the window, not hours saved. |
| Which cases still need a person? | Length of `humanNeeded` and `totalCases` | Current human status among cases updated in the window. This misses earlier interventions that have since been resolved. |
| How often was a plan available? | `reviews.withApprovedPlan` and `reviews.total` | Approved plan evidence at review time. Inspect `reviews.unconfirmed` for missing evidence. |

Keep empty denominators as unknown. Compare similar tasks across the same time span. For each task, record the time from a request for human input to the owner's reply, manual handoffs and verified fixes. Record missing observations separately. A fast first pass alone does not establish review quality.

Compare a first run with an existing setup. Record the number of volunteers who get a valid policy preview, how many tried, and the median time to that preview. Never publish a raw report. It can contain local paths, project identifiers or decision details.
