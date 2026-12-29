# OwlGate panel design system

Effective 2026-12-08. This specification covers every view and component in `src/apps/plugin/panel.tsx` and its UI modules. Check changes against these rules and the actual rendered scenarios in `src/apps/plugin/panel.check.ts`. See the [identity guide](identity.md) and [agent workflow](../guide/agent-workflow.md).

## 1. Principles

OwlGate quietly monitors work in Orca. The owner should be able to see how far the selected worktree has progressed, which agent and model ran each step, how much time and usage it took, what was found, fixed or decided, and what still needs a person.

- Follow the worktree selected in Orca's sidebar by default. Avoid duplicating worktree navigation.
- Lead with duration, usage, findings and fixes. Only an owner question comes before these totals.
- Keep ordinary review loops quiet. Reserve red for human attention and errors.
- Order timelines, lists and logs newest first. In the host's All view put owner actions above the unchanged list. Show only matching rows in the failed filter.
- Clicking a row opens details. Give side effects separate buttons that explain the consequences.

## 2. Platform

Use only components exported by `orca` (see `src/apps/plugin/orca-types.d.ts`). Let Orca control fonts. Use `tone` with `neutral`, `accent`, `success`, `warning` or `danger`. Never specify color values. Design for 360–480 px without horizontal scrolling at 360 px. Use `truncate` for long single-line text. Use Orca's `Spinner` for work in progress and add no animations.

## 3. Color

### 3.1 States

| State | Tone | Presentation |
| --- | --- | --- |
| Running | `neutral` | Spinner and label |
| Block or revise | `neutral` | Text |
| Pass | `success` | Small dot with label or text, no pill |
| Approved or decided | `success` | Approval or chosen option |
| `NO_CHANGE` | `neutral` | Not worth it. Under the latest row give the full reason and revisit condition. Never count this as a pass. |
| Skipped by policy or `--skip` | `warning` | Label and reason in details |
| Human, `ESCALATE_HUMAN` or unresolved disagreement | `danger` | Text, optional pill |
| Error or tampering | `danger` | Text, optional pill |
| No runs | `neutral` | Text |

### 3.2 Other elements

- Use `accent` for at most one primary action per view, selected segmented values, current model markers and text actions such as Change, Project or Restore inheritance.
- Use native `Tabs` underlines for scope and settings pages. Show a solid neutral gear when settings are open.
- Use `danger`, `warning` and `neutral` for blocker, major and minor respectively. Mark fixes with `success`.
- Inline diff counts use `success` for additions and `danger` for removals. Exclude these numbers from the count of danger containers.
- Mute secondary details such as model, duration, time and explanations.

### 3.3 Restrictions

A block is ordinary review work. Never mark it red. Never use accent for a status, including running. Always pair color with text. Recheck the mapping if more than three danger elements appear on one screen. Keep persistent danger alerts to one.

## 4. Type hierarchy

| Level | Use | Style |
| --- | --- | --- |
| L1 | Worktree or project name, host totals, owner question | Semibold `Text` at body size (`sm`) |
| L2 | Step name or card heading | Default medium, semibold for running or open steps |
| L3 | Result, finding, setting or model name | Default `Text` |
| L4 | Agent, model, duration, tokens, relative time and hints | Small muted text |

Use at most two levels per line. Stack each small L4 total label over a medium-weight `sm` value, one size larger than the label. Use the widths in 6.6 so short values spread across the row and English counts fit at 360 px.

## 5. Layout and spacing

Keep the order header, scope, title, content, footer. Separate sections with `Separator` or fine lines. Use rows and separators for lists. Use the same card rhythm for both settings tabs without extra separators. Group totals in one card. Only an inline editor may nest a card to keep controls legible. Use Orca spacing tokens (`xs` within rows, `sm` for padding, `md` between sections). Never hardcode spacing in pixels.

Use `SplitRow` with names left, status and unwrapped times right. Give the worktree title one status word on the right and the branch its own line. In project lists preserve the name and current marker first.

### 5.1 Surfaces

Use `src/apps/plugin/panel/ui/surfaces.ts`. The guard in `tests/unit/panel-surfaces.test.ts` rejects direct `radius`, `background` or `border` in views. Use `md` radius and `sm` padding except where noted.

| Surface | Appearance and use |
| --- | --- |
| `CARD` | Card fill and thin border for groups, totals, drawers, save bars and inline editors. Use `CARD_FOLD` with `xs` vertical padding for a single `Collapsible`. |
| `INSET` | Subtle fill without border for owner actions, delegated decisions awaiting review, options, step details, previews, confirmations and scripts. Lists use `LIST_INSET` with no horizontal padding. Pad the heading by `sm`, as in the host attention list. |
| `LIVE` | Subtle fill, thin border and no horizontal padding for the running step only. |
| `STRIP` | Subtle single-line action receipt. |
| `EDITING` | Thin accent border around a row with an open editor. |

