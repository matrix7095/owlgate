# OwlGate identity and writing guide

OwlGate is the decision gate between coding agents and the project owner. It helps coding agents in Orca get a plan reviewed, check a commit before push and ask for a routine decision overnight. Show how this saves the owner a handoff or an interruption. Keep all three tasks recognizable across the CLI, plugin, repository and agent instructions.

## Start with the decision

| Audience | First question | Show first | Where to go next |
| --- | --- | --- | --- |
| Developer evaluating OwlGate | What did the reviewer catch? | A shared path returned another host's data. The author added the host ID. Reviewer verified the fix. | [Try a preview](../../README.md#quick-start) |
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
- **Orca screenshots.** Use the 480 px panel with synthetic projects. In the usage guide, show the Host list and link to its filtered view. Pair a plan note with a verified fix in the guide. Show the selected duration and scope for delegation. Label replays and possible icon placeholders. Keep account names, paths, private projects and actual quotas out of published examples.
- **README.** Keep it a landing page a newcomer takes in within half a minute: the one-line promise, the review example, the three tasks, delegation with its scope and stop condition, a minimal quick start and links. Everything else lives in [the usage guide](../guide/usage.md). Use the icon once at the title. Show the review example first. Put delegation with its scope and stop condition. Keep both examples readable as prose when motion is unavailable. Name each GIF as an example in its alt text. Use the matching language, including the text inside frames.
- **Motion.** Keep each walkthrough near ten seconds, with a stable layout and a single sequence of changes. The review example follows the host cache key from plan to verified fix. The overnight example follows a choice about reusing a function. Times illustrate a sequence, never a latency claim. Keep demonstrations in `docs/media/`, separate from the plugin runtime. Use synthetic data.
- **Live panel.** Follow [the panel system](panel-design-system.md). Use Orca components and theme tokens. Keep motion and brand colors in the presentation assets.

## Change a surface

Start from [the showcase playbook](../guide/maintaining-showcase.md). Update the corresponding example in both languages, then check the next action against the current CLI help or panel. Record which parts you inspected in the PR. Screenshots of panel content cannot verify the sidebar button that hosts it.
