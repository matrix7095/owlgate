# Changelog

## 6.0.18

### Patch Changes

- d25f333: Keep local reviews visible in `status` and `why HEAD` after adding the first Git origin. Separate checkouts with the same folder name keep their own local history.
- 05d9829: A clone that lacks another clone's blocked commit can start a full review at round one. Returning to a clone with its own unresolved review preserves its blockers and round count.
- c6222c4: You can arbitrate a blocked review after an independent review or skip in another clone on the same branch. OwlGate still refuses if a newer review covers the same change or it cannot verify that the histories are independent.
- dca7bb0: The project-improve skill now reads how its earlier submissions ended before it explores, and posts at most three findings per run. Each finding must say who meets it in ordinary use, so a condition that can only be constructed is recorded and left unposted. A larger change, such as replacing a component, is raised as one proposal with a disposable prototype and measurements for the owner to decide.
- d3f3cb3: A temporary status failure after a paired CLI auto-update no longer leaves a false unmanaged CLI warning. OwlGate waits for a fresh version check without installing again.
- 369063f: When `owlgate config promote` fails, report which policy files were written and how to check both layers before retrying. An error writing the repository file can leave the new global defaults in effect.
- d000c66: Show sibling reviews and their blockers in project reports for worktrees with a bare or separate Git directory. Reports exclude unrelated live checkouts and conflicting recorded sources. For local reviews without a recorded source, the current Git layout cannot identify a previous repository at the same path.
- 7830990: Start a fresh reviewer when the retained session reaches `review.rotate_after_tokens`. If usage cannot be verified for that session, the other reuse rules still apply.
- bd731b7: Independent clones on the same branch keep their own blockers and round counts after a fetch. A review skip affects only the current checkout, and reviewers receive arbitration guidance only for the same change.
- b8862e2: Start a fresh reviewer session when a fix changes the selected reasoning effort. For re-reviews, `owlgate why` distinguishes the policy selection from the effort requested at launch and marks the effective effort as unconfirmed.
- 6e94e73: Keep a first-round PASS in review quality reports after a later manual skip. The current case still shows as skipped, and the skip counts once in activity.

## 6.0.17

### Patch Changes

- 875f925: Keep the latest review preview visible when you return to an empty worktree after refreshing another worktree on the same host.

## 6.0.16

### Patch Changes

- 600d610: Keep the availability script test in personal settings independent of the terminal's repository on local and paired hosts. Run `owlgate presence test-script --global` to reproduce this check from the CLI.

## 6.0.15

### Patch Changes

- c4cd07a: Use the downloaded bundle's filename in the GitHub release checksum so `sha256sum -c` works with both files in the same directory.
- 8ce57b2: Make the sample question concrete: a named converter, last week's Rust rewrite that needed no question, and a 40-line flag that does.
  
  Say what the project is after: improvement that follows agent capability, community practice and new frameworks without the owner stepping in, stated as a goal.

## 6.0.14

### Patch Changes

- 37edc7c: Make OwlGate easier for agents to find and assess: `llms.txt` now says when it fits, what it requires and how to install it, the site home page carries structured data and a descriptive title, and the package lists more search keywords.
- a30e80e: Replace the sample owner question in the README, the site and the catalog screenshot with a simpler one (translate one page, or keep every page in two languages), and shorten the noodle shop story.
- 54b8b9a: Use a format converter as the sample project: a Rust rewrite, new formats and fixes go ahead, and extracting JSON fields is the question for the owner. The lead paragraphs and the noodle shop story now make the same point: what matters is whether a change stays on the goal, whatever its size.
- ca78e9c: Add version, CI and license badges to both READMEs and link the stability policy.
- 7cca2f6: State the project scope in terms of agent-led improvement, and say in the README, the start page and the agent index that OpenCode and Pi are supported as well as Claude Code, Codex and Antigravity.

## 6.0.13

### Patch Changes

- f25c59e: The README and site home page now show the install command, a sample owner question and when OwlGate fits. The Orca cover names time-limited delegation.
- 9f5f0a6: Keep the home page buttons on the first screen of laptop-sized windows now that the first screen shows the install command.
- 8ca24bc: CLI and local panel status and policy previews now compare against a remote-only default branch such as `release/stable` without requiring a local tracking branch.
- 61a1803: The local panel now shows pending changes when a staged edit remains after the working file is restored to HEAD. Net line counts stay at zero, matching CLI status.
- e82fe92: The package and Orca listing descriptions now lead with what OwlGate is for: agents keep improving a project while the owner sets the direction. The guides call the features independent code review and time-limited delegation. Existing links keep working.

## 6.0.12

### Patch Changes

- 80188ac: Before the first commit, status, the local panel and policy previews now count the current contents of staged files and exclude files deleted from the working tree.

## 6.0.11

### Patch Changes

- 2beba82: Refresh the Orca listing and publish English and Simplified Chinese guides. The new examples show how agents can improve a project, how OwlGate checks plans and commits, and which decisions stay with the owner.

## 6.0.10

### Patch Changes

- 98a08dc: Paired settings now show the host's global policy validation errors on direct reads and in status snapshots. The raw global layer remains available for inspection.

## 6.0.9

### Patch Changes

- 64de174: Show the last worker contact in forwarded status after three minutes without confirmation, even when the ledger has no new writes.
- e9b3afa: Keep the original plan file and repository in confirmation retry commands, even when paths contain spaces or quotes. Reject extra `oracle plan` arguments before starting a review.
- e35f96b: Link each review in `owlgate report` to its recorded plan approval when multiple checkouts approved the same plan. Show unconfirmed coverage when the receipt conflicts with the records. Reviews without receipts keep their existing matching rules.

## 6.0.8

### Patch Changes

- b4885df: Keep an active review's slot when a later request has a shorter timeout. Other worktrees wait for capacity, and a second review in the same worktree returns `REVIEW_IN_PROGRESS`.

## 6.0.7

### Patch Changes

- fa9f784: Fix `report --project` and `report --repo-root` mixing results from POSIX repositories whose names differ by a trailing space.

## 6.0.6

### Patch Changes

- 269ef43: Fix `config path --repo-root` returning a policy path for broken Git files or a worktree that Git redirects to another directory.
- 4f8df25: Retrying `owlgate decide-review <case_id> --rollback` after a failed ledger write now preserves later independent commits. OwlGate records a verified earlier Git rollback without running it again. If it cannot verify the result, it asks you to inspect the worktree before confirming.

## 6.0.5

### Patch Changes

- 67a4dc7: `owlgate decide-review <case_id> --rollback` now leaves an existing Git operation untouched, even in a clean linked worktree. Finish the operation and retry `--rollback` to undo only the decision's commits.

## 6.0.4

### Patch Changes

- 8bba517: Let a supervised Orca worker ask its original reviewer to correct an invalid answer. OwlGate checks the corrected reply against the same commit and deadline.

## 6.0.3

### Patch Changes

- dd175cc: After a rollback, `owlgate decide-review <case_id> --accept` now reports that the decision was already rolled back. It preserves the original review time, and retrying `--rollback` skips compensation.

## 6.0.2

### Patch Changes

- 24f2b61: Show that automatic decisions are unavailable when OwlGate cannot load the policy. After the policy is fixed, an unexpired grant works again unless the owner revoked it.
- 74e7160: Follow `owlgate why <case_id>` from the morning report to see the delegated choice, its rationale and whether it is pending review, accepted or rolled back. The CLI also shows recorded confidence and a compensation summary when available.

## 6.0.1

### Patch Changes

- 923b564: Show `owlgate presence status` before the first commit. The CLI explains why it cannot verify delegation for the current branch and leaves existing grants unchanged.

## 6.0.0

### Major Changes

- a3b6abd: Manual delegation now lasts until expiry or revocation. Use `owlgate presence delegate --for 4h --repo` to grant it. Pause, repository policy, protected operations and model quotas still apply.
  
  Upgrade the CLI and plugin together. Retire `presence resting`, `--max-decisions` and `delegation.max_decisions_per_lease` in your scripts and settings. Older grants require an explicit new grant. Decision history is preserved. The shared status format is now version 2.

## 5.4.18

### Patch Changes

- d105177: Keep the status bar on the focused workspace even with the panel closed. Protect delegation targets and unsaved policy changes when switching hosts or repositories, and keep settings feedback in sync with the latest request.

## 5.4.17

### Patch Changes

- 0f64d00: Add a reusable brief for independent project research and a worked example of checking how fewer queries in one step affect the next caller.
- 75b45c4: Keep paused reminders off when a new agent's hooks fail to install, even if OwlGate installs its skill or updates another agent's existing hooks.
- 0babfa9: Check both paths of a rename for review risk. Moving a protected rubric into docs now requires human review and triggers a push reminder. Each edit still counts once.
- 316ec41: The session reminder now directs agents to resolve routine choices themselves and call `owlgate oracle decide` for a tie between authorized, reversible options. The command checks current delegation without a separate presence check.

## 5.4.16

### Patch Changes

- 4c9dce7: The Orca push reminder now checks the worktree that the command pushes. When an agent runs `git -C ../other push` or `cd ../other && git push`, the notification is about that worktree's commit, not the commit of the worktree where the agent runs. A line that pushes several worktrees gets one check for each.

## 5.4.15

### Patch Changes

- 4636d06: Use English for CLI guidance, worker instructions, copied answers and documentation in either panel language. Check for applicable owner answers before asking again and compare reversible choices against the requested outcome. Existing confirmation and delegation rules still apply.

## 5.4.14

### Patch Changes

- 4cd789e: The panel now draws every card, drawer, hint and receipt in one of five shared looks, lines up the running step with the other steps, uses Orca's own arrows on rows that open in place, and shows the time, token and issue totals one size larger than their labels. The totals now stand in a card of their own, what waits for you on the Host tab and delegated decisions to review stand in a filled block above the list, and the Policy tab groups its sections in cards like the Host & System tab.

## 5.4.13

### Patch Changes

- ab7246a: Settings page: the open Versions section no longer repeats its summary line, and it says what to do when automatic updates are on but the CLI is still old. The Agent setup title lines up with the rows below it, all switches use one row layout, a background refresh no longer greys out the reminder switch, and every section of Host & system has the same frame. The open Loop section explains its fields instead of repeating the summary, and the save bar points to the marked fields instead of repeating their error.

## 5.4.12

### Patch Changes

- e4c1c70: Manual arbitration now reports the review state and how to proceed when a review failed or needs human input. It no longer reports a pass for these cases.

## 5.4.11

### Patch Changes

- 305df6c: Review all unpushed commits on a known default branch even when the remote has another name. If a remote exists and the review base is unknown, review stops before dispatch. Fetch the default branch and restore the remote HEAD, or supply a verified `--base`. A review covering only part of a push no longer suppresses its reminder.

## 5.4.10

### Patch Changes

- 221f9d7: Keep unresolved blockers visible as leads during a fresh full review after a verified rebase or interrupted follow-up. Count valid blocked rounds and decided arbitrations toward the existing limits.

## 5.4.9

### Patch Changes

- 9ca65a0: Count recorded owner confirmations with the length of `data.planConfirmations` in `owlgate report --json`. Each entry links the approval to the pending plan round and gives the time OwlGate recorded it.

## 5.4.8

### Patch Changes

- f7d0187: `owlgate review` now reports the current round's non-blocking notes when Oracle arbitration grants a PASS. After rework, PASS results count earlier notes separately and mark them as unverified this round.

## 5.4.7

### Patch Changes

- 0fd8dbf: Repository leases now apply to linked worktrees without granting access to independent local repositories with the same folder name. If you still want to delegate in a local repository, grant a new lease there. Older leases identified only by the folder name no longer authorize decisions.
- 0e25468: Failed quota reads now report an error and preserve the last successful snapshot until its original expiry. A successful empty result still clears the previous quotas.
- 46fd507: When OwlGate publishes a reviewer PASS after a push or repeats it for the same commit, `owlgate/review` keeps the review summary, the case ID and the original `[same-family]` marker when present.
- d31d4d2: `owlgate report` now removes a question from pending work when the plan records the owner's choice for that question and Oracle returns `NO_CHANGE`. The original question stays in history.

## 5.4.6

### Patch Changes

- 52d1785: When a model probe times out, OwlGate now falls back to the newer catalog for that agent even if an earlier batch of probes finished last.

## 5.4.5

### Patch Changes

- a95bb10: Project reports separate repositories that share a short name and keep matching history when the remote switches between HTTPS and SSH. The discovery guide explains how to check shared tools against each caller's needs.

## 5.4.4

### Patch Changes

- 50f7805: Agent Setup now keeps the reminder switch and status visible while hiding the list when all agents are ready. It opens when setup needs attention, puts affected agents first and groups notices about externally managed skills.

## 5.4.3

### Patch Changes

- c2e8328: Stop listing an Oracle question as pending in the handoff report when the approved plan records the owner's choice for that question. The original question remains available in history.

## 5.4.2

### Patch Changes

- 897b3e1: Stop listing answered reviewer questions in the report after OwlGate recovers the original verdict. Any blockers from that verdict still appear.
- 059c619: Shorten startup reminders and skip rules already declared in Git for each agent. Resumed sessions avoid repeating unchanged defaults. The operator skill now links to separate task guides.

## 5.4.1

### Patch Changes

- 7ddc93a: The project-improve skill suggests questions about user workflows, engineering practices and project health. Agents choose their own research methods and can use the skill without a particular search service.

## 5.4.0

### Minor Changes

- 5d8dc6a: Users and authorized agents can pipe the latest stable GitHub release into `owlgate upgrade --apply` to update an existing paired CLI in place. `owlgate upgrade --check --json` stays read-only and reports the command when supported.

## 5.3.12

### Patch Changes

- f05371e: The project-improve skill now looks for engineering practices beyond the project and checks their relevance against local evidence about architecture, maintenance and test feedback.

## 5.3.11

### Patch Changes