### 5.2 Alignment and disclosure

Align to the page edge, the card's `sm` inset or the row's `sm` inset. Avoid padded button headings or extra list wrappers. Align hints, commands and buttons with the step's leading arrow. Use native `Collapsible` arrows or `ListItem` with `disclosure(isOpen)` (`next` closed, `expand` open). Never draw arrows as characters.

Count each state separately on host and project pages, including worktrees with no runs. Say all passed only when every worktree passed. Label totals for duration, usage and findings as covering only worktrees updated today.

## 6. Components

### 6.1 Header and footer

Show OwlGate, the connection pill, host menu, refresh and settings `IconButton` controls. Select the gear while settings are open. Distinguish ready, paused, delegated, cached, syncing, sync failed, offline and disconnected. Ready indicates connectivity. Running describes active work.

Use Orca's native `Select` so text-only options float over content. The first option follows the active workspace and is the sole follow switch. Prefix it with the effective host while following. List each host by name with local and current markers where applicable. Mark the effective host in both modes. Add offline or sync failure text only for other hosts. The pill already describes the current host. Selecting a host pins it until following is selected again. With unsaved policy edits, require confirmation before discarding and switching.

Show the noninteractive plugin version and a Diagnostics button for review diagnostics in the footer. Collapse Diagnostics to an icon when updates need room.

### 6.1.1 Bottom drawer

Set `shrink={false}` and cap height at 280 px. Only the body scrolls. Pin actions below it.

### 6.2 Scope

Use native `Tabs` for Worktree (default), Project and Host and for the two settings pages. Preserve selection announcements and arrow navigation.

### 6.3 Pipeline

Connect status dots vertically. Each step has a leading native disclosure, dot, step name, muted truncatable `agent · model` and right-aligned verdict. On expansion let agent and model wrap on their own line. Mute the second line with duration, usage, one result sentence and relative time on the right. Show newest first. Use `LIVE` and a spinner for the running row, keeping its disclosure aligned. Click to toggle inline details. Open only one step at a time.

### 6.4 Details

Order the trigger, current findings, fixes, disputes and rulings, then actions. Format findings as `severity · description · file:line · state`.

### 6.4.1 Owner questions

For `ASK_OWNER` or `ESCALATE_HUMAN` with options, place the question below the worktree title and above totals.

- Lead with the bold L1 question and a small muted reason for involving the owner.
- Give each option a subtle inset, a wrapping L2 name and a secondary Copy answer button on the right. Mark only Oracle's recommendation. Explain benefits and costs, with a small warning for irreversible choices.
- Explain how to answer and what happens without an answer. Copy the English handoff with the original label, option and case. The owner pastes it into the original conversation. Copying records nothing.
- Omit duplicate questions, directions to the conversation and troubleshooting commands from the timeline step. Keep the fallback hint for older hosts without these fields.

### 6.5 Side effects

| Action | Control |
| --- | --- |
| Open an active terminal | Primary accent |
| Resume a closed session | Secondary outline with explicit agent restart warning |
| Immediate destructive write such as clearing overrides | Dedicated button with danger text |
| Overrule and roll back with a human badge already visible | Neutral secondary outline with persistent inline compensation details, keeping one danger indicator |
| Move or delete draft candidates | Three trailing neutral ghost icons as in 6.8 |

### 6.6 Totals

Use one `CARD` and one row with 27% for time, 28% for usage and the rest for findings. Put a today-only scope note first where applicable. Lead with remaining blockers and append fixed counts in `success`. Once all blockers are fixed show just the fixed count in `success`. With advice alone, use a success label for no blockers and mute the advice count. On a clean pass show None in `success`. Use an em dash for unavailable or running totals.

### 6.7 Setting sources

Mark inherited global values with small muted text. Mark repository overrides with an accent reset action. Reset and Clear overrides write immediately. Offer Undo in the receipt to restore the last value. Disable it with unsaved edits and remove it on dismissal, scope change or host change. When the panel cannot restore fields such as `rules`, list what clearing removes before the action and omit Undo.

### 6.8 Model candidates

- Show rank, icon, name, a first-choice marker for the first model and `agent · effort`. Clicking the row opens inline search, agent groups, models with a current marker and segmented effort controls.
- Dim unavailable models and give a reason. Put a light warning at the end of line two below the reserve threshold. Explain that exhausted candidates are skipped even if ranked first.
- Add candidate defaults to a model outside the list. Leave it blank when all are present. In read-only mode keep names at normal brightness and dim only write controls.
- Use trailing `collapse`, `expand` and `delete` icons. Disable moving the first entry up and the last down. Deletion edits only the draft until Save.

