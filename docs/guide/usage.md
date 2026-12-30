# Using OwlGate

The [README](../../README.md) is the overview. This guide has the details: installation and setup, requesting an improvement, daily use and the full CLI reference. If you are an agent, read [How agents work with OwlGate](./agent-workflow.md) instead.

## Quick Start

You need Node.js 24 or later, Orca 1.4.292 or later and a configured coding agent (`claude`, `codex`, `opencode`, `pi` or `antigravity`). Open your repository in an Orca terminal or chat.

**Already installed?** Run `owlgate version`. `owlgate policy test --explain` shows which rule your current changes match and which models could review them. This is a preview: it starts no review and publishes no status to your Git host.

**New installation.** The plugin brings the [Orca sidebar](#orca-plugin-panel), and **Install CLI** in the sidebar installs the CLI:

```sh
orca plugin install matrix7095/owlgate
```

**Only the CLI.** Install it [from npm](https://www.npmjs.com/package/owlgate) and check the version. To stay on one version, pick a [GitHub release](https://github.com/matrix7095/owlgate/releases/latest):

```sh
npm install -g owlgate
owlgate version
```

**Set up your agents.** Run this once per machine, or press **Install all** under **Settings → Host & System → Agent Setup** in the Orca sidebar. Each detected agent gets the OwlGate skill (its instructions) and a reminder when a session starts:

```sh
owlgate guidance install
```

The skill ships with the CLI (4.10 or later) and follows its version. A copy that you edited or that another tool manages stays unchanged. To manage it with the skills CLI instead, run `npx skills add matrix7095/owlgate --skill owlgate -g` first.

Start a new agent session in your repository and say: *Use the owlgate skill to set up OwlGate in this project.* The agent inspects the project without changing it, then drafts the project scope with you: what the project does and does not do. It runs `owlgate init` only after you agree. The steps are in [Set up a project](./agent-workflow.md#set-up-a-project).

**Or run the commands yourself.** Use the ones that apply. `owlgate init` installs a pre-push reminder. It creates no policy file and does not change branch rules. If someone else owns the repository, get their agreement first.

```bash
# Once per repository
owlgate init
owlgate doctor

# Preview changes as you work
owlgate policy test

# After committing your changes, with a clean worktree
owlgate review
owlgate why HEAD
```

`BLOCK` means there are issues that must be fixed: fix them, commit and review again. `PASS` means the review passed. Check on your [Git host](./forges.md) that the result belongs to the same commit. The Git host controls required checks and merging.

On GitHub, `owlgate doctor --json` checks whether the default branch requires `owlgate/review`. Inspect `data.checks.reviewProtection` separately from the local hook. OwlGate does not require it. Branch rules that cannot be fully read produce a warning. [Check the publisher and release workflow](./forges.md#verify-the-default-branch).

## Avoid duplicate reminders

The default session reminder covers plan and review and tells the agent how to resolve a tie. The tie advice appears only alongside an uncovered default. The skill links to individual operations. Looking up an issue or following a repository link needs no manual.

If Codex already receives both instructions in this clone, declare their names and keep the rules in their original location.

```sh
git config --local owlgate.codex.instructions both
```

Use `plan` or `review` to cover just that instruction. A local value replaces the global one. Use `none` to restore both reminders. Unknown values also show both. Run `git config --local --unset owlgate.codex.instructions` to inherit again. Use `--global` only if the client gets those instructions in every project. Replace `codex` with `claude`, `agy`, `opencode` or `pi` for other clients. Remove the declaration if the instructions go away. OwlGate neither reads personal memory nor infers which instructions a client loaded.

An identified session that resumes skips unchanged defaults already sent. Clearing or compacting the conversation resets that history. Missing plans, unreviewed commits, required evidence, scope warnings and owner confirmation still get reminders. Review decisions stay the same.

## Upgrade the paired CLI

Run `owlgate upgrade --check --json` on the paired host. This only checks the release. When `data.updateAvailable` is true and `data.commands.apply` is present, you or an authorized agent can run the following command in a shell with a byte-preserving pipe and GitHub CLI access.

```sh
gh release download -R matrix7095/owlgate -p 'owlgate-*.mjs' -O - | owlgate upgrade --apply --json
owlgate version --json
```

GitHub CLI downloads the file. OwlGate checks its size and SHA-256 against the latest stable release metadata from `matrix7095/owlgate`. This trusts the GitHub release publisher. It does not establish Orca directory approval. A failed version check restores the previous bundle. Read `data.updated` and confirm the version through the original launcher. The same version is a no-op.

Only the paired CLI bundle changes. The launcher, policy, prompts and desktop plugin stay in place. An explicit plugin reinstall can overwrite the CLI. Older CLIs can ignore `--apply` and exit successfully. If the command is absent, first install a release supporting it via the paired installer or replace the paired bundle once with the [official release](https://github.com/matrix7095/owlgate/releases/latest) after checking its SHA-256. A global npm install may leave the paired launcher unchanged.

## Give your agent a starting point

Say one of these in an agent session in your repository. The [OwlGate skill](../../skills/owlgate/SKILL.md) tells the agent which commands to run.

| You want | Say |
| --- | --- |
| Set up a project | Use the owlgate skill to set up OwlGate in this project. |
| An improvement | Improve this project with OwlGate and stop at a reviewed pull request. |
| A preview without changes | Preview my current changes with `owlgate policy test --explain --json`. Tell me which rule matched and which agent would review them. Stop after the preview. |
| To see every plan first | From now on, show me the plan and wait for my confirmation before editing. |

The last one turns on `oracle.confirm_plans`. While it is on, a plan counts only after you confirm it, also one that Oracle approved before you turned it on. Say "stop confirming plans" to turn it off.

When building OwlGate itself, follow [AGENTS.md](https://github.com/matrix7095/owlgate/blob/main/AGENTS.md). For integrations, use the [JSON protocol and exit codes](../protocol.md). A successful command can report a skipped review. Check the verdict before acting.

## Keep work within project scope

The project scope is a short statement of what the project does and does not do. Once it is settled, you are needed only to change it or to adjust how far agents may go on their own. Your own requests are judged by the same standard as improvements that an agent proposes.

**Request an improvement.** Ask your agent, or give the sentence from [this table](./usage.md#give-your-agent-a-starting-point) to the scheduler you already use. OwlGate does not start one itself. Every improvement follows [the same procedure](./agent-workflow.md#improve-a-project), and the result can be that no change is needed.

**Step in when you like.** `owlgate pause` stops new plan and code reviews, and `owlgate resume` allows them again. A worker that is already running finishes.

- **Set the direction.** Ask your agent to onboard the project. It drafts the `## Project Scope` section in your root `AGENTS.md` with you and commits it after you agree. See [Set up a project](./agent-workflow.md#set-up-a-project). `owlgate doctor` reports the scope; ordinary sessions do not ask for one.
- **Lock the direction.** Once the scope is on the default branch, `owlgate review` stops on a change to it (the section or its linked file) until the owner agrees in the conversation, and the push check reminds about it. The agent then records the owner's words in the commit as `OwlGate-Scope-Approved: <words>`. Later edits need a new approval.
- **Count the upkeep.** The built-in `owlgate/responsibility-ledger` rubric asks plan, decision and code review which long-term responsibilities a change adds or removes, and whether an existing tool already carries them.
- **Ask the owner.** When a plan changes the scope, adds a responsibility, shifts cost to users, lacks confidence or crosses a red line, `owlgate oracle plan` returns `ASK_OWNER` (exit `3`) with numbered options, trade-offs and a recommendation. The agent [checks for an applicable answer](./agent-workflow.md#1-plan-review-before-coding) before asking about unresolved points. If a decision is still needed, choose **Copy answer** in the panel and paste your reply into the original session. Copying alone grants no approval.

See [scope sources and limits](./agent-workflow.md#project-scope) and [ADR-0018](../adr/0018-owner-questions.md).

Teams can [require plan evidence on selected paths](./agent-workflow.md#required-plan-evidence). Upgrade every client before enabling the optional project rule. The agent adds the plan reference to each covered commit.

## Plan review

A plan is a short description written before the code: what to change, which constraints apply and how to verify the result. Oracle, the agent that reviews it, judges whether the change is worth making. In the [sample plan](../../skills/owlgate/examples/plan.md), a late response from the previous host can overwrite the active panel. Ask how the implementation will handle that switch.

Run `owlgate oracle plan <file> --json` inside Orca. Revise the blockers on `REVISE`. On `NO_CHANGE`, stop: the plan is not worth doing, and the answer says why and when to look again. On `ASK_OWNER`, pause the affected action and [check whether the owner already answered](./agent-workflow.md#1-plan-review-before-coding). Append any missing answer verbatim with its conditions and resubmit. Ask only about unresolved points. On `APPROVE`, keep any watchpoints for implementation. On `CONFIRM`, plan confirmation is on and the plan passed Oracle, so show it to the owner and wait. Approval covers the plan only. [View the plan note](../media/plan.png).

![The five answers of a plan review. APPROVE means implement it, REVISE means change the plan first, NO_CHANGE means it is not worth doing, ASK_OWNER needs the owner's decision and CONFIRM means approved and waiting for the owner.](../media/plan-results.png)

<a id="pre-push-code-review"></a>

## Independent code review

![Real case from PR #178. Claude approves the plan, Codex blocks a commit that treats --skip false as skip, and the fix passes a second review.](../media/review.gif)

**A bug it caught in this repository.** In [PR #178](https://github.com/matrix7095/owlgate/pull/178), Antigravity changed how OwlGate parses its command flags. `--skip false` should mean that the review is not skipped, but after the change it behaved like `--skip`. Codex blocked the commit, the author fixed the parser, and the change was merged after Codex passed the fix. The pull request names both cases, `plan-91430eca` and `rev-8105e16b`. The author's agent and the blocked first round come from our local review records.

Authors often miss problems in their own code, so a different agent reviews it. This agent is called Reviewer and reads only committed changes. With your change committed and the worktree clean, run `owlgate review --json`. If there are issues that must be fixed, the author fixes them, commits and runs the review again. Check the verdict and the exact commit before pushing. A successful command can also mean a skip.

A later review reads less. The last result on the branch decides the range, and the JSON result names it in `data.scope.kind`:

![Four runs on one branch. The first review reads every change and returns BLOCK. After the fix it checks the old blocker and the new commits. New work after PASS is read on its own. The same commit starts no new review.](../media/review-scope.png)

To have the full diff reviewed again after a `PASS`, add `--force`.

When you push, the push check only reminds. An unreviewed commit still goes out, with one reminder for each branch. The one thing it stops is an agent force-pushing `main` or `master`:

![Three pushes. A reviewed commit pushes quietly. An unreviewed commit pushes with a reminder. An agent's force push to main is denied. To make reviews mandatory, require owlgate/review on your Git host.](../media/push-check.png)

[See the verified fix](../media/fix.png) · [Set up required checks](./forges.md)

<a id="overnight-delegation"></a>

## Time-limited delegation

**Keep work moving while you are away.** Your agent makes routine choices directly. If two tested helpers both fit and their trade-offs leave a tie, the agent can [ask Oracle](./agent-workflow.md#3-time-limited-delegation-when-a-choice-comes-up) before asking you. Product direction, missing permissions and high-risk decisions stay with you.

![Example. The owner turns on delegation for eight hours in one repository. When a small choice comes up, Oracle picks the existing function and the agent continues writing tests.](../media/delegation.gif)

For an authorized, reversible tie, `owlgate oracle decide <file>` checks delegation at the time of the choice. The agent can proceed only on a valid `DECIDE`. Use `owlgate presence status` to diagnose the current route and `owlgate report` to review past decisions.

If `owlgate decide-review <case_id> --rollback` reports a Git operation in progress, it leaves the decision and the worktree unchanged. Finish that operation in the decision's worktree, then retry the same command.

If Git completed the rollback but OwlGate could not save the decision status, restore access to the same ledger and retry `--rollback`. OwlGate checks the saved Git commit against the decision's attributed commits and current history. When they match, it records the rollback without changing Git, even if a later commit restored the same content.

If OwlGate reports `rollback_unverified`, inspect the history and worktree before doing anything else. Also inspect first if the failed attempt used an older version that did not record rollback attempts. Preserve later independent work. Once you have verified or finished the undo, run `owlgate decide-review <case_id> --rollback --confirm-manual` to record it without running Git again.

[Example options](../../skills/owlgate/examples/options.yaml) · [Set an eight-hour window](../media/lease.png) · [Delegation guide](./overnight-autopilot.md)

## What needs my attention?

The **Host** view groups worktrees by project. In this example one task is running, one passed and only one needs a person. What waits for you stands on top, with the reason. Select **Not passed** to narrow the list.

![Orca Host view with three example worktrees and one request for human input.](../media/host.png)

[See the filtered view](../media/attention.png) · [Walk through the example](./agent-workflow.md)

## Model routing in Orca

For example, start a Gemini 4 Carbon session in Antigravity to draft the plan. Configure Claude Fable 5.2 as the first Oracle candidate and GPT-6.3-Astra in Codex as the first Reviewer candidate. Orca runs the sessions. OwlGate uses your policy, model availability and quota to select reviewers. The default prefers a different model family when possible.

<details>
<summary>Example configuration and a real pull request</summary>

![Example routing. The author works in Antigravity, Claude reviews the plan and Codex checks the commit.](../media/model-routing.png)

[See the example policy panel](../media/policy.png). You choose the author in Orca. The panel configures the other two roles.

For [PR #236](https://github.com/matrix7095/owlgate/pull/236), our OwlGate records show a different team. Claude Opus reviewed the plan, Codex implemented the change and Gemini 4 Carbon reviewed the commit. GitHub shows the platform checks and merge. [Read the case study](./agent-workflow.md#how-owlgate-shipped-a-change).

</details>

## CLI reference

<details>
<summary>Commands, flags and exit codes</summary>

Use `owlgate --help`, `owlgate <command> --help`, or `owlgate <command> <subcommand> --help` to inspect structured flags and examples without running commands; mistyped commands, subcommands, and flags show near-miss `"Did you mean ...?"` suggestions. Use `owlgate --version` to check the CLI version.

| Command | Description |
|---|---|
| `owlgate init` | Install the `pre-push` reminder and report the Project Scope status |
| `owlgate doctor` | Verify Orca version, `ORCA_TERMINAL_HANDLE` / `ORCA_AGENT_SESSION_ID`, models, candidate chains, forge token, hooks and the Project Scope. Writes nothing to the project |
| `owlgate review --sync-only [--base <ref>] [--pr <n>]` | Publish a missing status for a verified PASS on this exact clean commit and base. Never starts a review. |
| `owlgate review [--base <ref>] [--pr <n\|url>] [--force] [--timeout <min>] [--json]` | Run Reviewer on current HEAD via Orca orchestration |
| `owlgate review --skip --reason <text>` | Only with explicit authorization, skip review for this commit (`owlgate/review = success`, description prefixed with `User skipped:`) |
| `owlgate oracle plan <file> [--note <rationale>] [--force]` | Pre-coding plan review (`APPROVE` / `REVISE` / `NO_CHANGE` / `ASK_OWNER` / `CONFIRM`); approved plan hash is attached to Reviewer specs |
| `owlgate oracle decide <file>` | Compare reversible options while delegated. Returns `DECIDE` or requests human input. |
| `owlgate oracle arbitrate <case_id>` | Per-finding `upheld` / `overruled` arbitration; all `overruled` updates `owlgate/review = success` |
| `owlgate dispute <case_id> <finding_id> --reason <text> [--arbitrate]` | Record an author dispute; forwards to live Reviewer or triggers Oracle arbitration |
| `owlgate policy test [--event <e>] [--stage <review\|plan\|decide>] [--paths <p1,p2>] [--explain] [--json]` | Dry-run policy rules, model selection, and active rubrics/prechecks on current diff |
| `owlgate why <sha\|case_id>` | Explain the matched rule, selected model and same-family fallback, inspect a delegated choice or show a question waiting for the owner. Also accepts `owlgate policy test --json \| owlgate why`. |
| `owlgate status [--all] [--short] [--attention] [--limit <N\|all>] [--compact] [--include-policy] [--repo-root <dir>] [--json]` | List current branch review states and recent Oracle cases |
| `owlgate report [--since <iso> \| --days <n>] [--project] [--repo-root <dir>] [--usage] [--json]` | Period/morning or 30-day project quality summary (first-pass rate, hotspot files, and disputed rubric overrule counts) |
| `owlgate presence status\|delegate\|online\|revoke\|test-script` | Inspect delegation state, grant/revoke TTL-bounded leases, or test a custom availability script |
| `owlgate decide-review <case_id>` | Review a delegated choice. See `owlgate decide-review --help` for actions. |
| `owlgate pause` / `owlgate resume` | Pause or resume new dispatches |
| `owlgate check-push --stdin` | Local `pre-push` hook entrypoint. Reminds about unreviewed refs and exits 0. A reviewed commit pushed to `origin` gets its missing status afterwards |
| `owlgate config show\|set\|unset\|promote\|path\|rubric-init` | Inspect or edit layered global and repository policy files, or scaffold a repo rubric |
| `owlgate guidance install\|uninstall\|on\|off\|status` | Set up the OwlGate skill and non-blocking session reminders per agent (`claude`, `antigravity` / `agy`, `codex`, `opencode`, `pi`) |
| `owlgate badge status\|on\|off\|style\|set` | Configure live Orca worktree status badges (`emoji` / `minimal` / `text`) |
| `owlgate quotas [--json]` | Show live per-agent subscription quotas from Orca (`orca account list --json`) |
| `owlgate remind` | Experimental non-blocking hook entrypoint for just-in-time Oracle/Reviewer reminders |
| `owlgate upgrade [--check] [--version <x.y.z>]` or `owlgate upgrade --apply` | Inspect a version or install the latest verified paired CLI from stdin |
| `owlgate version` | Print CLI version and protocol range |

### Unified Exit Codes

`0` success · `1` `BLOCK` / `REVISE` / `NO_CHANGE` · `2` precondition failure · `3` human decision required · `4` no matching model available · `5` post-review worktree tamper detected · `10` internal error.

`owlgate status --repo-root <path>` rejects an invalid repository. With `--all`, the host summary remains available with a warning. If Git cannot identify a base, the CLI omits the comparison and explains why.

</details>

<details>
<summary>Review progress, policy previews and recovery</summary>

### Progress, preconditions, and recovery

In an interactive terminal, both `owlgate review` and `owlgate oracle` (`plan`, `decide`, `arbitrate`) stream stage progress to stderr (round/stage, model, dispatch, validation, and publication) and report elapsed and remaining time about every 30 seconds while waiting. Redirecting stdout or stderr, or using `--json`, disables this progress.

Preconditions such as `--timeout`, missing input files, Git repository detection (`NOT_A_GIT_REPO`, with `--repo-root <dir>` guidance), and Orca caller context (`NO_ORCA_TERMINAL`) fail fast before opening SQLite or probing models, while `already_passed` and `carried_forward` `review` status syncs still work outside an Orca terminal. On failure, follow the suggested recovery step; JSON callers can read `error.details.recovery` and the optional `error.next_command`. For a blocked verdict, see `data.recovery` and `data.findings`. A manual override is separate and requires explicit authorization. It appears on the last line of plain-text failures and in `error.details.skipCommand` or `data.skipCommand`.

- Only use the following command when explicitly authorized.
  ```bash
  owlgate review --skip --reason "<reason>"
  ```
- If `.owlgate/policy.yaml` has a syntax/schema error, `git push` is **not** blocked; Orca notifies you to fix the config.

For `owlgate why HEAD` or a reviewed SHA, `status` and `action` describe the matching round. An earlier commit can show `block` while `caseStatus` is now `pass`. Missing verdicts show `unknown`. For skipped rounds, `policySkip` identifies policy skips. Query by case ID for current status. Check `source` for a policy preview when no record matches.

Follow `owlgate why <case_id>` from the morning report to read the chosen option, rationale and current review status. The same ID works after the owner accepts or rolls back the choice. Inspection leaves the decision unchanged.

### Preview a review

Run `owlgate policy test --explain` for the comparison range, risk, matching rule, candidate models, available quota and estimated rubric tokens. With `--json`, see `data.explanation`, `quota` and `oracleQuota`. The decision summary follows `owlgate why`. Explicit paths supply no real line counts. The preview starts no review and cannot predict session reuse.

During review, `data.scope` explains the actual range and prior commit when applicable. A re-review checks prior blockers and the incremental diff. A follow-up after a pass checks new changes. An unchanged commit, a verified clean sync (including pure-additive test/doc conflicts, path-only skippable post-pass deltas, and empty landed diffs), can reuse a pass without dispatching and folds into the existing case. Configure `review.max_concurrent_per_agent` (default `2`) to bound cross-worktree agent concurrency and `review.generated_paths` (L2-guarded) for repo-specific generated directories. `reusedSession` describes the reviewer terminal separately.

</details>

<details>
<summary>Reading reports and finding work that needs attention</summary>

### Reading the morning report

Reports count all cases updated and delegated decisions created since the cutoff. Plan coverage uses recorded approvals available when the review began. `reviews.unconfirmed` is a subset of `withoutApprovedPlan`. See `planCoverage[].unconfirmed` for missing evidence.

`owlgate report` starts with cases needing attention and pending delegated decisions. The cutoff applies to case updates, round starts and decision creation separately. Repeated blocks can belong to a case that has since passed. Dispatched reviewer rounds count each stored round once, including when the worker retried it. The session reuse estimate compares consecutive reviewer session IDs or terminal handles. A carried pass requires no reviewer dispatch. Model times sum measured rounds. The overrule fraction describes recorded rulings and does not establish the true error rate.

Use `owlgate report --usage` to estimate whole-session token totals from local transcripts. The estimate can include activity outside the window. It excludes unmatched IDs and sessions with missing or multiple model names. Missing totals are unknown. The default report reads the ledger only.

### Check what needs attention

Use `owlgate status --short` for one row per worktree in the latest 100 cases. `owlgate status --all --attention` narrows that history to blocked worktrees, errors, tampering and requests for human input. Use `owlgate why <case_id>` to inspect a result. The interactive case view lists unresolved blockers with file locations when available.

For a case whose latest round ended with an Orca dispatch ID, `owlgate why <case_id>` offers a read-only Orca command (`data.workerReadCommand` in JSON). Run it in the original host's Orca terminal to inspect up to 40 rows without restarting the agent. The output can contain private details. If Orca has no saved output, the case still shows the recorded decision. A transcript never grants approval.

The default window is 100 cases. Use `--limit 500` for a larger window or `owlgate status --all --attention --limit all` to scan every case across local repositories. Full scans can take more time and memory. The summary still shows one result per worktree. Among active requests with the same attention verdict, the newest takes priority. JSON includes `limit` (a positive integer or `"all"`) and `hasMore` for omitted older cases.

Both views are read-only. They skip badges, policy scripts, model discovery, transcripts, diff statistics and 30-day reports. Use `--all` outside a checkout. An explicitly invalid `--repo-root` always fails in these views. Add `--json` for structured rows. Use the original status command for `--compact` or `--include-policy`. A recorded verdict describes history. The push check still evaluates the commit being pushed.

The panel uses the same attention filter on the project and host lists. Its totals still cover the full scope. Open a worktree and use Back to return to the filtered list.

</details>

<details>
<summary>Oracle, Reviewer and custom rubrics</summary>

### Two Roles

| Role | Responsibility | Model Selection | Session Lifecycle |
|---|---|---|---|
| **Oracle** | Pre-coding plan review (`oracle plan`), L1 decisions during delegation (`oracle decide`), and dispute/deadlock arbitration (`oracle arbitrate`) | First available candidate in `roles.oracle` honoring `cross_family.oracle` (`prefer_cross` default, default effort `xhigh`) and quota floors | One session per question/case |
| **Reviewer** | Commit diff inspection (`base..head`) in the current worktree (`owlgate review`) | First available candidate in `roles.reviewer` honoring `cross_family.reviewer` (`prefer_cross` default) and quota floors | Released when each round settles (`PASS` or `BLOCK`); the next round starts a fresh reviewer with re-review context. Kept open only for a reviewer question |

### Composable Rubrics

Attach role-scoped review and planning rubrics without modifying core prompt templates:

- **Three namespaced tiers**: built-in `owlgate/*` (`policy/rubrics/*.md`), personal global `user/*` (`~/.config/owlgate/rubrics/*.md` or `%APPDATA%\owlgate\rubrics\*.md`), and repository custom `repo/*` (`.owlgate/rubrics/*.md`).
- **Five built-in rubrics** (enabled at `advisory` by default, with deterministic severity capping below `blocker`): `owlgate/reviewer-lean-diff`, `owlgate/reviewer-new-comments`, `owlgate/oracle-plan-sharpen`, `owlgate/oracle-decide-premortem`, and `owlgate/responsibility-ledger`.
- **Zero-token prechecks & stage budget**: pure declarative diff prechecks (`diff_new_comments`, `missing_companion_path`, `min_added_lines`) skip irrelevant rubrics before dispatch, and `rubrics.max_tokens_per_stage` (default `800`) deterministically trims overflow `advisory` rubrics while preserving `blocking` ones.
- **Anti-tamper guardrails (`INV-18`)**: during `review` and `oracle` runs, `repo/*` rubrics load strictly from the trusted `base_sha` git ref (`owlgate policy test` previews working-tree rubrics locally), and any change under `.owlgate/rubrics/**` or relaxation of a `blocking` rubric triggers deterministic L2 human escalation.

</details>

## Orca Plugin Panel

Run `orca plugin install matrix7095/owlgate` on the intended host. Review the source, permissions and fingerprint that Orca displays before authorizing the trusted worker. Installing the CLI alone does not install the panel.

Open OwlGate with `Mod+Alt+G` in Orca. Start with **Worktree** to inspect a finding, **Project** to compare branches or **Host** to see requests for human input across repositories.

<details>
<summary>Inspect the timeline and configure review policy</summary>

The sidebar panel (`src/apps/plugin/panel.tsx`) acts as a quiet inspector following Orca's active worktree without duplicating conversation logs, and ships with compile-time bilingual UI (`English` / `Simplified Chinese`, following Orca locale or manual override):

- **Timeline view (3 scopes: `Worktree` / `Project` / `Host`)**:
  - **Review diagnostics**. Click **Review stats** in the footer to inspect the selected worktree, project or host for today, the last 24 hours or seven days. Preview a summary or select a round. Paired hosts only show visible timeline data. On the source machine, uniquely matched Codex and Antigravity rounds can show partial tool events and request usage. Identical calls do not establish wasted tokens. Only explicitly confirmed tool status lines can accompany a trace. Copying is manual.
  - **Sync and next steps**. Paired worktrees show when the timeline last synced. Saving settings does not reset that time. When the latest step needs human input, the worktree view suggests what to do. For recorded reviewer questions, Open terminal attempts to focus the existing terminal without restarting the agent. Older records use general guidance.
  - **Worktree**: reverse-chronological pipeline of Oracle plan reviews, Reviewer rounds, findings raised/resolved, disputes/arbitrations, model, duration, and `totalTokens`. Clicking a step expands finding fix criteria, evidence, repro commands, remaining prior blockers, copyable `owlgate why` recovery commands for blocked/human steps, direct session jump (`agent.resume` or terminal focus), and clickable file links (`editor.open`). Empty worktrees show an event-driven policy preview for the current diff.
  - **Project & Host**: roll-up views across worktrees in the current repository or across all repositories on the selected host, plus a collapsible **Last 30 days** project quality summary (reviews, first-pass rate, average rounds, median round time, multi-round blockers, frequent hotspot files, and rubric hit/overruled counts).
  - **Header, status bar & footer controls**: switch between the local machine and paired Orca environments (`env:<name>`), toggle the sidebar from the Orca status bar (`Mod+Alt+G`), start or end a time-bounded **delegation** (`Delegate` / `End delegation`), pause or resume reviews, and open **Settings**. Persistent status notices (offline, CLI missing/outdated, policy errors) stay distinct from transient action receipts.
- **Settings view (2 sub-tabs)**:
  - **Policy**: edit layered global and repository policy (`cross_family`, ordered Oracle / Reviewer candidate chains with effort levels, cached-model fallback with login-renewal/signed-out hints, round/token limits) with inline field validation and a docked Save/Discard bar (a failed save keeps your edits, and cleared overrides can be undone), manage composable **Rubrics** (`owlgate/*`, `user/*`, `repo/*` enforcement levels, stage token budget, and local template creation), configure per-agent **Quota Floor** (`quotas`), configure **Delegation** quiet windows (`IANA timezone`) and custom availability scripts, run a live **dry-run** (`policy test`), and write changes locally or on a paired host.
  - **Host & System**: manage **Agent Setup** (the OwlGate skill and session reminders per agent, `guidance`), toggle live **worktree status badges** (`badge`), choose UI language (`Auto` / `English` / `Simplified Chinese`), inspect plugin/CLI versions, install or reinstall the bundled CLI on local or paired hosts (with automatic idle cleanup for helper sync/model/install tabs), check GitHub release tags (read-only), and inspect/copy/export/clear redacted diagnostic logs.

</details>

<details>
<summary>Paired hosts, files written and uninstall instructions</summary>

### Paired-Host Execution & Files Written Outside the Plugin Directory

- **Paired-host terminal execution**: When you target a paired Orca environment (`env:<name>`), the plugin worker runs `owlgate ... --json` commands inside a temporary Orca terminal (`orca terminal create` / `read` / `close`) on that paired host to load status, dry-run policies, save `.owlgate/policy.yaml`, and update `presence` / `pause` (paired remote hosts must run a matching CLI protocol; outdated CLIs prompt you to sync). When you click **Install / Reinstall CLI** for a paired host, the plugin streams the reviewed CLI, policy/rubric, and prompt files already bundled inside the installed plugin package over that terminal and verifies their SHA-256 digest in a staging directory before moving them into place — it does **not** download executable code from GitHub at runtime.
- **PATH shims & state written outside the plugin directory**:
  - **Local Linux / macOS**:
    - `~/.local/bin/owlgate`: executable PATH shim marked with `# owlgate-plugin-shim` pointing to the plugin's bundled `bin/owlgate.mjs`. Existing unmanaged files or symlinks without the marker are never overwritten.
    - `~/.local/state/owlgate/`: local SQLite state (`owlgate.v1.sqlite`) and exported diagnostic logs (`logs/owlgate-diag-*.log`).
  - **Local Windows**:
    - `%LOCALAPPDATA%\owlgate\owlgate.cmd`: PATH shim marked with `rem owlgate-plugin-shim`. Existing unmanaged scripts or symlinks without the marker are never overwritten.
    - `%USERPROFILE%\.local\state\owlgate\`: local SQLite state and exported diagnostic logs.
  - **Paired remote Linux / macOS** (created only when you explicitly install/sync the CLI on that paired host):
    - `~/.local/share/owlgate/`: synced bundled CLI (`bin/`), default policies & built-in rubrics (`policy/`, `policy/rubrics/`), and prompt templates (`prompts/`).
    - `~/.local/bin/owlgate`: executable PATH shim marked with `# owlgate-plugin-shim` (existing unmanaged binaries or symlinks are preserved untouched).
  - **Paired remote Windows** (created only when you explicitly install/sync the CLI on that paired host):
    - `%LOCALAPPDATA%\owlgate\`: synced bundled CLI (`bin/`), default policies & built-in rubrics (`policy/`, `policy/rubrics/`), prompt templates (`prompts/`), and marker-guarded `owlgate.cmd`.
  - **Agent skill copies** (created only by **Install all** / **Install** under Agent Setup or `owlgate guidance install`, on the host you choose):
    - `~/.claude/skills/owlgate/` (and other Claude config directories in use), `~/.agents/skills/owlgate/` (shared by Codex, OpenCode and Pi) and `~/.gemini/config/skills/owlgate/` (Antigravity). Each copy carries `.owlgate-managed.json`. OwlGate updates or removes only its own unmodified copies, never symlinks or copies managed by other tools.
  - **Per-repository files** (created only when you run `owlgate init`, create a repo rubric template, or save policy settings):
    - `.owlgate/policy.yaml` when you save a repository setting, optional custom rubrics under `.owlgate/rubrics/*.md`, and, from `owlgate init`, either `.git/hooks/pre-push` or an `owlgate` command entry (`run: owlgate check-push --stdin`) under `pre-push:` in `lefthook.yml` when Lefthook is used.

### Uninstalling & Cleaning Up

1. Press **Remove all** under Agent Setup or run `owlgate guidance uninstall` on each host to remove reminders and OwlGate's skill copies. Then uninstall the plugin from Orca (`orca plugin uninstall owlgate` or via the Orca Plugins UI).
2. Remove only the plugin-managed PATH shim (after verifying it is a regular file containing the ownership marker, never deleting symlinks or unmanaged binaries), OwlGate's synced subdirectories, and optional state/logs on your local machine (and on any paired remote host where you installed the CLI):

**Linux / macOS:**

```bash
# 1. Remove the PATH shim only if it is a regular file (not a symlink) owned by OwlGate
if [ -f ~/.local/bin/owlgate ] && [ ! -L ~/.local/bin/owlgate ] && grep -Fxq '# owlgate-plugin-shim' ~/.local/bin/owlgate; then
  rm -f ~/.local/bin/owlgate
fi
# 2. Remove only OwlGate's synced manifest files (never following symlinks or deleting user files)
for rel in \
  bin/owlgate.mjs bin/owlgate.bundle.mjs \
  policy/default.yaml policy/l2-rules.yaml \
  policy/rubrics/reviewer-lean-diff.md policy/rubrics/reviewer-new-comments.md \
  policy/rubrics/oracle-plan-sharpen.md policy/rubrics/oracle-decide-premortem.md \
  policy/rubrics/responsibility-ledger.md \
  prompts/reviewer.md prompts/oracle-plan.md prompts/oracle-decide.md prompts/oracle-arbitrate.md; do
  sub="${rel%%/*}"
  p="$HOME/.local/share/owlgate/$rel"
  parent="$(dirname "$p")"
  if [ ! -L "$HOME/.local/share/owlgate" ] && [ ! -L "$HOME/.local/share/owlgate/$sub" ] && [ ! -L "$parent" ] && [ -f "$p" ] && [ ! -L "$p" ]; then
    rm -f "$p"
  fi
done
rmdir ~/.local/share/owlgate/bin ~/.local/share/owlgate/policy/rubrics ~/.local/share/owlgate/policy ~/.local/share/owlgate/prompts ~/.local/share/owlgate 2>/dev/null || true
```

**Windows (PowerShell):**

```powershell
$ogDir = Join-Path $env:LOCALAPPDATA "owlgate"
# 1. Remove owlgate.cmd only if it is a regular file (not a symlink) containing the ownership comment
$shim = Join-Path $ogDir "owlgate.cmd"
if (Test-Path -LiteralPath $shim -PathType Leaf) {
  $item = Get-Item -LiteralPath $shim -Force
  if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    if ((Get-Content -LiteralPath $shim) -contains 'rem owlgate-plugin-shim') {
      Remove-Item -LiteralPath $shim -Force
    }
  }
}
# 2. Remove only OwlGate's synced manifest files (never following symlinks or deleting user files)
$manifestFiles = @(
  'bin\owlgate.mjs', 'bin\owlgate.bundle.mjs',
  'policy\default.yaml', 'policy\l2-rules.yaml',
  'policy\rubrics\reviewer-lean-diff.md', 'policy\rubrics\reviewer-new-comments.md',
  'policy\rubrics\oracle-plan-sharpen.md', 'policy\rubrics\oracle-decide-premortem.md',
  'policy\rubrics\responsibility-ledger.md',
  'prompts\reviewer.md', 'prompts\oracle-plan.md', 'prompts\oracle-decide.md', 'prompts\oracle-arbitrate.md'
)
if ((Test-Path -LiteralPath $ogDir -PathType Container) -and -not ((Get-Item -LiteralPath $ogDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
  foreach ($rel in $manifestFiles) {
    $subDir = Join-Path $ogDir ($rel.Split('\')[0])
    $p = Join-Path $ogDir $rel
    $parentDir = Split-Path -Parent $p
    if ((Test-Path -LiteralPath $subDir -PathType Container) -and -not ((Get-Item -LiteralPath $subDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -and (Test-Path -LiteralPath $parentDir -PathType Container) -and -not ((Get-Item -LiteralPath $parentDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      if (Test-Path -LiteralPath $p -PathType Leaf) {
        $f = Get-Item -LiteralPath $p -Force
        if (-not ($f.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
          Remove-Item -LiteralPath $p -Force
        }
      }
    }
  }
  foreach ($dir in (Join-Path $ogDir 'bin'), (Join-Path $ogDir 'policy\rubrics'), (Join-Path $ogDir 'policy'), (Join-Path $ogDir 'prompts'), $ogDir) {
    if ((Test-Path -LiteralPath $dir -PathType Container) -and -not ((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      if (-not (Get-ChildItem -LiteralPath $dir -Force)) { Remove-Item -LiteralPath $dir -Force }
    }
  }
}
```

**Optional — erase local review state & exported diagnostic logs** (only run if you do not want to keep review history):

```bash
# Linux / macOS
rm -rf ~/.local/state/owlgate
```

```powershell
# Windows (PowerShell)
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue "$env:USERPROFILE\.local\state\owlgate"
```

3. In repositories where you ran `owlgate init`, optionally remove `.owlgate/policy.yaml` if present and clean up hooks and branch protection:
   - If the repository uses **Lefthook** (`lefthook.yml`), remove only the `owlgate` (`run: owlgate check-push --stdin`) command entry under `pre-push:` while keeping your other hooks intact (and re-run `lefthook install` if needed).
   - Otherwise, remove `.git/hooks/pre-push` only if it invokes `owlgate check-push` (or remove only the `owlgate` line if you share the hook with other checks).
   - If you are retiring OwlGate completely on the repository and `owlgate/review` is a required branch-protection status check, remove `owlgate/review` from the default branch's required status checks in your Git forge (GitHub / GitLab / Gitea) so pull requests are not blocked waiting for it.

</details>

## Documentation

- [How agents work with OwlGate](./agent-workflow.md)
- [Architecture and code map](../../ARCHITECTURE.md)
- [Brand and documentation guidelines](../design/identity.md)
- [Getting Started](./getting-started.md)
- [Forge Integrations (GitHub / GitLab / Gitea / generic-git)](./forges.md)
- [Time-limited delegation and reports](./overnight-autopilot.md)
- [Architecture & Extending Policy](./extending.md)
- [Protocol, Schemas & Storage](../protocol.md)
- [ADR-0003: Oracle + Reviewer Policy Layer](../adr/0003-oracle-reviewer-policy-layer.md)
- [ADR-0010: Composable Rubrics](../adr/0010-composable-rubrics.md)
- [ADR-0012: Drop Legacy Compatibility Shims](../adr/0012-drop-legacy-compat-and-simplify-architecture.md)
- [ADR-0014: Multi-Worktree Re-Review & Concurrency](../adr/0014-multi-worktree-rereview-and-concurrency.md)
- [Maintaining Showcase Docs & Plugin Assets](./maintaining-showcase.md)