- b0597e9: The project-improve skill now asks agents to trace successful tasks, investigate new capabilities and explain which opportunities the evidence supports or rules out.
- 6a1916b: `owlgate review --pr` now resolves pull request links for the current repository and stops if it cannot determine the target branch. A failed lookup no longer reviews the default branch range.

## 5.3.10

### Patch Changes

- 3d11f30: `owlgate report` now counts the original Oracle dispatch once. Confirming an unchanged plan no longer adds a model round or a missing session ID to the report.
- 002bc2a: `owlgate why --help` now says that the command also shows a question that waits for the owner, as it has since 5.3.0.

## 5.3.9

### Patch Changes

- 9a30424: After answering a reviewer in Orca, run `owlgate review` as soon as the reviewer finishes. OwlGate can now validate the original answer without starting a second reviewer when the first full review is still within its deadline and the review inputs match.

## 5.3.8

### Patch Changes

- 08e1d8d: Check Oracle effort against the levels listed by Orca before starting a worker. `owlgate doctor` and policy previews now explain why a combination is unavailable, including when the default `xhigh` is unsupported.

## 5.3.7

### Patch Changes

- 93bbf66: Review and Oracle now skip model catalog queries for agents with no enabled candidates in either role. Both roles still warm each other's fallback catalogs.

## 5.3.6

### Patch Changes

- 9fb5206: Use the executable named by `ORCA_CLI_COMMAND` so version checks and CLI calls reach the Orca build that started the session.

## 5.3.5

### Patch Changes

- 2ddffa9: Keep the local panel's project and daily token totals from dropping earlier sessions when a review spans multiple sessions.
- 6524754: Keep review and Oracle cleanup scoped to the worker dispatch. If Orca cannot confirm a stop or release, OwlGate leaves the terminal tab open to protect reused terminals and other panes.

## 5.3.4

### Patch Changes

- 6fa6cf6: Time out when Orca reports completion at or after the worker deadline. A late review can no longer approve a commit or supply a reusable PASS.

## 5.3.3

### Patch Changes

- 68119aa: Keep the recorded session ID when a review falls outside Orca's recent history. The local timeline no longer counts a nearby session's usage or resumes that session.

## 5.3.2

### Patch Changes

- 5750ea8: Handle Orca `worker-start` `state: "starting"` receipts as live workers across `review` and `oracle` runs, wait for agent readiness and completion (or stop cleanly on timeout), surface `blockedReason` in progress output, and recognize `workerState: "starting"` while polling.
- d3fd6d2: Keep each rubric's `enforcement` and `paths` override vs global inheritance intact when clearing project overrides and clicking Undo, and refuse to offer Undo with a pre-click warning when connected to an older CLI that does not report per-field rubric origins.

## 5.3.1

### Patch Changes

- a56902a: Show passed and skipped worktrees separately in project and host totals. Keep worktree names, issue counts and settings controls readable in a narrow sidebar.
- 8cf7512: `owlgate status --json | head` no longer ends with a Node.js stack trace (`write EPIPE`). When the reader closes the pipe early, the command keeps its own exit code.
- 8cf7512: Pushing a reviewed commit to a branch of `origin` now publishes `owlgate/review` by itself, so `owlgate review --sync-only` is needed only when that did not work. When `--sync-only` cannot publish a PASS but a plain `owlgate review` can, the refusal says so. OwlGate also collects its reviewers' mail faster, so Orca sends fewer reminders for mail that is already handled.

## 5.3.0

### Minor Changes

- 4d5769c: When Oracle needs your decision, the panel now shows the question itself: what to decide, why it is yours, every option with its trade-offs, which one Oracle recommends and what happens without an answer. "Copy answer" puts your choice on the clipboard, ready to paste into the original conversation. `owlgate why <case>` prints the same question. A paired host with an older CLI keeps the short pointer until it is updated.
- 274ed3e: The panel uses one word for one thing. "Active" in the header is now "Ready", because it only means that the host answers. "Online" is now "Not delegated". Granting and revoking a "lease" is now starting and ending the delegation, and the drawer says how many small decisions the agents may settle, from your own setting. "Pause dispatch" is now "Pause reviews". In Chinese, the two terms for a machine now use one term for a host.
  
  Clearing the overrides of a repository can be undone from the receipt, and the button says first when something cannot come back. A save that fails keeps your edits, so you can save again.
- db82df7: The three scopes and the two settings pages are real tabs now, so the arrow keys and screen readers know them, and your theme color stays for what you can do. The gear is neutral too.
  
  A worktree without reviews names one command, `owlgate review`, and says who would review your changes now. A project row says each state once. "Review stats" in the footer opens the review data, which used to hide behind the version number, and its list shows local times.

### Patch Changes

- 92462d9: Clarify that project-improve posts qualifying Issues or evidence directly when permitted and skips other findings without drafting them.
- 78e8b42: The panel no longer says things that are not so. A push only reminds, so an empty worktree now says what a review would do. A plan that Oracle finds not worth doing reads "Not worth it", with the whole reason and when to look again, and no longer looks passed. Old data of a host that cannot be reached shows no spinner. A failed first load names one way on. In the settings, the button that drops unsaved changes looks like a button, and two fields side by side stay level when one shows an error.
- 942a1bd: The settings say why they cannot be changed: "Syncing. You can edit when it is done", with the day of the data, or that the host has to answer first. Model names stay readable meanwhile. A model without quota reads "skipped for now", also when it is the first one. A new candidate starts with a model that is not in the list yet. The update button names the version, and copies the approval command when the new version needs one. The plugin looks for a new version every six hours while Orca runs, not only at the start. The status bar says "Syncing" when the panel does. In English, old data reads "Last synced", with the day when it is not from today.
- a413826: The host view lists what waits for you on top, with the project and the reason, so it no longer hides at the end of a long list. The filter "Needs attention" is now called "Not passed", because it also shows blocks that the agents fix themselves. The status bar says how many wait for you instead of "Online".
- 9e4bcba: Reject impossible calendar dates and ambiguous non-ISO input in `report --since` so the report cannot silently start on a different day.
- a2ccd63: The plugin page shows the panel as it looks now, with eight hours selected for the overnight delegation. In the README and on the site, every command and sentence of the quick start has a copy button.

## 5.2.12

### Patch Changes

- d224a07: Give external agents a standalone project-improve skill to research opportunities, check existing discussions and hand off evidence before plan review.

## 5.2.11

### Patch Changes

- 5c142f5: The built-in comment rubric no longer advises removing comments that give a reason or constraint which the code cannot show. The reviewer leaves them alone and still points out redundant, obsolete and excuse comments.

## 5.2.10

### Patch Changes

- e5f0ff3: Several older defects are fixed. OwlGate waits as long as Orca asks before the next command on a paired host, also beyond a minute and on every way to send it. A policy that Git cannot read is reported and no longer counts as no policy. The panel says when a rubric file could not be opened, and no longer shows "syncing" after a finished CLI install. A terminal tab that cannot be read is closed. After a PASS by arbitration, the hint to publish the commit status no longer leads in a circle.

## 5.2.9

### Patch Changes

- 2cd9278: The source of OwlGate has a new structure. Commands, settings and the panel work as before, and nothing has to be done. Late answers of a host no longer replace newer ones, and a paired host that asks for a longer wait no longer gets a command twice.
- a3cd890: When Orca asks to wait before the next command on a paired host, OwlGate now waits for the whole host. Before, a second way to ask could send again too early.

## 5.2.8

### Patch Changes

- b4cbbdc: A PASS reached by Oracle arbitration now reports whether `owlgate/review` was published, like every other PASS (`forgeStatus` in JSON, a note in text). When the commit was not on the remote yet, the note says to push and run `owlgate review`, which publishes the PASS without starting a new review. `review --sync-only` points to the same command when it refuses such a PASS.

## 5.2.7

### Patch Changes

- 88e3b71: The usage guide now says that while plan confirmation is on, a plan counts only after the owner confirms it, also one that Oracle approved before the switch was turned on.
- be093f2: The plan reminder at the start of a turn no longer fires for a new folder that holds only Markdown. Before, it saw the folder name instead of the files in it, and a folder with a non-ASCII name was read as escaped bytes. Code in a new folder still gets the reminder. The check also no longer rewrites the Git index while the agent works.

## 5.2.6

### Patch Changes

- 2911a5d: An approval now covers exactly the plan text that Oracle read. Editing the plan file, moving the remote, amending the commit or switching the branch while Oracle runs no longer yields an approval. While plan confirmation is on, an approval that the owner did not confirm no longer counts in `owlgate review`. A new note can no longer take the place of an open blocker, and approvals that an earlier release gave although a blocker was unanswered must be judged again.

## 5.2.5

### Patch Changes

