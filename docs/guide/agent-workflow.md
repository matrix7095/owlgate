# How agents work with OwlGate

[Install](../../README.md#quick-start) · [Operator skill](../../skills/owlgate/SKILL.md) · [JSON fields and exit codes](../protocol.md)

The owner sets the direction. An agent finds an improvement, makes it and tests it. OwlGate judges the plan before code is written and has another agent review the commit. Orca runs the sessions, and the Git host controls merging.

## Start here

| Your task | You are done when |
| --- | --- |
| [Set up a project](./agent-workflow.md#set-up-a-project) that you have never seen | The owner agreed to a scope and the hand-off is written. Without an answer, nothing has changed. |
| [Improve a project](./agent-workflow.md#improve-a-project): a request, a defect or your own idea | The result is recorded: delivered, no change, failed, missed or not verified. |
| Check a [plan](./agent-workflow.md#1-plan-review-before-coding) or a [commit](./agent-workflow.md#2-independent-code-review) | You acted on the answer, as listed below. |
| Break [a tie between reversible options](./agent-workflow.md#3-time-limited-delegation-when-a-choice-comes-up) | The answer is `DECIDE`, or the choice waits. |
| [Preview](./agent-workflow.md#start-with-a-preview) what would happen | You showed the preview. It starts nothing. |

### Read the answer

Read `data.result` for a plan, `data.verdict` for a commit and `error.code` for an error. The exit code is not enough: `1` has several meanings, and a skipped review also exits `0`.

| Answer | What you do |
| --- | --- |
| `APPROVE`<br>exit 0 | Make the change. Add `data.commitTrailer` to its commits. This approves the plan, not the code. |
| `REVISE`<br>exit 1 | Fix the named blockers and submit the same file again. |
| `NO_CHANGE`<br>exit 1 | Stop. The plan is not worth doing now, and that is a valid result. Report `data.summary` and `data.revisitWhen`. Do not reword it. |
| `ASK_OWNER`<br>exit 3 | Stop the affected action. Check for an applicable answer. For open questions show all options in `data.askOwner`. |
| `CONFIRM`<br>exit 3 | The plan passed, but the owner wants to see it first. Show it with `data.options` and wait. |
| `PASS`<br>exit 0 | Compare `data.headSha` with your commit. Continue as far as you are allowed. |
| `BLOCK`<br>exit 1 | Fix the findings, commit and review again. |
| `data.status: skipped`<br>exit 0 | No agent looked at the commit. Report a skip, never a pass. |
| `SCOPE_OWNER_REQUIRED`<br>exit 3 | The commit changes the project scope or the plan policy. Wait for the owner's words. |

### Leave these to the owner

- **Direction:** the project scope and every change to it.
- **Lasting cost:** a new permanent duty, a cost moved to users or a step that cannot be undone.
- **Permission:** how far delivery goes, delegation, a schedule, merging and skipping a review.

Ask about decisive evidence only after checking available local facts. If policy returns only a refusal, explain it without inventing options. A one-time exception covers the object, action and period it names, and nothing after that. No answer means no change. The owner can stop new plan and code reviews at any time with `owlgate pause` and allow them again with `owlgate resume`.

Settle routine choices inside an approved plan using local evidence. If two authorized, reversible engineering options still tie, [ask Oracle](./agent-workflow.md#3-time-limited-delegation-when-a-choice-comes-up) before asking the owner, even in plain text. A reminder cannot intercept questions.

## Set up a project

This is the only setup procedure. It works with or without the OwlGate skill.

1. **Look first and write nothing.** Run `owlgate version` and `owlgate doctor --json`. If the command is missing, ask the owner before you install it with `npm install -g owlgate` (Node.js 24+). Read `data.scope`, `data.checks.policy` and `data.checks.prePushHook`. Check Lefthook, uncommitted work, and open branches or pull requests for an earlier draft. Continue that draft and do not ask its questions again.
   - Before 5.0.0, `owlgate init` could change branch protection on the host. Without `data.scope` the client cannot report the scope. In both cases stay read-only, name what you could not check and ask the owner to upgrade.
2. **Act on `data.scope.status`.**
   - `present`: show the scope and reuse it. Draft nothing.
   - `missing`: normal. Go on only when the owner asked for setup. In an ordinary task say nothing and continue the task.
   - `invalid`: report `reason` and `path`. Repairs within existing permissions can continue, also without a valid scope.
   - `unavailable`: the reason names what is missing. Local text is not a trusted scope. For a new repository, draft in the root `AGENTS.md` and push the default branch after the owner agrees. Otherwise fetch it and look again.
3. **Draft from evidence.** Read the entry points, who uses them, who handles a failure and which features were refused before. Write the shortest scope: who uses the project, what it does and what belongs elsewhere. Label assumptions. Ask only questions whose answer changes the direction. Keep the draft in the conversation until the owner agrees. No answer means no change.
4. **After the owner agrees**, run `owlgate init`. It installs the `pre-push` reminder and keeps existing settings and hooks. With Lefthook it adds one command to the Lefthook file. That is a project change: show it and commit it, also when nothing else changed. Then commit the scope with `OwlGate-Scope-Approved: <the owner's words>` and run `owlgate review`. By default a commit that touches only Markdown returns `data.status: skipped`. That is expected here and is not a pass.
5. **Write the hand-off in the original task**: repository and base commit, OwlGate version, how far delivery may go (research, reviewed pull request or merge), budget, what may be shared and who is notified, and how to stop. Setup permits none of these by itself. Delegation, a schedule and automatic delivery each need their own approval.

## Improve a project

### Discover opportunities with an external agent

Give the agent the [project-improve instructions](https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md) and the target repository URL. It reads the project's purpose on the default branch. For a broad search, follow a successful task and a routine change that shipped. What could users stop doing or do for the first time? What does it cost maintainers to change and verify the system?

In [#412](https://github.com/matrix7095/owlgate/issues/412), both review and plan approval picked the expected models. Why wait for catalogs from agents the policy could never select? Querying only the current role looked cheaper. But review warms a shared cache. If the next plan cannot reach its catalog, Oracle can lose its only eligible model.

[#425](https://github.com/matrix7095/owlgate/pull/425) kept the agents enabled for either role. With six agents in a sandbox, initial queries fell from five to two under the default policy. With only the two relevant agents installed, the count stayed at two. Model and effort matched the baseline in each case. Time saved with real providers remains unknown.

Search for engineering experience even if nobody has reported a problem. A search for shorter test waits might turn up [how Glass divides tests by past run time](https://x.com/pontusab/status/2121982070193058191). The [follow-up](https://x.com/pontusab/status/2121987736542613738) explains when the full suite still runs. The [write-up](https://glass.ramp.com/news/how-we-made-our-ci-3x-faster) also lists experiments that failed.

Where does time go here? In [#432](https://github.com/matrix7095/owlgate/pull/432), both versions ran the same 12 checks on two CPUs. The new scheduler was given a four-CPU budget. In that comparison, peak concurrency fell from six groups to two and elapsed time fell from 42.57 to 34.05 seconds. The measurements cover only the first phase.

For a new capability, show where the current task ends, what the upstream version supports and who could benefit. Check open and closed Issues, comments, pull requests and current code when the idea emerges and again just before posting. Add only material new evidence to existing discussions. Post qualifying findings directly when permitted. Skip incomplete history, restricted posts and evidence that cannot be shared safely. Do not prepare drafts. Read back each submission. Before exploring, read how earlier submissions ended. Say who meets each finding in ordinary use, post at most three per run and end each Issue with its `Source:` and `Kind:` lines. Raise a larger change, such as replacing a component, as one proposal with a disposable prototype and measurements. The owner decides it before any planning.

In the original task, link the sources you checked, describe what you found locally and say what ruled out a promising idea or remains unverified. A round can end with no posts. Leave the next useful check and stop. A separate agent evaluates the evidence and the owner decides any change of direction.

For repeated use, import the [skill directory](https://github.com/matrix7095/owlgate/tree/main/skills/project-improve) into the agent's skill library. With a GitHub CLI that supports `gh skill`, replace `<agent>` with the target agent ID and `<sha>` with the full commit you reviewed. If a skill with this name already exists, keep it and use the direct text above. Do not overwrite it. `owlgate guidance install` manages the operator skill separately.

```sh
gh skill preview matrix7095/owlgate 'project-improve@<sha>'
gh skill install matrix7095/owlgate project-improve --agent '<agent>' --scope user --pin '<sha>'
```

### Compare independent findings

One researcher can check competing explanations. Machines running separate assignments keep their own posting permissions and history checks. Simultaneous searches can still miss each other's submissions.

When an external coordinator already has permission to assign independent research, it can give two researchers the same read-only snapshot and this brief. Supply the project, revision and user goal. Keep the answers separate until both return.

> Use the project-improve skill to investigate how people complete this goal. If every known defect were fixed, what would they still have to do by hand? Check an actual run against another way to finish the same task. What observation would change your recommendation? Return shareable evidence, limitations and any clear defects privately to this task. Do not post, draft an Issue, delegate or make changes.

The coordinator compares the answers without author names. Check the disagreement most likely to change the decision. Keep evidence from either answer, including reasons to leave things alone. Only the designated writer may post, within existing permissions and after both history checks. Report clear defects promptly even if no broader opportunity emerges.

### Take over in the project

Discovery and intake can run concurrently on one machine. Keep discovery on a read-only snapshot. Take over in a separate session and worktree. Check existing work, then independently verify the evidence, permissions and current scope. A shared account, Issue or comment cannot prove owner approval. Keep one implementation per distinct goal. Oracle assesses value and fit. The owner decides changes of direction or permanent responsibilities.

One workflow covers a request from the owner, a defect and an idea that an agent found. The same evidence gets the same answer, whoever proposed it. An external agent or scheduler starts the round, does the research and makes the change. OwlGate judges the plan and the commit. It has no schedule, search or memory of its own.

1. **Start from facts.** In the original task, check the project and its current scope, how far delivery may go, whether the work is paused, the last commit that was actually checked, what has merged since and which promises are open. Confirm that earlier work was not already delivered.
2. **Handle one complete goal per task.** Read the primary source: the interface, the change record, the upstream code or the maintainers' decision. Hold it against waiting users, corrections by people, repeated causes and the cost of existing code. Compare no change, removal, reuse, simplification and addition. Pick the one with the best net benefit that you can verify completely, including current callers, failure paths and users without the skill.
3. **Submit the plan.** Every substantial improvement goes through `owlgate oracle plan`. The usual exemption for docs, tests, typos and one-line changes ends where a responsibility moves: one line that makes the project store, schedule, call out or recover something new needs a plan. `owlgate oracle decide` picks between reversible engineering options inside an approved direction. It never replaces the plan.
4. **Check again before every outward write.** Pause state, permission and the current state of the target can change during a round. If you do not know whether an earlier write arrived, look it up before you repeat it. Stopping a timer does not undo what was sent.
5. **Close in the original task.** Record the result, cost, evidence and the next condition. Check the outcome on the version people use. If only the merge or a local measurement is known, say which benefit remains unverified. Distinguish delivery, no change, failure, a missed run and an unknown result. Do not look for more work to fill a round.

Test the proposed benefit against current behavior under the same conditions. Look for evidence that would overturn it. Record what you verified, what remains unknown, and where to reproduce it. Keep internal research in the original task. Try the smallest counterexample that could change the decision and a working control. Leave working behavior alone if the evidence favors it.

For example, a plan to reduce catalog queries can include the [paired check](https://github.com/matrix7095/owlgate/blob/main/tests/evals/catalog-choice.test.ts) behind the choice. Both approaches support a healthy follow-up. During a timeout only the cache warmed for both roles lets the next plan run. Preserve model and effort for each role. Sharing evidence gives neither role permission to act for the other.

Research permission ends at research. Permission to improve a project on your own should end at a reviewed pull request unless the owner allows merging. Passing tests raise no permission, and neither does this page.

### A round that an agent started

[PR #357](https://github.com/matrix7095/owlgate/pull/357) is a public example from this repository. Nobody had asked for it.

![Real case from PR #357. An agent finds a wasted turn after most reviews, Oracle approves its plan, a reviewer passes the commit and the owner merges the pull request.](../media/improve.gif)

- **Fact.** After 15 of 21 reviews and plans, Orca reminded the calling agent of a message that needed no action. [PR #303](https://github.com/matrix7095/owlgate/pull/303) had explained a related message without removing the cause.
- **Cause.** OwlGate ran two commands before it could collect the message, and on a slow host it often came too late.
- **Plan.** `plan-6af0ab59` was approved in the first round. The change is about seven lines of product code, with no new command, setting or table.
- **Review.** `rev-389032e8` passed. GitHub shows `owlgate/review` on the commit.
- **Stop.** The agent stopped at the reviewed pull request. The owner merged it.

The next three runs had no reminder. The pull request calls that a first sign and not proof: one host, three runs.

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

## Project scope

The scope is one section in the root `AGENTS.md`. For example:

~~~md
## Project Scope

Show the selected host's review results. Leave task scheduling to the host.
~~~

Alternatively put a single link such as `[Scope](docs/scope.md)` in that section. Only a simple repository-relative Markdown path is supported. Keep the linked file dedicated to scope. Its entire text goes to the model. Do not include secrets.

Fresh plan, decision and review dispatches use local `origin/HEAD` or, when missing, the sole available `origin/main` or `origin/master`. They never source scope from the worktree or a caller's review base. Merge and fetch first. A change to scope cannot govern its own review. A stale remote-tracking ref gives stale context. A pass or an approved plan is reused without another worker only while the scope on the default branch is unchanged. After a scope change the next command judges the work again.

A missing baseline, absent or duplicate section, unreadable file, file larger than 128 KiB or scope over 2,048 UTF-16 units leaves the scope out of the prompt. OwlGate names the problem in a warning. The scope is evidence for the model. It grants no delegation. Compare the actual request with the diff, even when an approved plan is available. A scheduled research job belongs to the external agent. See [Improve a project](./agent-workflow.md#improve-a-project).

Keep a one-time exception with its exact object, action, expiry and rollback in the original task. Stop using withdrawn or expired decisions immediately. Repeated corrections can supply a counterexample for the next relevant scope discussion. They grant no authority. For a lasting preference, show the wording and limits, obtain explicit owner approval and use the scope process below. Rely on it only after merge and fetch. Keep subsystem goals in existing contracts, docs or tests. Without a scope or target, use the request and observable behavior.

### Scope lock

When the default branch has a valid baseline, `owlgate review` stops on a change to the effective scope (the section plus its linked file) until the owner agrees, and the push check reminds about it. After the owner agrees in the conversation, the agent adds `OwlGate-Scope-Approved: <owner's words>` after a blank line in the commit that sets the new scope. The approval binds to that content: a later edit needs a new approval. A review worker never adds this trailer, and an agent never adds it while the owner is away. Git errors fail closed. A branch with no shared history with the default branch is not checked. See [ADR-0017](../adr/0017-plan-evidence.md).

## Required plan evidence

This optional repository rule applies after the policy reaches the default branch and the author fetches it. Enable only after all clients support [ADR-0017](../adr/0017-plan-evidence.md). Place this example in `.owlgate/policy.yaml`.

~~~yaml
version: 1
oracle:
  require_plan_for: ["src/kernel/**", "contracts/schemas/**"]
~~~

Use positive repository-relative globs. Run `owlgate policy test --explain` to preview paths. In the implementing worktree run `owlgate oracle plan <file> --json` before editing. On approval, append the exact `data.commitTrailer` line, such as `OwlGate-Plan: plan-12345678`, after a blank line in every covered commit, including merge resolutions. Keep one plan per delivery. A clean merge from main needs no trailer.

Review the full default-branch range. Run `owlgate why HEAD` to inspect the recorded evidence. If a commit lacks attribution, keep the work and prepare a correctly attributed delivery from an approved baseline. Never silently rewrite shared history or claim retroactive review preceded the edits. Changing scope or weakening the rule requires the owner. Missing evidence cannot be fixed with a skip reason. After a push to `origin`, the `pre-push` hook publishes the status within a minute. If it is still missing, use `owlgate review --sync-only` on the unchanged commit. Check the platform before merge.

## Start with a preview

From an existing checkout with the CLI installed, try `owlgate policy test --explain --json`. Inspect `data.action`, `data.ruleIndex` and `data.explanation`. The preview can query Orca. It does not start a review or publish a status. If a user asks for a preview, stop here.

Check the environment and available quota from the project's Orca terminal. These commands query the host without granting delegation.

~~~sh
owlgate doctor --json
owlgate quotas --json
owlgate policy test --explain --json
~~~

In **Settings → Policy**, inspect the Oracle and Reviewer candidate order. If no candidate is available, check sign-in and quota before changing preferences. Run `owlgate init` only with repository owner authorization. It writes a pre-push reminder. See [Set up a project](./agent-workflow.md#set-up-a-project).

The empty Worktree view shows `owlgate review` with a copy button, and says who would review your changes now. Commit first, then paste it in the intended checkout on the selected host. Copying never runs the command.

## 1. Plan review before coding

The sample commands below use paths of an OwlGate source checkout. In another project copy the sample inputs outside the working tree, replace the example details with your actual change and pass the resulting file paths. Run each command only at the corresponding stage in an Orca session. These commands dispatch agents and record results.

Two hosts use the same project path. Keying the cache by host fixes one problem. What if the previous host replies late? The [sample plan](../../skills/owlgate/examples/plan.md) also checks the active host before displaying results.

```sh
owlgate oracle plan skills/owlgate/examples/plan.md --json
```

Act on `data.result` as listed in [Read the answer](./agent-workflow.md#read-the-answer). Four details matter:

- **Same plan or a new one.** On a resubmission Oracle first checks that it is still the same plan. A different goal or a new long-term duty starts a full first review.
- **A stopped plan.** Submit it again only when the condition in `data.revisitWhen` is met, and cite the case ID.
- **The owner's words.** On `ASK_OWNER` check for an applicable answer first. Ask only about open points. Show the reason, every option and its trade-offs, the recommendation and what happens without a decision. Append any missing answer verbatim, with conditions, under `## Owner decision` and resubmit. Keep unresolved actions pending. On `CONFIRM` name any watchpoints, wait for explicit approval of this version, then append `data.confirmLine` and the owner's words and resubmit. A prior choice or round limit cannot replace confirmation.
- **Old decisions.** Compare `owlgate why <case-id>` with the original task, the owner's words and the later outcome. Check the object, action and period. An old reminder may still show a settled question. Never duplicate an answer or treat copied text as consent.

Carry any remaining watchpoints into the implementation. Plan approval does not pass a commit.

![Plan detail in Orca. Ignore late replies from the previous host.](../media/plan.png)

<a id="2-pre-push-code-review"></a>

## 2. Independent code review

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

<a id="3-overnight-delegation-when-a-choice-comes-up"></a>

## 3. Time-limited delegation when a choice comes up

A repository owner can choose **Delegate**, **8h**, **Current repo only** and **Start delegation**. Delegation does not start a background coding job. Use `owlgate presence status` for diagnostics. The agent can call `oracle decide` directly when a tie arises. It checks current authority even if presence changed during the turn.

![Orca delegation settings with eight hours and the current repository selected.](../media/lease.png)

If one helper already meets the requirement and the other adds maintenance with no benefit, use the first. For a genuine tie, put the shared outcome and constraints in `context`. Compare at least two authorized, reversible choices under the same conditions. Put evidence and rollback in each `options[].description`. Declare the union of affected paths, commands and change types across all options.

The [sample options](../../skills/owlgate/examples/options.yaml) illustrate the file format. A cache key can separate hosts at the same path. The panel must also reject a late reply from host A after B has returned. Check both and confirm A's cached data still works when switching back. Replace the sample with the choices that remain tied in your task.

```sh
owlgate oracle decide skills/owlgate/examples/options.yaml --json
```

Continue only on exit `0` with `data.result` equal to `DECIDE` and a `data.option_id` you submitted. Keep the case ID in the commit trailer as described in the [operator skill](../../skills/owlgate/references/delegation.md).

For any other outcome leave the affected action pending. While the owner is online, the CLI returns `ask_human` for an eligible tie without dispatching Oracle. For `ask_human` or `ESCALATE_HUMAN`, follow [owner decisions](../../skills/owlgate/references/owner.md). See [delegation limits](./overnight-autopilot.md).

## How OwlGate shipped a change

In [PR #236](https://github.com/matrix7095/owlgate/pull/236), Claude Opus reviewed the plan, Codex made the changes and Gemini 4 Carbon reviewed commit `bfdf867` through Antigravity. The role assignments come from the maintainers' local records. GitHub shows CI and merge commit `3f2d10b`. The author could request both reviews in the same workspace without manually copying changes between chats.

The following is a separate example. Start the author in Antigravity with Gemini 4 Carbon, then configure Oracle and Reviewer in **Settings → Policy**. Fable 5.2 and GPT-6.3-Astra are example first choices. Actual routing depends on policy, model availability and quotas.

![Example model order. Codex is first for Reviewer and Claude is first for Oracle.](../media/policy.png)

For a morning handoff, run `owlgate report` or open **Host** and select **Not passed**. [Compare all worktrees](../media/host.png) with the [filtered list](../media/attention.png). The totals still cover the full host. Retry errors that later passed on the exact same snapshot move out of `Needs attention` into `Superseded retry errors` (`supersededErrors` and `errorSummary` in JSON), and each error remains traceable through `owlgate why`.

Screenshots use isolated example data rendered in Orca. Names, timings, token counts and outcomes illustrate the workflow. Scenario replay uses placeholders for model icons. These are independent examples, not measurements of PR #236.

## Measure outcomes

In an existing project, collect a local summary without reading conversation transcripts.

```sh
owlgate report --project --days 30 --json
```

Both `--project` and `--repo-root` filter the host ledger after reading it. Use only a ledger you may read in full. A missing ledger also returns zero cases. Check the source before interpreting an empty result.

For remote repositories the report checks the host and full path of live checkouts. A registered worktree can still be traced after removal. Check `warnings` for excluded paths. A short historical name cannot prove which origin was in use if a checkout was replaced.

| Question | Evidence under `data` | Interpretation |
| --- | --- | --- |
| How many reviews passed on the first round? | `quality.firstPassCount / quality.reviewedCases` | Only cases with a qualifying review round count. |
| How many decisions were delegated? | Length of `delegationDecisions` | Decisions recorded in the window, not hours saved. |
| How many unchanged plans did the owner confirm? | Length of `planConfirmations` | Each confirmation counts when OwlGate records it. This does not measure interruptions or time spent. |
| Which cases still need a person? | Length of `humanNeeded` and `totalCases` | Current human status among cases updated in the window. This misses earlier interventions that have since been resolved. |
| How often was a plan available? | `reviews.withApprovedPlan` and `reviews.total` | Approved plan evidence at review time. Inspect `reviews.unconfirmed` for missing evidence. |

Keep empty denominators as unknown. Compare similar tasks across the same time span. For each task, record the time from a request for human input to the owner's reply, manual handoffs and verified fixes. Record missing observations separately. A fast first pass alone does not establish review quality.

Compare a first run with an existing setup. Record the number of volunteers who get a valid policy preview, how many tried, and the median time to that preview. Never publish a raw report. It can contain local paths, project identifiers or decision details.
