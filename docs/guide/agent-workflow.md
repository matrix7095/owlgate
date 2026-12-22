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

In **Settings → Policy**, inspect the Oracle and Reviewer candidate order. If no candidate is available, check sign-in and quota before changing preferences. Run `owlgate init` only with repository owner authorization. It writes configuration and a pre-push reminder.

The paths below assume an OwlGate source checkout. In another project copy the sample inputs outside the working tree, replace the example details with your actual change and pass the resulting file paths. Run each command only at the corresponding stage in an Orca session. The three steps can dispatch agents and record results.

The empty Worktree view offers a copy button for the preview. Paste it in the intended checkout on the selected host. Copying never runs the command.

## Project scope

The [operator skill](../../skills/owlgate/SKILL.md) helps the owner set one section in the root `AGENTS.md`. For example:

~~~md
## Project Scope

Show the selected host's review results. Leave task scheduling to the host.
~~~

Alternatively put a single link such as `[Scope](docs/scope.md)` in that section. Only a simple repository-relative Markdown path is supported. Keep the linked file dedicated to scope. Its entire text goes to the model. Do not include secrets.

Fresh plan, decision and review dispatches use local `origin/HEAD` or, when missing, the sole available `origin/main` or `origin/master`. They never source scope from the worktree or a caller's review base. Merge and fetch first. A change to scope cannot govern its own review. A stale remote-tracking ref gives stale context. Reusing a pass or an approved plan does not dispatch another worker.

A missing baseline, absent or duplicate section, unreadable file, file larger than 128 KiB or scope over 2,048 UTF-16 units leaves the scope out of the prompt. The scope is evidence for the model. It grants no delegation. Compare the actual request with the diff, even when an approved plan is available. A scheduled research job belongs to the external agent.

### Scope lock

When the default branch has a valid baseline, `owlgate review` stops on a change to the effective scope (the section plus its linked file) until the owner agrees, and the push check reminds about it. After the owner agrees in the conversation, the agent adds `OwlGate-Scope-Approved: <owner's words>` after a blank line in the commit that sets the new scope. The approval binds to that content: a later edit needs a new approval. A review worker never adds this trailer, and an agent never adds it while the owner is away. Git errors fail closed. A branch with no shared history with the default branch is not checked. See [ADR-0017](../adr/0017-plan-evidence.md).

## One improvement cycle

Give an external agent the following brief on a scheduled run, an upstream release, a reported problem or a direct request. Use the same gates for every source. The trigger supplies a budget and existing permissions. It grants no new authority.

> Fetch the default branch. Read its Project Scope and the latest owner instructions. Check for interrupted work, prior outcomes and missed benefits. Test one promising opportunity against doing nothing. Complete it through the normal plan, verification, review and delivery steps within authorization. Stop if the benefit does not cover upkeep. Leave the next observable check with the result.

~~~sh
git fetch origin
owlgate status --attention --json
owlgate report --project --json
git log --first-parent -12 --oneline
~~~

1. Resume before starting. Check the original task, open PRs, `owlgate why <case_id>`, current commit and CI. Never infer delivery from PASS. For a new project, run `owlgate init --json` with permission. If `data.scope.status` is not `present`, verify origin and agree on purpose, duties and exclusions with the owner before claiming autonomous scope coverage. Ordinary work remains available.
2. Compare `data.history.topics` with the starting scope and actual callers. Inspect the range from `firstSha` through `latestSha` including the first change. Check repeated additions for a new duty, misses for the root cause and prior `verify` results for obsolescence. Follow hotspots in `data.quality`. Even with no defect, examine one relevant upstream release, API, source change or maintainer decision. Revisit older topics with `git log --first-parent --grep='^OwlGate-Outcome:'`. Rotate the area in the external task record.
3. Use the original request or observation, baseline SHA, sources and prior outcome in the plan. Test the smallest viable change on the same inputs as keeping, reusing or deleting the current code. Record benefit, failures, caller coverage, time, cost, rollback and how to disprove success. Use `data.oracleItems` and the prior task to check what would reopen a rejection. Skip unchanged ideas. If research repeatedly costs more than it saves, reduce its frequency or stop it within the scheduler's permissions. Keep all quality checks.
4. Run the plan and review steps below. Only `APPROVE` permits implementation under existing authority. On `NO_CHANGE` (exit 1), stop this version. Record the case, reason and `data.revisitWhen` in the existing task. A smaller plan, changed evidence or the owner's explicit choice about that cost goes through plan review again. Do not retry until approved by chance.
5. Verify the delivered SHA. For a durable outcome, keep one optional Git trailer per topic in the **final** commit paragraph, adjacent to co-author trailers. Use a stable topic, one of `add`, `remove`, `miss`, `verify`, and a checkable observation. The first two describe a duty gained or retired. The last two record a missed or met expectation. Preserve it in the squash message and check the actual default branch after merge.

~~~text
OwlGate-Outcome: plan-value verify alias replay stopped without a trailer. Repeat after Oracle contract changes.
~~~

Use the existing task or PR for later measurements and decisions without a commit. No empty commit is needed. On the next run, repeat the check and compare against the original expectation. Keep, replace, revert or retire the change through the same gates. Review costs include false stops, owner interruptions, elapsed time and tokens, including research outside OwlGate.

An owner correction supersedes the plan. Stop affected work, pause the external trigger and recheck authority before further writes. `owlgate pause` prevents new dispatches on that installation. It cannot cancel running authors. After changing machines, fetch Git and recover task evidence. Local approvals and pending confirmations do not transfer. Missing evidence is unknown. See [limits](../adr/0023-plan-value-and-outcomes.md).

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

Read `data.result`. On `REVISE`, address blockers and resubmit. On `ASK_OWNER` (exit 3), show the owner the numbered options in `data.askOwner`, quote the answer under `## Owner decision` in the plan and run `owlgate oracle plan` again. On `CONFIRM` (exit 3), the plan cleared Oracle (`APPROVE`, or a round-cap soft-land with watchpoints) and the owner asked to confirm plans: show the plan and `data.options`, then stop until the owner approves. On `APPROVE`, carry any remaining watchpoints into implementation. Plan approval does not pass a commit.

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