### 6.9 Rubrics, delegation, reserves and host settings

Place the Rubrics `Collapsible` between Oracle and Delegation. Summarize enabled count and plan confirmation status.

- Use Reviewer (default), Oracle and Shared segments. Shared entries appear only once. Group built-in and custom rubrics by role. Switching groups leaves settings unchanged.
- Put plan confirmation first in Oracle, even with an empty catalog. Keep expandable help, repository source, reset and the older-host disabled hint. Exclude this switch from counts and usage.
- Give each switch a full row as in 8.1. The next `ListItem` shows the complete purpose, source or override, enforcement and disclosure. Expand one at a time to show mode, ID, reset, roles, stages, prescan, usage, path and preview.
- Expand usage details on demand to explain system rules, stage totals and limits across all groups. At 90% show one stage-specific hint, prioritizing over-limit stages. Omit permanent progress bars.
- Share one template action. Explain that remote hosts cannot open files or create templates. Local creation observes `INV-07`.

Use a separate Delegation fold between Rubrics and Quota reserve. Global settings include the default window, time zones with live offsets and custom IANA input, plus an optional probe with Test and expandable examples supporting copy, file save and path insertion. Repository scope shows only the allow switch and source. The footer action opens an inline drawer with duration, scope, the decision count from `delegation.max_decisions_per_lease` and one primary Start delegation button. During manual or scheduled delegation show a success pill with time remaining and a footer End delegation action. Reserve the term lease for CLI and configuration.

Place the Quota reserve fold between Delegation and loop settings. Show live remaining windows per agent with side-by-side five-hour and weekly selectors.

Apply these rules in Host & System.

- Keep the Agent setup ready count, refresh and reminders visible. Left-align the plain heading. Toggle the roster with a trailing `expand` or `collapse` icon. Leave reminders available during refresh. Collapse the roster and batch actions when all are ready or only reminders are paused. Otherwise show pending installation, repair and trust actions first. Preserve manual expansion while the host and problems stay the same. Group external skill management notices and identify affected agents in mixed setups.
- Use `SwitchRow` with the setting name as `Switch.label`, a right-aligned switch and an info icon. Avoid duplicate headings and on/off labels. Workspace status icons have one switch and no style selector. Explain meanings via the ghost info button's tooltip and toggle inline details on click.
- Use the same bordered fold for Version, troubleshooting logs and environment details. Keep plugin and CLI versions and status in a one-line summary while open. Avoid duplicates in the body. If automatic updates are enabled but the CLI is old, give a reason and next step below the switch.
- Expand by default only for an absent CLI, suspended automatic updates, skipped unmanaged installations or pending permission approval. Replace both plugin update actions with Copy approval command if new permissions are needed. Put the target version inside the footer update button. During automatic updates show neutral progress and hide manual commands and duplicate upgrade actions. Keep silent update details in the automatic CLI update info hint and the local CLI path in environment details.

## 7. Formatting

| Value | Format | Examples |
| --- | --- | --- |
| Relative time | Orca `RelativeTime`, short | Just now, 6m ago, 2h ago |
| Duration | Seconds below a minute, minutes and padded seconds below an hour, then hours and padded minutes | 56s, 4m36s, 1h12m |
| Tokens | Exact below 1,000, then K and M at one million with one decimal | 360, 2.2M |
| Commit range | Seven-character SHAs | `614a79b..9f3e2a1` |
| Last sync | Time today, yesterday plus time, date plus time for older entries | 18:06, Yesterday 18:06, Dec 24 18:06 |

## 8. UI copy and locales

The panel and plugin worker UI support `en` and `zh-CN`. Follow Orca `env.locale` by default. Host & System may override this in local plugin storage only. Never write the preference into `.owlgate/policy.yaml`. Keep sentences short and avoid exclamation marks. Maintain both catalogs in `messages/en.json` and `messages/zh-CN.json`. Compile with `tools/compile-i18n.ts` to `src/apps/plugin/i18n/generated/`.

Use English outside the UI, including CLI and kernel output, prompts, probe examples and copied answer templates. Keep original evidence, identifiers and quotes intact. Text badges use `[Plan]`, `[Rev R2]`, `[Decide]`, `[Arb]` and `[Human]`. The default emoji style is locale independent. Review terminal titles start with the repository name, as in `<repo> · Review R1` or `<repo> · Human`. Oracle titles keep `OwlGate · ...`.

Keep the same status terms in each locale. Use the corresponding catalog entries for Running, Block, Pass, Approve, Revise, Decided or `Chose <option>`, Ruled, Skipped, Human, Error, Tampered, No runs and Not worth it (`NO_CHANGE`). Keep step names Plan, Decide, Arbitrate and `Review R<n>` and their localized equivalents. Start buttons with verbs, such as Open terminal, Add candidate and Clear overrides. Show internal names like `case_id` and `upheld` only in details with `Code`.

