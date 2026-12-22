# OwlGate identity and writing guide

OwlGate is the decision gate between coding agents and the project owner. It helps coding agents in Orca get a plan reviewed, check a commit before push and ask for a routine decision overnight. Show how this saves the owner a handoff or an interruption. Lead public pages with one benefit: another agent checks your commits before you push. Plan review and overnight delegation follow it. Keep all three tasks recognizable across the CLI, plugin, repository and agent instructions.

## Start with the decision

| Audience | First question | Show first | Where to go next |
| --- | --- | --- | --- |
| Developer evaluating OwlGate | What did the reviewer catch? | A real case with a public pull request. In PR #178 `--skip false` counted as `--skip`. Reviewer blocked the commit, then verified the fix. | [Install the plugin](../../README.md#quick-start) |
| Author planning a change | What could fail before I write the code? | A reply from a previous host can arrive after switching. Ask for a test of that case. | [Plan example](../../skills/owlgate/examples/plan.md) |
| Coding agent | What can I do now? | Command, prerequisites, expected result, side effects and stop condition | [Operator skill](../../skills/owlgate/SKILL.md) |
| Owner away overnight | Which choices can wait? | An authorized, routine choice between two approaches. Reserve uncertain or high-risk choices for the owner. | [Delegation](../guide/overnight-autopilot.md) |
| Contributor | What must stay true? | The same decision, evidence and action in the CLI and panel | [Engineering rules](../../CONTRIBUTING.md) |

Use the outcome as the headline. Name the actor in the explanation. Reviewer inspects committed changes. Oracle reviews plans, compares eligible options and arbitrates disputes. The coding agent makes edits and runs tests. Orca hosts sessions. The Git host enforces required checks.

## One vocabulary

| English | 简体中文 | Use |
| --- | --- | --- |
| Code review | 代码审查 | Lead with a specific finding and its fix. Use `BLOCK` and `PASS` for actual verdicts. |
| Plan review | 方案审核 | `APPROVE` applies to the plan. The commit still needs its own review. |
| Overnight delegation | 智能托管 | The agent can ask for a decision during authorized work. State the scope and give a small example. |
| Human input required | 需人工 | Say which decision needs the owner and why. |
| Policy preview | 策略试跑 | Describe what would happen. A preview provides no review verdict. |

Keep public examples about the choice, the evidence and the next action. Avoid promises of unattended completion, automatic merging or guaranteed use of a different model family. Keep operational recovery steps in the relevant reference. For UI strings use the [panel vocabulary](panel-design-system.md) and both message catalogs.

## Visual sources

- **App mark.** Edit [the 256-unit owl](../../assets/icon.svg) first. Export [the 256 px PNG](../../assets/icon.png) with transparent outer corners. Keep the round amber body, light face, bright eyes and single chest feather.
- **Sidebar.** Maintain the single 24-unit monochrome path in `orca-plugin.json` under `contributes.panels[].icon`. Keep the eyes separated from the rim and use the host foreground. Inspect at 16, 20 and 24 px on both themes and in the selected button. The catalog PNG and the status bar control have different jobs.
- **Catalog.** Use the same owl on charcoal `#12161E` with amber `#E8A33A`. Keep [the cover](../../assets/cover.png) a static English PNG, 1600 × 1000, at most 1 MiB. At 400 px wide the name and all three tasks must still read. Describe the visible content in `cover.alt`. Leave out versions and live identifiers.
- **Plugin page screenshots.** Keep up to six 1600 × 1000 English PNGs in `assets/screenshots/`, each at most 1.5 MiB. Each frames a real panel image from `docs/media/` with one short benefit and an “Example data” label. Leave out the panel footer, which shows a version.
- **Orca screenshots.** Use the 480 px panel with synthetic projects. In the usage guide, show the Host list and link to its filtered view. Pair a plan note with a verified fix in the guide. Show the selected duration and scope for delegation. Label replays and possible icon placeholders. Keep account names, paths, private projects and actual quotas out of published examples.
- **README.** Keep it a landing page a newcomer takes in within half a minute: the one-line promise, the plugin install command, a real review case, the three tasks with code review first, delegation with its scope and stop condition, a minimal quick start and links. Keep the install command above the first animation. Everything else lives in [the usage guide](../guide/usage.md). Use the icon once at the title. Show the review case first, link its pull request and say which facts come only from local records. Keep both GIFs readable as prose when motion is unavailable. In the alt text, name the review GIF as a real case and the delegation GIF as an example. Use the matching language, including the text inside frames.
- **Motion.** Keep each walkthrough near ten seconds, with a stable layout and a single sequence of changes. The review case follows PR #178 from plan to verified fix, with the steps and verdicts as recorded. The overnight example follows a choice about reusing a function and uses synthetic data. Times illustrate a sequence, never a latency claim. Keep demonstrations in `docs/media/`, separate from the plugin runtime.
- **Live panel.** Follow [the panel system](panel-design-system.md). Use Orca components and theme tokens. Keep motion and brand colors in the presentation assets.

## Change a surface

Start from [the showcase playbook](../guide/maintaining-showcase.md). Update the corresponding example in both languages, then check the next action against the current CLI help or panel. Record which parts you inspected in the PR. Screenshots of panel content cannot verify the sidebar button that hosts it.