- 016e686: Close four more gaps in plan approvals. An approval or a waiting confirmation no longer counts after the remote moved to another host, and a waiting confirmation or an optional plan no longer counts after its commit was amended or rebased. If Oracle approves a plan without answering every open blocker, it is asked once more, and otherwise the plan stays in rework and `data.stillOpen` names what is missing. Open plans that were judged before 5.2.0 need one new review.
- 94c3778: The README, the docs site, the plugin page and the guides now start from two problems of agents that improve a project on their own, and say who does what: you set the direction, agents make the improvements, and OwlGate reviews the plan and has another agent review the code. They show an improvement that an agent started itself (PR #357), and keep apart what is available now, what was done once and what is not verified yet. Agents get one page with "Start here", "Set up a project", "Improve a project" and what each answer means, and the site has an `llms.txt`. The operator skill opens with the same choices. No command or setting changes.

## 5.2.4

### Patch Changes

- 6617496: Close gaps in plan approvals. A plan no longer passes the round limit while another open blocker was left out, and `data.stillOpen` names that blocker. `owlgate pause` now also stops a retry and a review that waited for a slot. Two clones of one repository no longer share answers for the same plan file. `oracle plan` returns an old approval only while `owlgate review` still accepts it, so an amended or rebased approval commit needs a new one. Changes to an owner decision or to your own plan rubrics now lead to a new review.

## 5.2.3

### Patch Changes

- a6dc0dd: `owlgate review` now gives the reviewer the plan that the commits name with `OwlGate-Plan`. Before, it always used the latest approved plan of the branch, which could belong to the next task. Commits without that line work as before.
- 59ac7f7: The picture of the plan review answers in the usage guide and on the docs site now shows `NO_CHANGE` as well.

## 5.2.2

### Patch Changes

- 96568a4: OwlGate collects its reviewers' completion notes before Orca reminds the calling agent more often. It now reads the delivery time with one Orca command instead of two, so slower machines stay within the time limit. Before, the agent there got an extra turn after most reviews just to read a note that needed no action.
- f00a38e: The agent workflow guide now has one procedure for improving a project, for owner requests and for ideas that an agent finds: start from facts, study one thing, submit the plan, check again before every outward write and close in the original task. It covers moved responsibilities, a changed scope, hand-over to another agent and promises to look again. The operator skill points to it. A one-line change that moves a responsibility needs a plan review.

## 5.2.1

### Patch Changes

- 6c42d35: `owlgate doctor --json` now reports the Project Scope of the default branch in `data.scope`, with the commit, path and reason, and writes nothing to the project. `owlgate init` no longer creates a `.owlgate/policy.yaml` that changes no setting, so the first `owlgate review` is not stopped by an uncommitted file. `policyCreated` stays in the output and is always `false`. Sessions in a project without a scope no longer ask the owner to write one. An invalid scope is still named, without quoting text from the repository. The setup steps now live in one place, the agent workflow guide, and work without the skill.

## 5.2.0

### Minor Changes

- 135838f: `owlgate oracle plan` can now answer `NO_CHANGE` (exit 1) for a plan that is not worth doing. The answer gives the reason and the condition for looking again, and no commit trailer. Resubmitting the same plan under the same conditions returns the stored answer without a new Oracle run. When an earlier stop is linked to a plan, Oracle sees its reason, and an approval must say what changed. `status`, `why` and `report` show stopped plans. Tools that read exit code 1 as "revise" must read `data.result` instead.

## 5.1.4

### Patch Changes

- 7a016cc: `owlgate presence resting --for` and `owlgate presence online --for` now reject durations longer than 36500 days with a clear message. A very long value such as `99999999999d`, on the command line or in `delegation.default_lease_ttl`, used to fail with "Invalid time value".
- d62c76b: `owlgate dispute` now refuses to run inside an active OwlGate worker, like `owlgate oracle`, so a Reviewer or Oracle worker can no longer start a nested arbitration. `owlgate policy test --paths` now reads `./src/a.ts` and `src\a.ts` as `src/a.ts`, so the preview matches the same rules a real review would.
- 6debd1c: The usage guide now shows what the push check does since 5.0 in one picture: a reviewed commit pushes quietly, an unreviewed one pushes with a reminder, and an agent's force push to `main` or `master` is denied. It also no longer says that a project scope change "cannot be pushed"; `owlgate review` stops on it and the push check reminds.
- 4954ff6: A plan approval or a review PASS is no longer reused after the project scope on the default branch changes. `owlgate oracle plan`, `owlgate review`, `--sync-only`, the push check and arbitration all compare the scope that was judged with the scope in force, and judge the work again when they differ. Unrelated commits on the default branch still reuse earlier results. Reworking a plan keeps its round count only while it is the same plan: a new goal under the same heading gets a full first review, and a new blocker is no longer turned into an approval at the round limit. A plan confirmation now needs the exact waiting plan with one answer appended, so an edited deadline or object no longer passes. Oracle questions and unusable answers in a later round stay visible in `owlgate status --attention`, and an invalid scope is reported with its reason. The round limit and the rubrics that judge a plan now come from the default branch and your global policy, so an uncommitted or unmerged edit of `.owlgate/policy.yaml` no longer changes them.

## 5.1.3

### Patch Changes

- 941ee8d: Plan reminders now say that a rule in the repository's instructions, or else in yours, replaces the default threshold for when a plan is needed. Plan confirmation and required plan evidence still apply.

## 5.1.2

### Patch Changes

- 259f71b: `owlgate review` on the default branch now covers every commit that is not on `origin` yet. It used to review only the last commit and then report the whole push as reviewed.
- 1851fdb: The Orca plugin page now leads with one benefit, another agent checks your commits before you push, and shows three panel screenshots. The README starts with the plugin install command and a real bug that a review caught in this repository.

## 5.1.1

### Patch Changes

- acd95ad: A review or arbitration that finishes late no longer overwrites a newer result. If you run `owlgate review --skip`, or a newer round passes, while an older run is still working, the newer result stays and the older run reports that it was replaced.
- 4738035: The `owlgate/review` commit status keeps the case ID and the `[same-family]` marker when the summary is long. Both used to be cut off with the end of the text.

## 5.1.0

### Minor Changes

- 45f76ce: `owlgate status --json` now carries `snapshotVersion`, and the panel checks the data it gets from a paired host. If a host sends data the plugin cannot read, the panel names the problem and says which side to upgrade. It no longer shows a guessed state such as BLOCK. Hosts with an older CLI keep working.

## 5.0.0

### Major Changes

- c633a8b: Push checks now remind instead of block. `owlgate check-push` and the pre-push hook print a reminder for each unreviewed commit and exit 0. The Orca plugin shows a notification and lets the command run. An agent's force push to `main` or `master` stays blocked. `owlgate init` no longer changes branch protection. To make reviews mandatory, require `owlgate/review` on your Git host.

## 4.13.1

### Patch Changes

- 8d2b5cc: Read Orca CLI output more carefully: one malformed entry no longer empties the agent or model list, and an error message with Chinese text no longer shows broken characters when it arrives in pieces.
- dea4b62: Plan sections after a one-line triple-backtick code span, including `## Owner decision`, are no longer missed, and headings such as `C#` keep their `#`. Findings Oracle already overruled stay overruled when the reviewer wrote the file as `./path` or an absolute path. Diffs and author notes can no longer close their own quoted block in a review prompt.
- db8bd75: Handle repositories in Git's SHA-256 format: the push check lets branch deletions through and applies skip rules to new branches, and delegated decisions accept and roll back full 64-character commits.

## 4.13.0

### Minor Changes

- ad95d2a: Publish a verified PASS without starting a new review with `owlgate review --sync-only`. Show review history, worker status and timing more clearly.

## 4.12.9

### Patch Changes

- 483d51b: Show the repository name first in Orca review tabs so simultaneous reviews of different repositories are easier to distinguish.

## 4.12.8

### Patch Changes

- 5bd3fb3: Distinguish plan confirmation from owner decisions and refresh paired status when an agent waits. Reduce worker polling output, report stopped or failed workers, respect retained terminals and offer read-only Orca history from `owlgate why`.

## 4.12.7

### Patch Changes

- 889bcf1: The README (English and Chinese) is now a short landing page: what OwlGate is, the two walkthroughs, the three tasks and a minimal quick start. Everything else moved unchanged to the new usage guide (`docs/guide/usage.md`, `usage.zh-CN.md`), which the docs site now reads.

## 4.12.6

### Patch Changes

- d692df4: The README and docs-site panel images are now drawn from the real panel code by Orca's own renderer, and every `panel.check.ts` scenario has a committed baseline that CI compares on each pull request (`pnpm run panel:check`, `pnpm run panel:update`).

## 4.12.5

### Patch Changes

- db1467d: Redraw the README walkthrough GIFs and panel views in code at 2x, so every showcase image renders through `pnpm run media` and shows the current version.

## 4.12.4

### Patch Changes

- 0635f8e: README (English and Chinese) explains the `CONFIRM` plan result and shows the four plan review answers in a new image. The catalog cover and the model routing example are redrawn from code in one style, and the docs site shows the new image on the plan page with lightly raised task cards. README images render at 2x for sharp text, and `pnpm run media` / `pnpm run media:check` re-render them and compare them, with headless screenshots of the docs site.

## 4.12.3

### Patch Changes

- d5b68a5: Installing or removing guidance hooks, and changing the global policy, now write through a symlinked config file (for example one kept in a dotfiles repo) instead of replacing the link with a plain file. A repo policy symlink is still never followed.

## 4.12.2

### Patch Changes

- 6a5a615: Show where to register the Orca CLI when OwlGate cannot find it, and let users retry remote host discovery without leaving the panel.

## 4.12.1

### Patch Changes

- 1e3e61b: File names that git quotes in diffs (non-ASCII names, tabs, quotes, backslashes) are now read back correctly, so generated-file filters and comment scans apply to them. The diff shown to the oracle during arbitration now ignores the user's colour, external-diff and prefix settings.
- e87b0a3: Explain an empty `orca orchestration check` after an Orca reminder for reviewer mail that OwlGate already collected.
- 57464e6: Policy writes now wait briefly between retries when Windows still holds the new file, clean up their temp file when a write fails, and no longer leave a blank lock file behind that blocks the next write for 30 seconds.

## 4.12.0

### Minor Changes

- ad13c76: **Breaking for `oracle.confirm_plans` users:** when Oracle approves a plan and plan confirmation is on, `owlgate oracle plan` now returns `CONFIRM` (exit 3) instead of `ASK_OWNER`, with `rawResult`, `recommendation`, `options` and `confirmLine`. `ASK_OWNER` now means only an Oracle owner question, and `askOwner.kind` is removed. `owlgate why` reports a waiting plan as `confirm`. A wait stored by an older version is not reused; the next run asks Oracle again. Workers finish without stating a verdict, and the output tells agents to ignore verdicts in Orca worker messages.

## 4.11.2

### Patch Changes

- bae4eee: Group rubrics by Reviewer, Oracle and Shared. Find plan confirmation under Oracle and expand Usage details to see per-stage token counts.

## 4.11.1

### Patch Changes

- 7928c1b: Settings panel: a "Confirm plans before edits" switch for `oracle.confirm_plans`, a host picker that shows only the host name and explains follow vs pinned in the list, and per-stage rubric budgets with a near-cap note.

## 4.11.0

### Minor Changes

- de7b333: Add `oracle.confirm_plans`: when on, every plan Oracle would approve waits for the owner (`ASK_OWNER`, `askOwner.kind: "confirm_plan"`) until the owner approves it in the conversation. Plan results now name the cause of a stop and the source of each blocker.

## 4.10.4

### Patch Changes

- b8cefbe: Group large review diffs into reading batches, focus checks on changed behavior, and report review phase timings. Prevent duplicate active reviews and revalidate eligible interrupted results before dispatching another reviewer.

## 4.10.3

### Patch Changes

- 48fa13e: The panel's host picker is a dropdown again. Its list now opens over the panel instead of pushing the content down. "Follow active workspace" stays the first choice, and offline or failing hosts are named in words.

## 4.10.2

### Patch Changes

- 7a7ff4b: Forge API reads and the branch-protection update now follow a redirect only within the same origin. Before, a self-hosted GitLab or Gitea server that redirected to another host received the token there too. A redirect elsewhere now counts as a failed request, so `owlgate init` gives the manual steps instead.
- 82048da: Read the `origin` remote the same way Git does. The fast path that reads `.git/config` now defers to Git for a key on the header line, a legacy `[remote.origin]` header or a partly quoted value, treats `#` and `;` as comments as Git does, and matches the remote name case-sensitively. A remote URL that ends in `.git/` now gives the right `owner/repo`, and `OWLGATE_GIT_TIMEOUT_MS` also applies to the branch and pre-push hook lookups.

## 4.10.1

### Patch Changes

- bf6d11b: `owlgate init` no longer replaces the branch's other required checks when it cannot read them first, and no longer stops on a network error while adding `owlgate/review`. HTTPS remotes with a user name and a custom port, and `ssh://` remotes, now resolve the right forge host and repository.
- 7921bf5: On GitHub, `owlgate init` now keeps the branch's "require branches to be up to date" setting and the app each existing required check is pinned to. It only adds `owlgate/review`.
- 4f569f3: The panel's host picker now follows Orca's own host menu. It lists "Follow active workspace" first, then each host with a status dot and "This device" or "Current" labels, so the separate follow switch in Settings is gone. Picking a host now keeps the panel on it until you choose to follow again. The review diagnostics drawer no longer gets squeezed, and its buttons stay visible without scrolling.

## 4.10.0

### Minor Changes

- 92ca343: Install the OwlGate skill together with session reminders. The panel card is now **Agent Setup**: it shows whether each agent has the skill and installs or repairs both with one click, on local and paired hosts. `owlgate guidance install` does the same. The skill ships with the CLI and refreshes at session start after an upgrade. Symlinks, edited copies and skills managed by other tools are never changed.

## 4.9.1

### Patch Changes

- b07e26c: Mention project scope in the package and Orca catalog descriptions.
- b96b5ad: Merge `owlgate init` into an existing lefthook `pre-push` section (and `lefthook.yaml` / `.lefthook.yml` / `.lefthook.yaml`) instead of appending a duplicate key that silently dropped the team's own pre-push commands. Keep the Orca panel's git polling read-only (`--no-optional-locks`, one status scan instead of status plus ls-files), scan the worktree once per worker poll instead of twice, and parse running Claude/Pi transcripts incrementally. Never let the forge token lookup prompt through git credential helpers, cache self-hosted forge detection per base URL (refreshed by `init` and `doctor`), and enable proxy support in-process on Node releases that allow it instead of re-launching Node. `picomatch` and `yaml` are inlined into the bundles, so they are now development dependencies and installing owlgate downloads no packages.

## 4.9.0

### Minor Changes

- ec4d4d3: Keep self-iterating agents within each project's scope. Add the built-in `owlgate/responsibility-ledger` rubric for plans, decisions and reviews. Lock the effective Project Scope in every repository with a trusted baseline, released by an `OwlGate-Scope-Approved: <owner's words>` commit trailer. Let `oracle plan` return `ASK_OWNER` (exit 3, never soft-landed) and let decide escalations carry the same structured owner options exposed as `data.askOwner`. `owlgate init` and the session-start reminder now report a missing Project Scope.

## 4.8.3

### Patch Changes

- 9601f44: Separate strictly superseded retry errors out of `owlgate report` `attention` into `supersededErrors` with `errorSummary` totals, and persist `base_sha` on completed review rounds so later clean-sync carry-forward updates keep round-level recovery evidence intact.

## 4.8.2

### Patch Changes

- 0d0ea7b: Keep retry checks in the first review pass and restore the existing criteria for blocking regressions and reopening findings during re-review.

## 4.8.1

### Patch Changes

- ea36089: Retry forge commit-status POSTs only on proven pre-send connection establishment failures or HTTP 429 responses with an explicit within-budget `Retry-After` (never shortening `Retry-After`), disallow redirects on status POSTs (`redirect: "error"`), and send `User-Agent: owlgate` on GitHub API requests.
- 2c89615: Guide Round 1 plan and code reviews to inspect replay impact, deduplication guarantees, and wait/deadline handling when changes retry side-effecting operations, and add paired retry-safety evaluation fixtures.

## 4.8.0

### Minor Changes

- eb46bed: Use the operator skill to maintain an optional Project Scope in AGENTS.md. New plan, decision and review requests can check the project's responsibilities and non-goals from the remote-tracking default branch.
- 0510119: Allow repositories to require an approved plan on selected paths. Bind each covered commit and review to the implementing worktree's plan snapshot and trusted default branch. Leave the rule disabled unless the project opts in.

### Patch Changes

- 2173cf1: Compact the Version section in Settings → Host & System into a borderless `Collapsible` matching Diagnostics and Environment, hide redundant manual commands and buttons during CLI auto-updates, move the local CLI path into Environment, and collapse the static auto-update hint behind an inline info tooltip.
- 096f96e: Check GitHub default-branch review requirements in doctor. Missing or incomplete protection and unverified app restrictions can now produce data.ok=false without changing exit codes or branch settings.
- ee33b0a: Fix duplicate worktree status badges after uncertain Orca display updates and map Orca `displayNameMode: "automatic"` to `"auto"`.
- f9c410b: Show the reviewed commit and status publication result without claiming merge readiness. Avoid reminders on empty feature branches and for commits already under review. Include optional API compatibility and editor persistence rubric examples.
- 3f963a7: Let Oracle resolve close, well-supported engineering choices during authorized delegation. Keep uncertain, unsafe and owner-only decisions with the owner.

## 4.7.0

### Minor Changes

- 585fdcf: Click the footer version to inspect review counts and timing for the selected scope. Preview and copy structured evidence from individual reviews without sharing a session log.

### Patch Changes

- cb4943e: Pass configured quiet-window context (`OWLGATE_QUIET_START`, `OWLGATE_QUIET_END`, `OWLGATE_IN_QUIET_WINDOW`) into delegation probe scripts, include the quiet-window signature in the probe cache key so edits and boundary crossings take effect immediately, support `--quiet-window` in `owlgate presence test-script`, and display precedence hints plus contextual save notices in the Orca panel when a quiet window is overridden by a custom script, manual online override, lease, pause, or repo toggle.
- e4fa8a0: Guard Orca panel human-escalation next-step copy, collapsed warning visibility, step result snippets, and `owlgate status --short` / `--attention` next actions on `risk.reviewBlocking === true` so warn-only L2 rounds that escalate to `human` for non-L2 reasons are not misreported as L2 hard blocks.

## 4.6.0

### Minor Changes

- a302aff: Run AI code review with high-risk focus instructions and structured risk warnings on business code paths (`migrations/`, `auth/`, `billing/`, `*.sql`) while keeping gate-integrity edits, real secrets, and `oracle decide` hard-blocked; exclude `.env.example`, `.env.sample`, and `.env.template` from `L2-PATH-SECRETS`; propagate exact matched L2 rule IDs, reasons, and all matched files end-to-end across `review`, `why`, `policy test`, `status`, and the Orca panel; and omit `Resume session` on instant escalation rounds without a worker session.

## 4.5.8

### Patch Changes

- df5024d: For oversized full reviews, ask reviewers to read the relevant lines of affected functions, callers and tests first, expanding to full files when needed.

## 4.5.7

### Patch Changes

- 7e806c6: Include bilingual guides, examples and their illustrations in npm installs. Link to the documentation site and issue tracker from the package.

## 4.5.6

### Patch Changes

- d57dcb4: Check the requested source commit in the example CI integrations, ship the Orca panel with the npm package and verify both installation formats.
- 41fff6f: Help first-time users preview review policy from a clean Orca panel. Copy the command without starting a review or changing configuration. Add bilingual documentation for setup, model routing and outcome measurement.

## 4.5.5

### Patch Changes

- d09960b: Show plan review, pre-push code review and overnight delegation in the Orca catalog and bilingual walkthroughs. Include example inputs with the OwlGate skill.

## 4.5.4

### Patch Changes

- 3f2d10b: Refresh the OwlGate plugin icon, sidebar mark and cover. Add bilingual walkthroughs of code review and overnight decisions for Orca agents.

## 4.5.3

### Patch Changes

- 67b9162: Keep compact status payloads within the inline status-session frame limit, enforce an overall wall-clock deadline and subprocess SIGKILL watchdog on paired host commands, preserve worktree caches across transient terminal-create timeouts, and surface workspace lookup errors accurately.

## 4.5.2

### Patch Changes

- b458a97: Fix remaining delegation script auto-refresh, paired remote expiry sync, and probe cache invalidation gaps (#231):
  
  - **Script auto-refresh across schedule boundaries**: Schedule periodic 60s status bar ticks for `script_resting`, `script_online`, and script-configured delegation snapshots so idle local and paired hosts automatically refresh across schedule boundaries; add matching 61s panel keepalive on idle local hosts (deduplicated against recent worker pushes) for hosts without `statusBar.update`.
  - **Paired remote expiry & script sync**: Trigger `schedulePairedBackgroundStatusRefresh` when a paired remote host's `delegated_lease` or `online_override` expires or when a configured remote script poll is due, while preserving zero-RPC in-memory `quiet_window` transitions when no script is configured.
  - **Probe cache invalidation**: Stat the resolved script (`mtimeMs`, `size`, `mode`) before serving `probeCache` hits in `prepareProbe` so file creation, edits, deletion, and permission changes invalidate immediately; invoke `clearDelegationProbeCache()` on local delegation config mutations (`mutationTouchesDelegation`), forced local snapshot refreshes, and worker disposal; wire `bypassScriptCache` through `syncAndResolveDelegationSync` and `buildV1PanelSnapshot`.

## 4.5.1

### Patch Changes

- ee800a9: Fix clipped local host labels and stuck terminal buttons after switching worktrees. Show when status summaries omit older cases, support `--limit N` and `--limit all` on brief views, prioritize the latest active request, and reduce transcript parsing and compact status work.

## 4.5.0

### Minor Changes

- 19a5b40: Add read-only `status --short` and `status --attention`, actionable case details, and clearer review progress and publication feedback. Filter worktrees in the panel, return to the original list, and confirm before discarding edits on host changes.

## 4.4.3

### Patch Changes

- 16c5312: Guide reviewers through oversized full diffs in file and hunk order, with size hints and instructions to resume truncated reads.

## 4.4.2

### Patch Changes

- 04a1b04: Speed up paired status reads with conditional snapshots, incremental pipeline transfers and ledger change notifications. Overlap worktree discovery, display the selected timeline early and try bounded Brotli compression before falling back to paginated terminal reads.
- 2681547: Fix runtime reliability, author/session detection, and compact status latency observed in live logs:
  
  - Resolve Antigravity active model family from `USER_INPUT` settings changes or `settings.json` (normalizing display names like `Gemini 4 Neon (XHigh)` and `Claude Opus 5.5 (High)`), and honor `ORCA_WORKTREE_ID` when matching cross-worktree callers.
  - Keep `cases.updated_at` in sync during interrupted-round recovery (`finishOwner`) and best-effort stop/release orphaned Orca dispatches surfaced by `recoverInterruptedCases()` across review, oracle, and dispute paths.
  - Capture `session_id` for pre-warmed Antigravity sessions (matched via exact round needles) and cross-worktree Claude/Codex workers (falling back to the worker terminal's `worktreePath`).
  - Speed up `owlgate status --compact` by skipping transcript resolution for discarded pipelines and pre-filtering Claude JSONL lines before `JSON.parse`.
  - Fix ASCII pick-note formatting in `oracle-cmd`, ensure paused `oracle decide` skips SQLite recovery writes, and fail closed on malformed policy during `owlgate presence resting`.

## 4.4.1

### Patch Changes

- 5669bc0: Fix 7 bounded delegation defects across lease isolation, online override, PEP guards, and panel UI:
  
  - **Repo lease isolation & global lease protection**: Stop `getActiveDelegationLease(nowIso, null)` from leaking unrelated repo-scoped leases into global or other-repo snapshots (`status --all`, forwarded status, and local panel snapshots); restrict `--repo` lease grant/revoke to `scope_type = 'repo' AND repo = ?` so global leases are preserved; reject `--repo` outside a Git repository with exit `2`. Global grant (`--global`) and global `presence online`/`revoke` continue revoking all active host leases.
  - **Time-bounded online override**: `owlgate presence online [--repo] [--for | --until]` and panel “Return online” / “Revoke lease” now set a time-bounded online override (stored in `settings` with zero schema migration) when inside `quiet_window` or `script_resting`, reflected in the status bar and guarded atomically in `settleDelegatedDecisionTx`. `owlgate presence revoke` revokes active leases only and truthfully reports resulting effective presence/route.
  - **Fail-closed PEP & pause priority**: Deny empty `affected_paths` when `delegation.allowed_paths` is configured (exit `3`); block granting leases when effective policy has `delegation.enabled: false` (exit `2`) and reflect disabled state in the panel lease drawer/footer; check `paused` before PEP in `owlgate oracle decide` (exit `2`, zero ledger writes).
  - **Decision round fidelity & panel polish**: Write `effective_result: "ESCALATE_HUMAN"` and `escalated_reason` into `rounds.result` on forced escalation or failed settlement; add live minute-aligned header pill countdown for both leases and `quiet_window`; refresh remote `snap.delegation` on paired `delegation.*` config saves; keep `compensationJson` valid JSON during persistence pruning; align default script timezone to `Asia/Shanghai` with `--timezone` support in `presence test-script`; clear stale script probe status when editing the script path; surface scoped pending decisions in `worktree`/`project` timeline scopes and reviewed (`accepted`/`rolled_back`) states in step details.
- 90f5078: Keep cached worktree results visible during refresh without false offline warnings, isolate failed forwarding scopes, and copy recent, privacy-filtered sync diagnostics from the panel.

## 4.4.0

### Minor Changes

- 65b4c6e: Support opt-in, mutually authenticated read-only status snapshots over Orca's loopback port forwarding. Keep existing paired terminals for writes and as a fallback.

### Patch Changes

- c2fa012: Preserve per-agent CLI model catalog cache across retryable and renewal-due discovery failures (such as `Claude login renewal is due`), surface unavailable model catalog skip reasons alongside quota skip notes in selection output and ledger reasons, and classify direct renewal-due catalog warnings as `stale_token` in the settings panel.
- adcf8d5: Remove the redundant "Sync to remote hosts" toggle and `syncRemoteHosts` fan-out from the delegation lease drawer and plugin worker so granting a lease consistently targets only the host selected in the panel header.

## 4.3.3

### Patch Changes

- a980509: Show delegation status and live remaining time in the Orca status bar (with quiet-window schedule cues when online), keeping worktree gate summaries in the hover tooltip.

## 4.3.2

### Patch Changes

- f25de14: Separate runtime error counts from human-attention counts in the Orca plugin panel and status bar, and prevent aborted duplicate reviewer errors on an already-passed commit from overriding a passing worktree state.

## 4.3.1

### Patch Changes

- 553bbd8: Split and prune persisted multi-host plugin snapshot caches per host, log storage write failures to diagnostics, calibrate cached plugin versions on panel restore, and mark aged or display-only pruned caches as stale with Worker cache fallback.
- 5a00084: Restore diff line-count success/danger colors, fix full-row proportional `TotalsGrid` layout, unify `Delegating` header pill tone with active state, align `skipped` worktree and scope states to `warning`, and fix WinNAS visual audit findings across timeline and error views.

## 4.3.0

### Minor Changes

- 40ac1b5: Add an opt-out default "Auto-update CLI" toggle in the Orca plugin System tab (`Version` card) with assisted plugin upgrade:
  
  - Automatically update managed local CLI shims and paired remote server CLIs from the plugin's bundled payload when hosts are idle (default on, persisted in `orca.storage`, overridable via `OWLGATE_AUTO_UPDATE_CLI=0`), with strict no-downgrade protection, unmanaged-shim preservation, Singleflight deduplication, atomic local shim replacement, and per-`(host, version)` failure circuit breaking.
  - Detect when the Desktop Orca plugin itself is behind the latest release (via throttled read-only tag checks or newer server CLI versions) and surface an explicit user-triggered "Update plugin" action using `orca plugin update <key> --json`, preserving Orca's approval boundary (`--approve` copyable command on exit code `3`) and guarding dev installs.

## 4.2.1

### Patch Changes

- 0451953: Synchronize `README.md`, `README.zh-CN.md`, `orca-plugin.json`, and `assets/cover.png` with OwlGate 4.2.0 capabilities (project 30-day review quality summary, expanded finding details and human next steps, cross-worktree concurrency control, fail-fast preconditions, Oracle live progress, and declarative CLI help).

## 4.2.0

### Minor Changes

- 77d23a4: Reduce multi-worktree re-reviews and add host-wide cross-worktree concurrency control:
  
  - Extend `INV-16` clean-sync carry-forward (ADR-0014) with fail-closed diff3 pure-additive test/doc merge-conflict verification, empty-diff already-landed short-circuit, and path-only incremental policy-skip carry-forward (shared across `owlgate review` and `owlgate check-push`).
  - Add precise codegen filename suffixes to `isGeneratedArtifactPath` and opt-in L2-guarded `review.generated_paths` loaded from the trusted base-ref policy across all callers.
  - Run fast-path sync checks before model/author probes and fold carry-forward rounds onto the existing `PASS` case.
  - Add `review.max_concurrent_per_agent` (default `2`) with atomic SQLite slot reservation across worktrees and repositories, preferring idle cross-family candidates before waiting.
  - Decouple feature PRs from tracked `bin/*.bundle.mjs` via `pnpm run build` (`dist/`) vs `pnpm run build:shipped` (`bin/`) and add `merge_group` CI + release-window Merge Queue fallback.

### Patch Changes

- c5e4947: Add Forge HTTP/probe timeouts and unread body cancellation, harden Orca CLI stdin/buffer/SIGKILL handling with cached binary resolution, extract policy file locking, and decouple shared pipeline/report path normalization from plugin code.
- e22e469: Cache compiled L2 globs, transcript token/directory metadata, and built-in rubrics/policies, and batch repository ref rubric reads into a single `git cat-file --batch` call.
- d45351d: Add 0-spawn review-gate fast paths, git timeout/lock hygiene, combined clean-sync diffs, `git/worktree.ts` split, and shared `git-policy-ref.ts` (removing CLI leak from the worker bundle).
- f8ee20e: Deduplicate worktree badge reconciliation into a single-pass case-cached scan with shared worktree info resolution, validate `badge` subcommands/flags before opening SQLite, and switch `showcase-sync` docs validation to `CLI_COMMAND_SPECS` with documented flag checks across `README.md`, `README.zh-CN.md`, and `skills/owlgate/SKILL.md`.
- 058eba1: Fail fast on CLI preconditions before opening SQLite or probing Orca models, add live Oracle progress feedback, and unify recovery hints:
  
  - Validate `--timeout` (`INVALID_TIMEOUT`, exit `2`), `--skip` arguments, missing files, and Orca session context (`NO_ORCA_TERMINAL`, exit `2`) in `review` and `oracle` before creating/mutating the SQLite ledger or probing Forge/Orca models, while still allowing `already_passed` and `carried_forward` `review` status syncs outside an Orca terminal.
  - Return `NOT_A_GIT_REPO` (exit `2`) with `--repo-root <dir>` guidance for `oracle`, `dispute`, `init`, `doctor`, and `check-push` outside a Git checkout (and include `--repo-root <dir>` guidance on `review`'s `COMMAND_ERROR` envelope).
  - Stream `[owlgate] ...` stage lines and 30-second `Waiting for Oracle` heartbeats to `stderr` during interactive `oracle plan`, `oracle decide`, and `oracle arbitrate` runs (suppressed for `--json` and non-TTY callers), attach `next_command` and `details.recovery` to Oracle/dispute errors, and probe `listAvailableModels` across installed agents in parallel.
- df930a2: Split `status-report-cmd.ts` compute from plain-text rendering (`status-report-format.ts`, `< 380` LOC), replace untyped status rows and `as` casts with `StatusReviewerRow`/`StatusOracleRow`, open `SqliteV1Store` once in `handleV1StatusAsync`, dedupe `readRegisteredLinkedWorktreePaths`, reuse `runGitRaw`, and fix `report` plain-text section grouping and 120-char line wrapping.
- b645d9a: Close reviewer tabs when a review round settles. `BLOCK` and arbitration results now release the reviewer like `PASS`; the next round starts a fresh reviewer with re-review context. `--skip`, policy skip/human, and later rounds release every earlier dispatch of the case, so no tab stays retained after the user closes one by hand. An interrupted run stops and releases its worker. The coordinator consumes its own completion mail before Orca wakes the author terminal. Badge leases of deleted worktrees are cleared. Case artifacts follow `OWLGATE_STATE_DIR` or the database directory passed in-process. The plugin closes idle `[owlgate · sync]`/`[owlgate · models]` tabs after 5 minutes and sweeps finished `[owlgate · install]` tabs.
- ff11796: Extract shared delegation, guidance, and worktree badge operations into `src/apps/shared/` so `bin/owlgate-worker.bundle.mjs` ships with zero leaked `src/apps/cli/` code.
- 4afcaf3: Optimize generated contract validators with zero-allocation Unicode code-point length checks and type-only re-exports, harden schema/exception/architecture/rule guards, and speed up local verification checks.
- 4aeb41a: Harden `L2-CMD-FORCE-PUSH-DEFAULT` and `L2-CMD-RM-ROOT` command patterns in `policy/l2-rules.yaml` to catch flag-after-branch, refspec/`+` force pushes, and alternative recursive/force `rm` flag orderings (`-fr`, `-r -f`, `--recursive --force`, `--no-preserve-root`) without false-positiving on feature branches or safe subdirectory removals.
- 25a94f2: Finish bilingual panel copy unification (delegated header countdown, status bar resting/review wording, discard/host labels, blocker fixed counts, stale/sync timestamps, L2 hint cleanup, and actionable quota guidance) and harden catalog terminology lint.
- b8bf7bf: Make `owlgate guidance status` action hints CLI-neutral for `partial` and `paused_by_switch` states (keeping panel i18n keys independent), eliminate `src/kernel/` non-const type casts (`40 -> 1`), add `R-04` `assertNever` exhaustiveness on kernel union switches, and backward-compatibly narrow port/kernel literal fields (`RoundRecord.effort`, `DelegationDecisionRecord.confidence`, `OrcaWorkerReadResult.outcome`, `WorktreeBadgeLease.validWhileCaseStatus`, `ArbitrationFindingContext.severity`).
- 2240f69: Split the Orca panel shell into cohesive sub-modules (`panel.tsx` < 500 LOC, `Panel()` < 380 lines), separate persistent status callouts from transient one-line action receipts, deduplicate offline and CLI-missing alerts with retry actions and single accent CTAs, dock the Settings Save/Discard bar with inline `Field.error` validation, and expand `panel.check.ts` scenario coverage to 30 bilingual states.
- 214d3e5: Speed up local Orca plugin snapshot refreshes by caching completed session transcript token counts, deduplicating layered policy reads, overlapping host and git diff I/O, coalescing persistence and workspace/agent refresh events, fixing `syncRemoteHosts` active-host clobbering, and disposing worker event subscriptions on deactivation.
- b0392b6: Batch paired-host workspace fallback root probes into a single remote round-trip, coalesce identical in-flight read-only remote commands with a per-environment write barrier, back off remote terminal read polling (`80 -> 150 -> 300 -> 600 -> 1000 ms`), abort pre-deactivation CLI subprocesses cleanly, and introduce typed `callHost<M>` Orca Host RPC helpers.

## 4.1.2

### Patch Changes

- 348f11a: Add declarative CLI command/subcommand/flag specifications, per-command boolean flag parsing, structured `--help` output with flags and examples, near-miss "Did you mean …?" suggestions, and interactive TTY error guidance while preserving non-TTY and `--json` output contracts.
- 4751378: Refine bilingual Orca panel and plugin copy (`en` and `zh-CN`) to remove internal identifiers, unify delegation/review/quota/worktree terminology, add actionable recovery guidance to empty and error states, fit single-line labels within 360 px width, drop dead message keys, and add an i18n catalog terminology and label-length lint.
- cef2526: Improve Orca panel timeline scannability, single-list grouping, blocked/human `owlgate why` recovery, and event-driven empty-worktree policy previews.

## 4.1.1

### Patch Changes

- 0ac001a: Improve interactive `owlgate why` and `owlgate policy test` terminal readability, unify CLI quota and integer flag formatting, add recovery command hints, and sync CLI flag documentation.
- 7ab56c1: Fix `gh` value-flag bypass in `matchGatedShellCommand`, reject duplicate finding and arbitration ruling IDs in conclusion validators, cache `Intl.DateTimeFormat` in `parseUntilMs` while splitting `src/kernel/delegation.ts` below 400 lines, unify cross-family candidate selection, cache L2 command regexes, and add `.mts`/`.cts`/`.cjs`/`.yaml`/`.yml` comment-precheck and `.generated.d.ts`/`.generated.d.mts` marker support.
- e4e7ded: Add SQLite expression/lookup indexes and bounded prepared-statement caching, fast-path cold `--version`/`-v` startup, and minify whitespace/syntax in the bundled plugin worker while preserving identifier names.

## 4.1.0

### Minor Changes

- a48613a: Add project-scoped review quality reporting (`owlgate report --project`, `--repo-root`, `--days`) with structured efficiency and hotspot metrics, and surface a collapsed 30-day review summary in the panel Project tab.

## 4.0.7

### Patch Changes

- 8f8e32f: Show the host and last successful timeline sync for paired worktrees. Give the latest human step a next action and open a reviewer question without restarting the agent.

## 4.0.6

### Patch Changes

- 049402e: Support Orca chat sessions (`ORCA_AGENT_SESSION_ID` / `orca_session_id:<id>`) across OwlGate CLI commands (`oracle`, `review`, `dispute`, `doctor`, `remind`, and `INV-07` recursive-gate guards), author detection, and chat-mode worker lifecycle helpers; fail fast on missing Orca caller context before probing models.
- 36c16cd: Show finding fix criteria, evidence, repro commands, and remaining prior blockers directly in expanded panel timeline steps, and sharpen Reviewer disproof and Oracle plan-assumption checks.

## 4.0.5

### Patch Changes

- 968adbf: Shorten the Chinese delegation countdown and allow it to wrap beside the host controls on narrow panels.

## 4.0.4

### Patch Changes

- f45bcf2: Explain model, risk, quota and rubric decisions with policy test --explain. Show the actual scope of full, follow-up, repeated and reused reviews separately from terminal reuse.
- cd82002: Read recent review history in one consistent batch for CLI status and the local panel. Overlap known-target remote status reads with project discovery on warm connections.
- 0bf8780: Prioritize unresolved work in reports, distinguish repeated blocks and reused reviews, and include model duration and optional local session usage estimates.
- 7fe5980: Wait for confirmed Orca completion, collect owned notices promptly, recover interrupted reviews, and check the effective Git hook in linked worktrees.
- 8257cad: Let Orca automatically close new reviewer tabs after the reviewer finishes if the review command exits early. Keep blocked reviews and questions open for follow-up. Opening a stale terminal now falls back to the matching session or workspace without starting another agent.

## 4.0.3

### Patch Changes

- d2509f9: Count the full report period, including delegated decisions. Attribute plans using recorded review evidence and approval time, and identify unconfirmed links.
- 6275747: Resolve HEAD and reject ambiguous commit prefixes in why. For a reviewed SHA, status and action describe the matching round, caseStatus gives the current outcome, and unknown indicates missing evidence.
- f44481b: Show CLI help before reading stdin or executing a command. Restore --version and reject invalid pause, resume and report arguments.
- d878b9b: Reuse a dedicated Orca terminal for repeated panel status reads on paired POSIX hosts. Refresh active timelines faster on responsive connections and keep controls separate from the status process.
- 1d940c5: Show review stages and wait times in interactive terminals. Suggest recovery steps for review and push failures and keep the manual override separate from the recommended next command.
- 07ac210: Respect explicit repository selection in status and use Git's default branch to count committed changes. Warn if the comparison is unavailable.

## 4.0.2

### Patch Changes

- ff28157: Fix Windows PowerShell `$global:LASTEXITCODE` scoping in `buildManualUpgradeCmd`, clean up non-essential repository comments, and refactor flagged code paths for self-documenting behavior.
- 8261600: Synchronize `README.md`, `README.zh-CN.md`, `orca-plugin.json`, and `assets/cover.png` with OwlGate 4.0.1 capabilities (composable rubrics, Pi agent support, and updated panel metadata).

## 4.0.1

### Patch Changes

- 2a86fbb: Optimize git subprocess fast paths (`resolveOriginUrl`, `resolveHeadSha`, `resolveCurrentBranch`, `localBranchExists`, `getMergeBase`, and batched `ls-tree` policy reads), expose optional `agentDebounceMs` on `PluginWorkerDeps`, guard `tools/panel-shots.ps1` `Add-Type` for reuse, and stabilize CI verification across OS runners.

## 4.0.0

### Major Changes

- d539409: Drop legacy compatibility shims (`oracle-conclusion.schema.json#points`, `cli-output.schema.json#next_cursor`, retired policy-key migration shims, `v1.presence.set`, and pre-v3 remote CLI fallbacks) and simplify plugin, CLI, adapter, and kernel architecture (ADR-0012).

### Patch Changes

- 443bc18: Fix panel active segmented-tab and light-mode neutral badge contrast, verify model icon assets, and harden WinNAS desktop screenshot validation and retries.
- 77a9a67: Fix interactive contrast and locale-switch bugs in the Orca panel (active delegation lease TTL preset button tone inside muted drawer, open candidate Primary badge tone on current surface, and clearing stale notice text on language switch).

## 3.5.0

### Minor Changes

- 7542b1e: Add full Pi coding agent (`pi`) support across OwlGate model discovery, auto-guidance (`owlgate guidance` / `owlgate remind`), local session transcript token and session ID resolution, and Orca plugin UI/resume flows.

### Patch Changes

- 17c7466: Preserve previously cached per-agent models across transient partial catalog failures (while still dropping uninstalled or CLI-missing agents), pass through Orca's `usageMetadata.failureKind` on quota snapshots, and surface actionable login-renewal / signed-out / cached-catalog hints in the OwlGate panel candidate list, inline model picker, and quota section.
- 281dc15: Add safe declarative rubric prechecks (`missing_companion_path` and `min_added_lines`, ignoring generated artifacts), enforce deterministic `advisory` budget truncation when stage rubrics exceed `max_tokens_per_stage`, and tighten built-in rubric boundaries (`reviewer-lean-diff`, `oracle-plan-sharpen`, `oracle-decide-premortem`).

## 3.4.2

### Patch Changes

- 06615e8: Redesign Orca plugin Rubrics rows into a two-line purpose-first layout with clear localized titles, visible descriptions, and detail-only technical metadata, and codify title and Switch naming standards in the panel design system.

## 3.4.1

### Patch Changes

- 47e66dc: Fix Orca 1.4.304 declarative panel refusal on v3.4.0 rubric rows by replacing the nested `<Stack>` inside `<Button>` with `<List>` + `<ListItem>` (matching the candidate row pattern), and synchronize/tighten `src/apps/plugin/orca-types.d.ts` against Orca 1.4.304 catalog v4 typings with compile-time JSX prop and text-only child enforcement.

## 3.4.0

### Minor Changes

- 515c833: Add composable role-scoped Rubrics (`rubrics`) across built-in (`owlgate/*`), global (`user/*`), and repo (`repo/*`) tiers with deterministic new-comment diff precheck, trusted base-ref loading and `INV-18` L2 guards, advisory severity capping, SQLite `findings.rubric_id` false-positive tracking in `owlgate report`, and bilingual Orca plugin panel management.

### Patch Changes

- 449ea7a: Fix macOS and POSIX Codex auto-trust executable discovery: allow known git-backed package/version manager roots (Homebrew, nvm, asdf) without weakening untrusted-repo checks, preserve invocation paths for multi-call symlink shims (`mise`, `volta`), and fall back to standard macOS/POSIX Codex locations (`Codex.app`, Homebrew, user tool bins) when `PATH` is minimal.
- 436cd38: Refresh `assets/cover.png` with an updated English `1600x1000` OwlGate cover, synchronize `README.md` / `README.zh-CN.md` with all 21 CLI commands and the current Orca timeline panel, and add `tools/showcase-sync.ts` (`docs:check`, `docs:brief`, `docs:precheck`) for automated showcase maintenance.

## 3.3.0

### Minor Changes

- 19465e0: Add compile-time bilingual i18n (`en` and `zh-CN`) for the Orca plugin panel and worker via `@inlang/paraglide-js` (dev-only code generation, zero runtime dependencies), with auto-follow Orca locale and a manual Language selector in Host & System settings; normalize all CLI, kernel, and adapter outputs to English.

## 3.2.2

### Patch Changes

- 1198240: Reduce false offline banners on high-latency paired hosts by raising `terminal read` timeout to 12s with bounded transient timeout retries, fast-failing exited sync terminals, sanitizing subprocess terminal error messages, lowering initial snapshot failure backoff from 60s to 10s, deduplicating and caching `v1.policyTest` for 30s with mutation/force invalidation, and widening paired empty-worktree preview timeout to 25s.
- 13dbf70: Fix paired remote host connection stability and latency by compressing reused POSIX sync commands to single-line invocations (with SHA-256 verified chunked `--og-eval-b64` fallback and safe `@@OG-REINIT` recovery), isolating parallel `[owlgate · models]` probing behind a two-level priority queue, reusing worktree-alias scoped policy caches, and sweeping orphaned managed sync terminals.

## 3.2.1

### Patch Changes

- 2a9b6ec: Simplify the worktree status icon setting to a single toggle with hover tooltip, replace the delegation timezone input with a DST-aware IANA dropdown (plus custom fallback), and add an interactive custom probe script demo in the Orca panel.

## 3.2.0

### Minor Changes

- e763420: Add bounded Oracle delegation with TTL/quota leases, global quiet window and custom availability script probes, deterministic PEP enforcement, structured compensation and safe `decide-review` handover, and Orca panel UI (`Delegation` collapsible between `Oracle` and `Quota reserve`, inline lease drawer, and handover controls).

  Upgrade note: running mixed OwlGate CLI versions concurrently against the same host `owlgate.v1.sqlite` is unsupported; upgrade remote hosts before syncing delegation leases across paired environments (older remote CLIs without `delegation.supported` are safely skipped with a visible warning rather than receiving bare `presence resting`).

- 3307f7b: Add configurable cross-device live status indicators (`💡` plan / `🔦` review / `🧭` decide·arbitrate / `❗` human) for Orca worktrees, worker terminal stage titles, stage-aware status bar updates with resting-mode co-display and paired remote background sync, and `pending` forge review commit status.

## 3.1.1

### Patch Changes

- 3d03b30: Remove runtime executable code downloads and execution from `owlgate upgrade` and paired-host CLI installation to comply with Orca plugin directory review (#98):

  - `installRemoteCli` now always streams the reviewed CLI and asset files already bundled inside the installed plugin package (`installCliOnPairedEnv`) with SHA-256 verification, matching `README.md`.
  - `owlgate upgrade` no longer downloads `.mjs`/`.sha256` bundles from GitHub Releases or runs `npm install -g`; it performs read-only version checks (`--check` / `--version`) and prints manual upgrade instructions with exit code `0` (and returns `UPGRADE_CHECK_FAILED` with exit code `1` if latest tag lookup fails).
  - Wrap compacted long lines in `src/apps/plugin/orca-env.ts` and `src/apps/plugin/panel.tsx` without changing emitted commands or UI behavior.

## 3.1.0

### Minor Changes

- 53b928f: Add per-agent dual-window (5-hour session and weekly) quota-aware model fallback powered by `orca account list --json`, add the `owlgate quotas` CLI command, add the collapsible `Quota reserve` settings UI with live per-agent remaining windows (including Antigravity dual-pool support), and replace the candidate row `⋯` menu with direct inline reorder/delete icon buttons.

### Patch Changes

- 5895c2e: Adopt shipped Orca Host API 1.10 / Manifest v2 capabilities in the OwlGate plugin without requiring new manifest permissions or raising `engines.orca`:

  - **Live status bar state**: keep the `owlgate` status bar item synchronized via guarded, deduplicated `statusBar.update` calls using design-system semantic tones (`Disconnected`/`Human` danger, `Offline`/`Paused` warning, `Running`/`Delegating`/idle neutral).
  - **Clickable finding file links**: add `v1.openFile` backed by guarded `editor.open({ workspaceId, path })` (strict 2-field payload, worktree traversal validation, optional `workspace.open` when unfocused) and render finding `file:line` labels in the Timeline detail view as clickable ghost accent buttons.
  - **Structured event subscriptions**: subscribe to `workspace.created` and `workspace.removed` to invalidate Host API workspace caches and coalesce workspace index refreshes; parse structured `agent.status.changed` payloads to filter cross-host noise, forward metadata on paired hosts, and maintain a host-scoped `liveTerminalBySessionId` fallback for `v1.jump`.
  - **Host API 1.10 typing & guards**: sync `src/apps/plugin/orca-types.d.ts` with Host API 1.10 / Declarative UI Catalog 4, unify `hasHostMethod` checks, and gate `agents.list({ workspaceId })` on Host API `>= 1.10`.

- 990ceff: Fix slow session resume and invalid session ID errors when clicking "Resume session · Restarts agent" on paired remote hosts:

  - **Provider-native session ID resolution**: stop persisting Orca's internal `orcaSessionId` into `rounds.session_id`, resolve the real provider session ID (Claude JSONL, Codex rollout, Antigravity transcript) via dispatch-needle-verified transcript matching on round completion and in `owlgate status`, and inherit session IDs across reused terminals without double-counting tokens.
  - **Fast paired-host jump path**: reuse cached paired-host entries and active `workspaceId` hints in `v1.jump` instead of spawning `orca host list` / `orca environment list` CLI subprocesses on every click (while preserving cold-cache `ssh:` vs `runtime:` host isolation), skip dead-handle `terminal switch` on explicit closed-session CLI fallback, and support `antigravity` / `opencode` resume commands.
  - **Immediate UI feedback & duplicate-click guard**: show a disabled `Resuming…` / `Opening…` state with a `Spinner` while `v1.jump` is in flight to prevent accidental repeated clicks.

## 3.0.0

### Major Changes

- f936bcf: Remove the policy `enforce` toggle, warn-only local gate mode (`enforce_disabled`), and the “Block unreviewed pushes” switch in the Orca plugin panel (ADR-0008).

  **Breaking change & migration:**
  - `enforce` is removed from `policy.schema.json`, `policy-overlay.schema.json`, `policy/default.yaml`, CLI `doctor`/`policy test` payloads, and plugin policy RPCs.
  - Local hooks (`owlgate check-push` and `agent.tool.before`) now always block unreviewed pushes unless bypassed with `owlgate review --skip --reason "<reason>"` or matched by a `skip` rule.
  - If your global (`~/.config/owlgate/policy.yaml`) or repository (`.owlgate/policy.yaml`) policy file still contains an `enforce:` line, manually edit the file and delete that line; active repo configs containing `enforce` fail closed with a migration hint.

### Patch Changes

- d431c93: Improve OwlGate panel findings summary to separate blockers from advisory notes and remove the sibling worktrees block from the `worktree` tab:

  - **Blocker-first KPI & summaries**: add optional `blockers`, `blockersResolved`, `blockersOpen`, and `advisories` counts to `PipelineTotals` (with automatic fallback for older remote CLIs) and treat soft-landed `APPROVE` plan items as advisory rather than open blockers. Display 4 clear states in the `Findings` KPI cell (`N left` / `N left · M fixed`, `M fixed`, `No blockers · K suggestions`, and `None` / `—`), tag open advisory notes on approved/passed steps as `Advisory`, and align Project/Host inline summaries to blocker counts.
  - **Cleaner `worktree` tab**: remove the redundant `Other worktrees in this project` section from the `worktree` scope (available in the `Project` tab).

- b4482fa: Fix OwlGate sidebar panel not showing running Oracle/Reviewer records promptly on paired remote hosts:

  - **Worker -> panel agent activity signal**: emit debounced `v1.agentStatus.changed` from the plugin worker when `activeHost` is a paired remote host (without triggering background remote RPCs when the panel is hidden).
  - **Visibility-gated throttled remote refresh**: visible panels on paired remote hosts coalesce `v1.agentStatus.changed` bursts (1.5s debounce, 6s minimum interval, with single deferred follow-up if a refresh is already in flight) and refresh silently so newly started `owlgate oracle plan` / `review` runs appear within seconds.
  - **Adaptive visibility-aware polling**: poll visible paired hosts every 15s on the Timeline tab (so remote CLI runs still appear promptly even when Orca does not emit an agent status event for the remote terminal), step up to 8s (remote) / 5s (local) while any pipeline is `running`, and keep 60s idle polling on Settings tabs.

## 2.0.0

### Major Changes

- 70b1c5b: Re-baseline OwlGate and drop deprecated legacy compatibility code:

  - **Breaking**: Remove deprecated `review.reviewer_family` from `policy.schema.json` and `policy-overlay.schema.json`; use `cross_family.reviewer` instead.
  - **Breaking**: Remove deprecated `--frame` CLI flag, removed v0 command hint table, and pre-1.11 remote CLI fallback layers in the Orca plugin (`legacyPipelines`, `toLegacyPolicyPatch`, unmarked pre-marker shim matching). Remote hosts on outdated CLIs now receive an explicit upgrade prompt.
  - Remove dead internal helpers and unused snapshot fields (`prompts`, `latestCliVersion`, duplicate `reviewers`/`oracles` panel snapshot arrays) and simplify plugin/CLI/adapter internals with zero loss of active features.

### Minor Changes

- 672eaec: Fix remote paired-host sync truncation, add `owlgate upgrade` CLI self-upgrade, and fix stale version badge / timestamp display:

  - **Remote sync resilience**: add `owlgate status --compact` to trim redundant rows and bound historical pipeline payloads while preserving active/urgent worktrees and totals; switch paired terminal transport to gzip-compressed Base64 (`@@OG-BEGIN-GZB64`) with automatic paged temp-file reads (`@@OG-CHUNKED`) when outputs exceed safe terminal scrollback bounds; drain `process.stdout` before `process.exit()` to prevent pipe truncation; add per-call nonce and scrollback eviction tracking on `orca_subprocess`.
  - **CLI self-upgrade**: add `owlgate upgrade [--version <x.y.z>] [--check] [--force] [--source auto|github|npm]` with SHA-256 verification, version self-check, downgrade protection, `.install.lock`, atomic swap/rollback, and embedded asset syncing; update remote plugin upgrades to invoke `owlgate upgrade --version <pluginVersion>` first with automatic fallback to offline bundled push for first-time/legacy/offline hosts.
  - **Version & connection UI fixes**: recompute `cliUpdateAvailable` strictly from semver comparison in worker hydration/decoration and panel rendering so `vX → vX` and stale `Outdated` badges never appear; surface `Newer CLI` when remote CLI is ahead of the plugin; align stale sync timestamp labels (`Last sync`) and channel telemetry (`Last contact`).

## 1.11.0

### Minor Changes

- 845b775: Redesign the Orca plugin panel into a worktree-centric gate pipeline timeline and fix paired remote host session jumping:

  - **Worktree pipeline timeline**: Replace the separate Reviewer and Oracle tabs with a unified reverse-chronological gate timeline (`worktree | Project | Host`), inline single-step expansion, finding lifecycle tracking, and a worktree Git diff summary line (`+added -deleted`).
  - **Legacy remote CLI fallback & token deduplication**: Emit `pipelines` and `worktreeDiff` in local snapshots and `owlgate status --all` while keeping `reviewers` and `oracles` for compatibility; automatically fall back to simplified pipelines on older remote CLIs. Deduplicate per-transcript-file token counts across rounds in `resolveCaseRoundTokens` so shared-session rounds are not double-counted.
  - **Compact Settings behind top-bar gear (`⚙`)**: Move Policy and Host/System settings under the header gear button with neutral active segments, compact system cards, repo-vs-global scope toggle, and automatic migration of persisted tab/scope atoms.
  - **Paired remote host jump fix**: Fall back to `orca terminal switch` / `create` / `worktree activate --environment <envName>` when desktop `workspace.list` lacks a remote worktree ID, skipping `[owlgate ...]` sync terminals.

## 1.10.5

### Patch Changes

- 614a79b: Add interim OpenCode auto-reminder support (`owlgate guidance install --agent opencode` and `owlgate remind --client opencode`) by managing a self-contained zero-dependency plugin at `~/.config/opencode/plugins/owlgate-guidance.js` modeled on Orca's dual OpenCode v1/v2 plugin pattern without modifying user repositories, `opencode.json`, or `cli.json`.

## 1.10.4

### Patch Changes

- 0948351: fix(plugin): persist panel state via plugin scope for zero-flash reopen, reuse host-level cache and dedupe paired snapshots, async-cache local guidance and single-probe subprocess models, debounce events/diagnostics, and auto-repair stale managed CLI shims

## 1.10.3

### Patch Changes

- 139b010: fix(guidance): parse Codex v0.172.0 quoted hook trust TOML headers and recognize versioned Orca plugin directories for Codex hook auto-trust
- e53d8f8: Redesign OwlGate plugin across all 4 tab views with unified 3-tier scope filtering (worktree / project / all), zero-schema-change Reviewer/Oracle summary display, passive workspace awareness decoupled from auto host switching, and direct session jump fallback chain for paired remote hosts.

## 1.10.2

### Patch Changes

- 174792f: Reduce redundant multi-worktree rejections with deterministic Git/SQLite continuity:

  - Use `git merge-tree --write-tree` (`evaluateMergeTreeCleanSync`, ADR-0006 / INV-16) for merge-based clean-sync `PASS` carry-forward so adjacent upstream context-line shifts (such as release version bumps) do not force full re-reviews while keeping whitespace, indentation, binary, conflict, and L2 checks fail-closed.
  - Preserve `block` case continuity, upstream-excluded incremental deltas, and `overruled` arbitration history when `origin/main` advances, and restore prior `block` state on transient `dispatch_failed` / `timeout` errors.
  - Scope post-`PASS` follow-up commits and partial-conflict merges to an incremental follow-up review with dedicated full-hunk instructions and out-of-scope convergence freeze.
  - Preserve `review` and `oracle plan` continuity across Orca branch auto-renames via renamed-branch `worktreePath` lineage checks, return idempotent `APPROVE` with zero LLM calls on unchanged approved plans, and filter generated artifacts from `oracle arbitrate` diffs.

- a8077ee: Make plugin config saves optimistic and non-blocking, eliminate connecting flashes and form locks on cached host/worktree switches, add cross-layer-safe `(hostId, scopeKey)` policy caching with persistence, and cache/dedupe remote `v1.guidance.status` queries.

## 1.10.1

### Patch Changes

- 5adca20: Fix Orca orchestration worker lifecycle, inbox acknowledgement, format-retry turn-idle settle wait, and packaged-first prompt template resolution so completed OwlGate worker notifications no longer wake the caller session late or trigger false escalations on retries.

## 1.10.0

### Minor Changes

- e3eb093: Improve paired remote host responsiveness and add an opt-in "Follow Left Workspace" setting in Settings -> System:

  - **Follow Left Workspace (`followWorkspace`, default off)**: When enabled, clicking a workspace in Orca's sidebar automatically switches to its owning host (`local` or `env:<name>`) and filters Reviewer/Oracle lists to the active worktree (cross-OS normalized), with a one-click `View all (N)` / `Current only` context bar, an empty-worktree `View all on this host (N)` action, Settings repo-scope sync with dirty-draft protection, and non-locking manual host dropdown switching.
  - **Persistent `worktreeHostIndex:v1` lookup (`< 5 ms`)**: Indexes paired worktrees by `worktreeId`, globally unique `repoId` UUID (distinguishing colliding local vs remote paths and recognizing brand-new worktrees immediately), and unique normalized path, while guarding `local` snapshots against non-existent remote paths and removing cache-wiping `invalidatePairedEnvRepos()` on `workspace.changed`.
  - **Async SWR + 600 ms auto-follow debounce + 45 s freshness TTL + visible keep-alive**: Switches hosts instantaneously from cache without flashing empty, coalesces rapid sidebar clicks to the final host, skips redundant `status` calls on same-host worktree switches or within 45 s TTL, and pauses 60 s background keep-alive when the panel is hidden.
  - **Coalescing write queues & `written.hash` chaining**: Merges concurrent policy saves per `(host, scope, repo)` and chains `written.hash` to eliminate self-inflicted `POLICY_CONFLICT` errors, updates cached snapshots in-place from mutation responses (avoiding serial `status --all` refetches), adds optimistic updates with rollback and coalescing for `presence`/`pause` toggles, and offers a `Overwrite with my changes` recovery action on genuine external conflicts.
  - **Underlying `orca_subprocess` fixes**: Replaces `mtimeMs:size` with a stable `environmentsConfigFingerprint()` (ignoring `lastUsedAt`/`updatedAt`), sends raw `\r` instead of `--enter` on reused terminals, and short-circuits repeated Host API `workspace.list` probes when Orca returns zero paired host workspaces.

## 1.9.2

### Patch Changes

- c16cebb: Deduplicate and streamline internal CLI, kernel, adapter, and plugin implementation modules while preserving behavior and reducing bundle sizes (`owlgate.bundle.mjs` -6.0%, `owlgate-worker.bundle.mjs` -8.2%), and avoid opening SQLite twice per hook evaluation in `review-gate.ts`.

## 1.9.1

### Patch Changes

- 303a9bb: Polish Orca plugin panel UI and align project-level repo policy across linked worktrees: move Settings to a top-level tab beside Oracle, discover policy scopes at Orca project granularity (`project.list` with project-collapsed fallbacks and alias canonicalization), inherit primary checkout `.owlgate/policy.yaml` from linked git worktrees when no child override exists, use original English thinking effort values (`low`/`medium`/`high`/`xhigh`), fix typography/control sizing & truncation, and redesign Reviewer/Oracle list items with unified `StatusPill` and `KindTag` components.

## 1.9.0

### Minor Changes

- 54de018: Make `owlgate oracle plan` a configurable, bounded, zero-human assistive review:

  - Add optional `oracle.plan_max_rounds` policy setting (default `2`, configurable `>= 1` across global/repo policy layers and `owlgate config set|unset|promote`; `1` enables single-pass advisory mode). Note: `oracle` is omitted from `policy/default.yaml` for mixed-version safety; setting `oracle.plan_max_rounds` in a shared `.owlgate/policy.yaml` requires teammates/CI on this CLI version or newer (keep it in `~/.config/owlgate/policy.yaml` for personal overrides).
  - Add optional structured `findings` (`blocker` / `major` / `minor`, `section`, `acceptance_criteria`, `prior_id`) and `resolved_prior_ids` to `oracle-conclusion.schema.json`, calibrate `prompts/oracle-plan.md` with a 3-question Blocker Admission Gate and Non-Blocker Blacklist, and enforce verdict/criteria consistency in the kernel.
  - Reuse active `revise` plan cases across rounds with per-round snapshots, pure Markdown section diffs, `--note` author rationale support, unchanged-plan guards, and deterministic Round 2+ convergence freeze (`enforcePlanConvergenceFreeze`).
  - Automatically soft-land unresolved blockers at `plan_max_rounds` as `APPROVE` (`exit 0`, zero human wait), expose `softLanded`/`round`/`planMaxRounds`/`advisoryWatchpointIds` in CLI JSON and `owlgate report`, and forward unresolved items as non-binding advisory watchpoints to `owlgate review`.

### Patch Changes

- 413b548: `owlgate guidance install` now has Codex trust OwlGate's hooks automatically, like Orca does: it asks `codex app-server` to trust exactly the hooks it just wrote, so no manual `/hooks` step is needed. On POSIX, the Codex hook is pinned to the absolute interpreter and entry of a user-level OwlGate install (Orca plugin, managed install, or global npm). Checkouts, project-local installs and Windows keep the manual `/hooks` flow. Status now requires the exact `trusted_hash`, and it shows a hook the user explicitly disabled in Codex as `disabled_by_user` instead of `needs_trust`.

## 1.8.0

### Minor Changes

- 3647106: Add CLI-first workflow guidance (`owlgate guidance install|uninstall|on|off|status` and non-blocking `owlgate remind`) for Claude Code, Codex, and Antigravity without touching user repositories, harden anti-recursion via staleness-bounded active worker terminal handle checks, include branch plan-approval visibility in `owlgate report`, and add an Agent auto-reminder status card in Settings -> System for local and paired remote hosts.

## 1.7.2

### Patch Changes

- 4d5d020: Speed up paired-host CLI auto-upgrade by streaming framed base64 chunks without `--enter` prompt-wait overhead and using platform-safe chunk sizes (32 KB POSIX, 24 KB Windows `.exe`, 6 KB Windows `.cmd`), and format chunk transfer/timeout errors cleanly without leaking raw base64 payloads.
- c22ad5c: Harden remote paired-host performance paths and policy mutation error handling:
  - Guard `computePolicyFileHash` against unreadable/directory policy paths (`EISDIR`/`EACCES`) so `owlgate status --all --include-policy` and `config show` never crash, and include file hashes when reporting invalid global policy overlays.
  - Restrict permanent `hostApiSendTextUnsupported` marking in `orca-env.ts` to permanent method/permission errors (excluding transient `unavailable`/`invalid_params` errors and `null` responses), preventing permanent terminal-reuse degradation and unsafe write-command replay on transient runtime disconnects; also prevent `listModelsViaOrca` from falling through to CLI subprocesses after plugin deactivation.
  - Ensure `finishConfigMutation` and `panel.tsx` never treat stale fallback snapshots (`dataStale: true`) as fresh post-mutation policy after saves or conflicts.
  - Avoid duplicate `diagnostics.list` requests when switching hosts on the System tab with cached diagnostics, and refresh expired or cold-hydrated model catalogs when returning to the Review tab.
- 3b4b595: Optimize OwlGate plugin remote paired-host performance and fix Host API `runtimeId` matching:
  - Backfill `runtimeId` from `orca-environments.json` / `orca environment list` into discovered paired hosts and match `runtime:<runtimeId>` in both `resolvePairedEnvViaHostApi` and `canonicalizeWorkspaceHost` (fixing 100% Host API fallback and remote workspace misclassification as `local`).
  - Add a 60s TTL cache for Host API `workspace.list` lookups and persistent Host API terminal reuse via `terminal.sendText` (with confirmed handle-gone recreate, mutating command no-replay protection, `rate_limited` backoff, scrollback truncation retry, and 1.2s deactivate shutdown budget).
  - Cache resolved Node >= 24 binary paths (`_OG_N` / `$script:_ogN`) inside reused remote shells and tune Host API read polling (`40ms -> 80ms -> 120ms -> 200ms`).
  - Include optional `globalPolicy` in `owlgate status --all --include-policy`, consume it in the worker/panel to eliminate redundant `config show` RPCs on host switch and global saves, persist snapshot/model caches in `orca.storage`, and prevent model probes from blocking host-switch snapshots.
  - Unwrap macOS `Orca.app` CLI symlinks directly to the bundled Node helper with `--dns-result-order=ipv4first` and Happy Eyeballs timeout flags.

## 1.7.1

### Patch Changes

- d0053cc: Simplify Orca panel UI, fix scrollable layout so bottom settings button stays visible, add duration/token/icon telemetry on list rows, restore compact candidate model rows, remove read-only rule/prompt views, and reorganize System tab modules.

## 1.7.0

### Minor Changes

- 82d1892: Improve review convergence speed and add CLI/prompt telemetry to SQLite:
  - Tighten `prompts/reviewer.md` and `prompts/oracle-arbitrate.md` with a 3-question blocker admission gate, a 4-category non-blocker blacklist (adversarial FS/synthetic faults, safe-side conservatism, dead code/preview/micro-races, pre-existing behavior), and a Round 1 scope/speed budget.
  - Add optional `acceptance_criteria` to `ReviewerFinding` (enforced non-empty for every `blocker` by the kernel) and persist it in SQLite `findings`.
  - Inline filtered Round 1 source diffs up to 16,000 characters, switch Round 2+ to strict checklist re-review mode, deterministically downgrade promoted prior non-blockers and out-of-scope Round 2+ blockers in `enforceRoundConvergenceFreeze`, and separate blockers from non-blocking notes in `formatFindingsForDisplay`.
  - Record `cli_version` and `prompt_hash` on every Reviewer and Oracle round in `owlgate.v1.sqlite` (with automatic idempotent column migration for existing databases).

## 1.6.0

### Minor Changes

- 0943fe9: Ship the combined Orca plugin upgrade:
  - **System tab observability**: 20-sample per-host connection timing ring buffer, `v1.ping` latency test, `Connection` / `Version` / `Policy source` / `Model catalog` cards with `RelativeTime`, `Skeleton`, `Outdated` badge + copyable manual upgrade command, and `~`-abbreviated policy layer paths.
  - **Settings panel refactor**: `Scope` grouped selector (`Global default` vs `(overrides)` repos) with dirty-switch guard, `Toolbar` segmented navigation (`Review` / `Rules` / `System`), numbered `#1`/`#2` candidate fallback cards with enable toggles, availability status, and last-run attribution, independent Reviewer/Oracle `cross_family` controls, `Field` inheritance labels with `Restore inheritance` / `Set as global default` actions, changed-only patches, optimistic `--expect-hash` conflict reload, and direct delegation to `policy-writer.ts`.
  - **Host API in-process paired transport**: add `terminal:send` and `terminal:read` capabilities, use `orca.host.call` (`workspace.list` + fresh per-command `terminal.create`/`read`/`close` with unique nonce markers, 2000-line truncation guard, per-call timeouts, and Windows `powershell.exe -EncodedCommand` wrapping) as primary remote transport, with write-replay-safe automatic fallback to the `orca` CLI subprocess path with 2000ms Happy Eyeballs `NODE_OPTIONS` timeout and smart model-catalog cache TTLs.

## 1.5.0

### Minor Changes

- c8395af: Add safe layered policy writer (`src/adapters/fs/policy-writer.ts`) with optimistic concurrency (`--expect-hash` / `POLICY_CONFLICT`), `.bak` backups (auto-excluded via `.git/info/exclude`), atomic writes, and global L2 guard enforcement; add `owlgate config show|set|unset|promote|path --scope effective|global|repo`, minimal `version: 1` overlay template in `owlgate init`, redundant override hints in `owlgate doctor` and `owlgate config show`, and updated layered policy docs.

## 1.4.0

### Minor Changes

- 1c7de36: Implement three-layer policy loading (`default` < global `~/.config/owlgate/policy.yaml` / `%APPDATA%\owlgate\policy.yaml` < repo `.owlgate/policy.yaml`) with partial overlay schema validation (`policy-overlay.schema.json`, requires OwlGate `>= 1.3.0`), per-field provenance (`fieldSources`), `layers`, canonical `cross_family` normalization, fail-closed hook handling on malformed global files, overlay-aware commit policy diff detection, Oracle cross-family output in `policy test`, and `status --include-policy` layer provenance and hashes.

## 1.3.0

### Minor Changes

- 3e73c7c: Add role-level `cross_family` (`reviewer` and `oracle`, both defaulting to `prefer_cross`), optional `RoleCandidate.enabled` toggle, Oracle cross-family dispatch wiring (`oracle plan`/`decide`/`arbitrate`), session-reuse invalidation when a selected model changes or is disabled, and kernel-level L2 short-circuiting.

  **Upgrade note**: `cross_family.oracle` defaults to `prefer_cross` (preferring a model outside the author's family when available). Older CLI/plugin versions (`< 1.3.0`, including `1.1.x` and `1.2.0`) reject policies containing `cross_family` or `RoleCandidate.enabled`, and on those versions `resolvePolicyForHook` / `evaluateLocalReviewGate` returns `passThrough: true` (`allow`) on invalid policy files — so all enforcing hosts MUST upgrade CLI and plugin together to `>= 1.3.0` before committing a shared policy that uses either key.

## 1.2.0

### Minor Changes

- aae8cf1: Remove default `effort: xhigh` overrides from `policy/default.yaml` so Reviewer honors the user's configured model effort (with explicit effort provenance and `owlgate doctor` warnings for repo policy overrides), and reactivate `INV-16` (ADR-0005) with whitespace-sensitive clean-sync `PASS` carry-forward for `owlgate review` and `owlgate check-push` across unrelated `main` merges/rebases (with `--force` opt-out). Also harden overruled finding ID-collision handling and block arbitration on superseded review cases.

## 1.1.5

### Patch Changes

- 331d6a3: Fix v1 review convergence and arbitration regressions: restore baseline regression and round-2 freeze guardrails in Reviewer prompts, exclude generated bundles/lockfiles from review effort escalation and incremental diff truncation, pass Oracle upheld and branch-level overruled context into subsequent review rounds (while ignoring re-raised overruled findings), restrict Oracle arbitration gating to `blocker` findings, and pace second auto-arbitration instead of immediately escalating at round 4.

## 1.1.4

### Patch Changes

- dc237d5: Keep the Orca plugin responsive on remote host switches by serving cached snapshots immediately with write-action protection and >1m stale red banners, deduplicating in-flight snapshots with 1m cooldown and exponential backoff up to 5m, deferring model catalog fetches to Settings, and preserving host/worktree caches on manual refresh.

## 1.1.3

### Patch Changes

- 69cbc7c: Speed up paired remote CLI transport by reusing per-environment sync terminals with automatic handle-invalidation rebuild, per-environment command serialization, staged `remote.exec` diagnostic timing logs, and async local policy dry-runs without `spawnSync`.

## 1.1.2

### Patch Changes

- ed95025: Replace remote CLI tag downloads with SHA-256 verified bundled-package sync, guard remote and local PATH shim overwrites with the `owlgate-plugin-shim` marker, ship `bin/owlgate-worker.bundle.mjs` unminified for auditability, and document paired-host execution, PATH shims, and uninstall cleanup in README.

## 1.1.1

### Patch Changes

- 51b1192: Restore the flat v0.5.0 panel aesthetic with bottom-right Settings navigation (Models, plain-Chinese Policy & dry-run, and System diagnostics with log copy/export), 2-tab Reviewer/Oracle main view, theme-aware PNG agent/model brand icons, unified notice bar, deduplicated model catalog diagnostics, and unified prompt templates overview.

## 1.1.0

### Minor Changes

- effe86a: Restore interactive multi-host/server switching (`local` + paired Orca environments `env:*` with 1-click CLI install/update), live model switching/picker for Oracle and Reviewer candidates, and interactive `.owlgate/policy.yaml` & presence/pause configuration controls in the OwlGate v1 Orca plugin panel, backed by `owlgate config set --patch` and `owlgate status --all --include-policy`.

## 1.0.1

### Patch Changes

- f958f51: Bundle Orca plugin worker dependencies into `bin/owlgate-worker.bundle.mjs` so GitHub plugin installs start cleanly without `node_modules/`.

## 1.0.0

### Major Changes

- c4cec32: Refactor owlgate into the v1.0.0 Oracle + Reviewer policy layer built on Orca orchestration and forge required commit statuses (`owlgate/review`). Removes legacy isolated worker process launchers, HMAC tag attestations, merge takeover, and v0 CLI commands (`submit`, `plan-review`, `decision`, `verify-push`, `attest`, `merge`, `ketchup`, etc.) in favor of `owlgate review`, `owlgate oracle`, `owlgate policy test`, `owlgate why`, `owlgate check-push`, and `owlgate report`.

## 0.5.0

### Minor Changes

- b20b333: perf(plugin,cli): serve cached snapshots immediately with background refresh (SWR), consolidate snapshot fetches into a single `config show` roundtrip, run read-only `owlgate serve` commands concurrently with push `ledger.changed` events, add exponential SSH reconnect backoff and ControlMaster multiplexing on non-Windows hosts, persist paired-env caches with startup warmup, and gate only write buttons via `liveReady`

## 0.4.3

### Patch Changes

- 13c2241: Default the Orca sidebar panel host selector to the machine of the currently open project/workspace and follow workspace switches while preserving manual overrides within the same workspace.

## 0.4.2

### Patch Changes

- cca24e3: fix(plugin): wrap candidate `ListItem` in `List`, keep `Button` children text-only, and serve PNG brand icons for Orca `<Image>` compatibility

## 0.4.1

### Patch Changes

- 28aa0db: Improve preflight reliability in linked worktrees, merge-base accuracy, and post-approval review speed:

  - Inherit the primary checkout's `.owlgate/config.json` in Git linked worktrees when no worktree-local override exists (with strict linked-worktree `commondir` guards excluding submodules and bare repos), restoring configured `preflight.commands` and setup settings inside Orca worktrees.
  - Update `getMergeBase` to compare local `<defaultBranch>` against `refs/remotes/origin/<defaultBranch>` and select the fresher merge-base (preferring origin on divergence), preventing stale local `main` refs from pulling already-merged PRs into review diffs.
  - Route post-approval docs-, comment-, or test-only increments on the same `(repo, branch, baseSha)` through a settled incremental `diff_review` scoped to `approvedHead..head`, preserving `INV-01`, `INV-02`, and `INV-16`.
  - Add deterministic GitHub Actions workflow guard `npm run check:workflows` (`R-17`) verifying 40-hex SHA pins, referenced `package.json`/`tools/` scripts, and `run:` event-interpolation safety.

## 0.4.0

### Minor Changes

- d0b4f34: Improve Orca cockpit panel usability, model icons, execution record readability, and cross-timezone scheduled autopilot:

  - Render all panel timestamps in the viewing machine's local timezone with second-level precision (`MM-DD HH:mm:ss`, plus `YYYY-MM-DD HH:mm:ss (UTC±H)` in verdict details).
  - Resolve primary repository names instead of linked worktree folder names when `origin` is absent, and surface decision outcome, blocking count, repository, and branch in execution record titles.
  - Bundle MIT-licensed official provider/agent SVG icons (`assets/icons/`), left-align candidate model rows with their brand icon, and replace generic robot icons in the model picker list.
  - Make in-progress runs in Overview always clickable to open their live detail view, with a jump-to-session button when bound to a workspace or terminal.
  - Rename overnight autopilot in the UI to Scheduled Autopilot, add an `overnightWindow.enabled` toggle and explicit IANA `timezone` selector (with one-click local timezone sync) persisted in user settings and evaluated consistently across remote hosts.

### Patch Changes

- f999cb5: Prevent overlapping `owlgate submit --extended` runs from consuming an extended QA round while the preceding round is still active:

  - Require the preceding round to have explicitly failed (`status = 'failed'` with no decision), been abandoned (exited local owner process or exceeded stale timeout), completed an unattested approval, or received an arbitration `EXTEND` verdict before `reserveReleaseQaRound` grants an extended round, rejecting live in-progress rounds with `ROUND_IN_PROGRESS`.
  - Record a `failed` ledger event in `owlgate submit` when worker dispatch, settlement validation, or an unexpected error terminates a reserved release-QA run before settlement, and persist `repo`/`patch_id` on `settled` release-QA events so `owlgate submit` can resume attestation via reuse after a tag-write failure.

- 221f7bd: Fix Windows paired-terminal `--roles-json` quoting in PowerShell 5.1 and broaden paired-server SSH auto-matching across `Include`d SSH configs, multiple endpoints, and `runtimeId`-verified fallback probes with concrete failure diagnostics.
- f801c46: Improve release-qa review convergence and first/second-pass efficiency:

  - Filter trusted base-commit `linguist-generated` artifacts (such as `bin/owlgate.bundle.mjs`) out of inlined review diffs, prioritize `.gitattributes` and source files ahead of tests/docs, and raise inline diff caps to 48 KB while keeping CI verification of generated bundles clean.
  - Close the `NOT_ADDRESSED` re-injection bypass in settlement when the kernel has already verified a prior repro fixed on `head`, while escalating inconclusive prior repros on both `APPROVED` and `REJECTED` paths.
  - Inject commit intent (or `--intent`) and optional `--fix-report` into review prompts, and return a structured fix brief (`verdictPath`, `blockingFindings`, `downgradedFindings`, `repeatedBlockingIds`) on rejected/escalated `submit` runs.
  - Reset branch rejection history after an `APPROVED` or `WAIVE_AND_MERGE` round, record `findingCategories` on settled rejections for `owlgate insights`, and normalize leading PCRE inline regex flags (`(?m)`, `(?i)`, `(?s)`) in sandbox repro verification.

- 2fd4c8f: Polish Orca panel layout and expand Orca visual QA coverage:

  - Replace the wrapping 7-day metric strip with a 2-column muted grid and add a clean empty state when idle.
  - Upgrade model candidate rows to a two-tier hierarchy with official brand icons on both candidate rows and agent filter pills.
  - Rename the settings tab to `Delegation and safeguards` with a live status badge and compact footer schedule label at 360px.
  - Expand `panel.check.ts` to 5 deterministic scenarios, upgrade `tools/panel-shots.ps1` for all 5 views + scenario mode, and add automated Orca visual contract tests.

## 0.3.0 (2026-12-07)

### Minor Changes

- 4eefc13: feat(kernel,cli,plugin): coalesce active escalations per branch, add `owlgate dismiss`, and route pending decisions back to the main session

### Patch Changes

- 9137eef: Fix Oracle and arbitration visibility, model role fallback, and extended round enforcement:

  - Emit `run_created` (and failure events on errors) for `decision` and `plan-review` runs, and project `escalated` and top-level `events.decision` into the `runs` table so Oracle decisions, plan reviews, and arbitration verdicts appear accurately in `owlgate status` and the Orca panel.
  - Persist `decision` in arbitration settlement payloads and display `EXTEND` (`Extend review`), `Arbitrator` / `Planner` active roles, and `ARBITRATION` escalation tiers in the cockpit snapshot.
  - Fall back `arbitrator` to the configured `oracle` role and `planner` / `ketchup` to `oracle` -> `reviewer` in detailed model mode.
  - Require a ledger arbitration `EXTEND` verdict for the current round before `owlgate submit --extended` unlocks an extended QA round beyond `maxQaRounds`.

- 9df3ace: Fix remote connection to Windows Orca hosts: set `ELECTRON_RUN_AS_NODE=1` in generated CLI shims so `Orca.exe` runs in Node mode instead of hitting Electron's single-instance lock, report non-zero exit codes in Windows paired-terminal commands, and support Windows OpenSSH shells for paired-server SSH matching and `serve` channels.

## 0.2.1 (2026-12-07)

### Patch Changes

- 0aaabf2: fix(plugin): a paired Orca server also finds its SSH host among the SSH hosts Orca lists (`orca host list`), matches a DNS name against its IP, and works without `~/.ssh/config`; Settings → System says whether the search is still running or found nothing. The model rows drop the oversized agent icons and use Orca's expand icon, and Save/Undo appear only with unsaved changes. Adds `tools/panel-shots.ps1` for visual checks.

## 0.2.0 (2026-12-07)

### Minor Changes

- a730d0e: feat(plugin,cli): faster remote hosts. `owlgate serve` keeps one SSH session open per host, and a paired Orca server whose address matches an `~/.ssh/config` host uses it automatically (about 0.5s instead of 5-7s per refresh). Actions return before the follow-up refresh. Settings → System shows how the host is reached, and the diagnostics log gains a Copy button. Fixes Windows workers that could not find `orca.exe` or start `ssh` (missing `PROGRAMDATA`).
- cf6e8b1: feat(cockpit,agent-cli): unified Bot-style model picker with local agent icons, plus Antigravity (`agy`) and OpenCode gate execution and dynamic Orca agent discovery

## 0.1.2 (2026-12-07)

### Patch Changes

- 44e2a55: Orca plugin: a status bar item shows "Needs You N" while escalations wait for a decision and "OwlGate · N running" during reviews; it and the new `Mod+Alt+G` shortcut toggle the right sidebar. A new escalation now raises a desktop notification (setting "Desktop notification for Needs You", on by default; escalations already pending when Orca starts are not replayed). The panel polls only while a review runs and otherwise follows the worker's pushes. The manifest drops the deprecated `publisher` field and the unused `secrets:own` capability. `npm run plugin:check` runs Orca's validator and renders the panel scenarios in `src/apps/plugin/panel.check.ts`.

## 0.1.1 (2026-12-07)

### Patch Changes

- d039eaa: Cockpit panel refresh: host switching reuses cached host/CLI data instead of a forced full resync; the host picker is a dropdown; footer with plugin and CLI versions stays pinned at the bottom; diagnostics log starts collapsed; settings put agent, model and effort on one line per candidate.

  Run records now show status, branch, model, review token usage, duration and blocking findings. Review workers record agent, model, tokens and duration on every `settled` event, and `config show` returns them per run. From Orca (`agents.list`, `agent.listSessions`, new `history:read` capability) the panel shows the coding agent behind active runs (with a working jump to its terminal) and the coding sessions' token usage per run. "Open in editor" now only appears when the selected workspace is the run's repo, and no longer refuses when several worktrees of the same repo are open.

- Model settings pick step by step: agent, then that agent's models (versioned first, then "latest" aliases, then routing groups), then effort with a new "default" option that leaves effort to the agent CLI. `effort` is now optional in config and model selection (older configs still load). Run records show the short repo name, wrap long evidence paths, and label safety facts as "Evidence n/5". The overview uses a one-line stats summary and lists five recent runs. The plugin gets an owl icon, sidebar glyph and a cover image for Orca's plugin page.

## 0.1.0 (2026-12-06)

Initial public release of **OwlGate** (`matrix7095/owlgate`) with unified repository, CLI (`owlgate`), and Orca Desktop plugin (`matrix7095.owlgate`) naming.

### Highlights

- **Stability Skeleton & Verification Guards**: Single-source JSON Schemas (`contracts/schemas/*.schema.json`) compiled to TypeScript types and standalone zero-import Ajv validators, AST architecture layering checker, 22 tracked invariants (`INV-01`..`INV-22`), rules-enforcer verifier, inline exception ratchet (`owlgate-allow`), schema breaking-change detector, dependency policy (`<= 3` runtime deps, zero install scripts), TLA+ models with negative variants, and meta-tests.
- **Kernel, Gates, Oracle Arbiter & Attestation**: Deterministic L2 guardrails (`policy/l2-rules.yaml`), empirical base-vs-head repro verification in a 2-slot isolated worktree pool (`.owlgate/pool/{a,b}`), delta convergence review loop with isolated worker `HOME`, RFC 8785 HMAC-SHA256 signed annotated Git tags (`refs/tags/owlgate/attest/<head_sha>`), SQLite WAL expand-contract ledger (`~/.local/state/owlgate/ledger.v1.sqlite`), user-wide ordered model chains (`~/.config/owlgate/settings.json`), and built-in `github`, `gitlab`, `gitea`, and `generic-git` forge adapters.
- **Overnight Autopilot & Morning `ketchup`**: Reversible L1 Oracle decision delegation with mandatory `rollback_plan`, deterministic L2 pause, `ketchup` morning briefings, TSV `trail`, and P13 fix-hierarchy `insights`.
- **Orca Trusted-Worker Plugin (`matrix7095.owlgate`)**: Compact right-sidebar cockpit (`Overview`, `History`, `Settings`), Orca native host switcher and model catalog integration, zero-SSH remote terminal `--frame` transport, one-click bundled/remote CLI installation, `agent.tool.before` early guard, secret-redacted diagnostics export, and `.owlgate` isolated verdict editor.