### 8.1 Required naming and layout

Apply these rules to setting headings, switch labels, folds and options.

1. Name the outcome or problem prevented. Keep IDs, path prefixes, slugs and terms such as `owlgate/reviewer-lean-diff`, `lean-diff`, `premortem` and `case_id` out of titles and switch labels.
2. Prefer a verb and object or outcome. Aim for four to eight Chinese characters in the UI, avoiding abstract suffixes and compound headings. Aim for two to four English words, such as Avoid over-engineering or Trim noisy comments.
3. Give the title the goal and a muted secondary line the behavior. Allow it to wrap. Move IDs, source paths, token estimates and rule previews into expanded details as code or muted text.
4. Never crowd a `Switch` into `NoShrink` beside a `ListItem`. Orca keeps the full body-size label visible. Give the switch a full row with the short title and right-aligned control. Put the explanation, light status and disclosure on the next row. Distinguish duplicate custom names with repository or global suffixes.

## 9. State coverage

Shorten generated local host names to Local on narrow panels. Truncate long names with full tooltips. Keep full names in the menu and avoid repeating the header name in the host view. Terminal actions work immediately after host or worktree changes. Stale requests must never change current actions or hints.

Project and host views default to All. Offer a failed filter when a worktree has a block, revision request, error, tampering or human escalation. A block or revision can still be the agent's responsibility. Filter only the list, retain complete totals and keep routes back to the list and current worktree. Confirm discard or cancel before manually switching hosts with dirty policy edits.

In the host All view put owner actions above filters and the list. Show worktree, project, step and reason with direct navigation. Include human cases only, exclude errors and hide the section when empty. The Orca status bar shows no delegation or a waiting count when idle. During delegation append that count to remaining time. Keep the existing color and put errors and running counts in the tooltip.

When copying diagnostics reread the current host. Share only known durations, event names, states and failure categories. Use session-local worktree numbers and exclude absolute paths, terminal content and credentials. Suspend forwarding only for the affected path on a single-worktree failure.

| State | Required behavior |
| --- | --- |
| Loading | Use a `Skeleton` shaped like the final view. |
| Empty | Explain how to start. Offer just `owlgate review` to copy unless paused. Preview the reviewer and rule in an inset. A push only reminds. |
| Switching or restoring cache | Show the target host's cached data and last sync. Use Syncing in header and status bar during requests. Age or trimming alone cannot prove disconnection. Keep stale data read-only without retry, red alerts or a running spinner. Explain the lock and snapshot time below the settings header. |
| Offline or failed sync | Require evidence for offline. Treat timeouts as sync failures. Show one warning with reason, last sync and Copy diagnostics. Show Retry only with no request in flight. Explain that settings remain read-only until reconnection. Clear the warning on recovery. |
| Missing or outdated CLI | Use a disconnected warning and one persistent warning `Callout` with a single accent install or upgrade action. Keep just the version in the footer. |
| Errors and receipts | For errors or missing snapshots show one persistent danger `Callout` with cause and Retry. Keep transient neutral or success receipts in a separate single-line slot. Never obscure the warning or duplicate recovery controls. |
| Dirty or invalid policy | Pin Save and Discard below the scroll area at both widths. Keep edits on failure, explain why and allow Save again. Expand failed fields and use `Field.error` and `Input.invalid` in place. |
| Older CLI | Degrade gracefully when new fields are absent. |

## 10. Icons

Follow the [identity guide](identity.md) for the catalog and monochrome sidebar path in `orca-plugin.json`. Use `modelIconPath(agent, model, isDark)` for models and agents with the OwlGate icon as fallback. Use built-in Orca icons such as `check`, `bot` and `refresh` elsewhere. Avoid emoji. Give each icon-only button a screen-reader `label`.

## 11. Accessibility

Use `Button`, `IconButton` or `ListItem` for actions. Do not bind clicks to plain `Box`. Pair color with text. Make truncated content available in a tooltip or details.

## 12. Before merging panel changes

- [ ] All colors use `tone`. Surfaces follow 5.1 and disclosures use native arrows.
- [ ] State colors follow section 3, including neutral blocks and running steps.
- [ ] Lists and timelines run newest first. Expansion has no side effects. Write actions are explicit.
- [ ] Neither locale scrolls horizontally, overlaps or overflows at 360 or 480 px. CI also covers key 360 px views with `*.narrow.png`.
- [ ] Both themes were inspected via `tools/panel-shots.ps1` or `orca plugin shot`.
- [ ] Loading, empty, offline and error states work.
- [ ] Status words, steps, titles and switches follow sections 8 and 8.1.
- [ ] Each view has at most one primary accent action. Selected values and current markers are excluded.
