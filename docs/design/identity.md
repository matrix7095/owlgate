# OwlGate identity and writing guide

Agents that improve a project on their own tend to cause two problems: they build features nobody needs, and the author is the only one who checks the code. Start public pages there. Then say what OwlGate does about it: it reviews the plan before any code is written, a different agent reviews the commit, and the owner decides the direction. The headline is "You set the direction. Agents make the improvements." (你定方向，改进交给 Agent。) Below it, keep the three tasks recognizable across the CLI, plugin, repository and agent instructions: plan review, code review and overnight delegation.

Land two readers. A person should know within half a minute what they decide and how to start. An agent should find at once what it may do, the one procedure to follow and when to stop. Both procedures live in [How agents work with OwlGate](../guide/agent-workflow.md). Other pages link there and never repeat the steps.

## How we talk

The reader writes code. They know git, pull requests, code review and tests, and have never heard of OwlGate. Write like the documentation of a good open-source project: plain, precise and calm. Pages for agents (the workflow guide, the skill, the protocol) stay exact: commands, fields, exit codes and stop conditions are never simplified.

- **Use the normal engineering words.** Plan, code review, commit, merge and scope need no substitute.
- **Explain only what is specific to OwlGate,** once, at first use: the project scope is what the project does and does not do. Oracle reviews plans, Reviewer reviews commits.
- **Start from the problem and give the facts.** Tell a real case with its numbers and a link. Do not open with a label such as "decision gate".
- **Vary the sentences.** Avoid slogans, matched halves and rows that all have the same shape.
- **No baby talk.** No comparisons with school or home, no jokes in place of a term.
- **Write the Chinese as Chinese,** then the English on its own. Neither is a translation.

| | English | 简体中文 |
| --- | --- | --- |
| Too abstract | OwlGate is the decision gate between your coding agents and you. | OwlGate 是编程 Agent 和你之间的决策关口。 |
| Too childish | Agents grade their own homework. OwlGate sends someone to look for mistakes. | Agent 自己给自己批卷子，OwlGate 换个人来挑毛病。 |
| Right | The author is the only one who checks the code. OwlGate has a different agent review the commit. | 写完的代码只有作者自己检查过。OwlGate 会安排另一个 Agent 审查提交。 |

Test the first screen: can a developer say what OwlGate does, what they do and what the agent does?

## Start with the decision

| Audience | First question | Show first | Where to go next |
| --- | --- | --- | --- |
| Owner evaluating OwlGate | What do I still have to do? | The two problems, then a real case. In PR #357 an agent found a wasted turn after most reviews. OwlGate approved its plan, another agent reviewed the code and the owner merged it. | [Install the plugin](../../README.md#quick-start) |
| Developer who doubts the review | What did the reviewer catch? | PR #178. `--skip false` should mean "do not skip", and the new code treated it as `--skip`. Another agent blocked the commit, then passed the fix. | [Code review](../guide/usage.md#pre-push-code-review) |
| Author planning a change | What could fail before I write the code? | A reply from a previous host can arrive after switching. Ask for a test of that case. | [Plan example](../../skills/owlgate/examples/plan.md) |
| Coding agent | What can I do now, and when do I stop? | The task, the one procedure for it, what each answer means and what only the owner decides | [Start here](../guide/agent-workflow.md#start-here) |
| Owner away overnight | Which choices can wait? | An authorized, routine choice between two approaches. Reserve uncertain or high-risk choices for the owner. | [Delegation](../guide/overnight-autopilot.md) |
| Contributor | What must stay true? | The same decision, evidence and action in the CLI and panel | [Engineering rules](../../CONTRIBUTING.md) |

Use the outcome as the headline. Name the actor in the explanation. Reviewer inspects committed changes. Oracle reviews plans, compares eligible options and arbitrates disputes. The coding agent makes edits and runs tests. Orca hosts sessions. The Git host enforces required checks.

## One vocabulary

| English | 简体中文 | Use |
| --- | --- | --- |
| Code review | 代码审查 | Lead with a specific finding and its fix. Use `BLOCK` and `PASS` for actual verdicts. |
| Project scope | 项目定位 | The short text in `AGENTS.md` that the owner agreed to: what the project does and does not do. Use “direction” (方向) in headlines. |
| Improvement round | 一轮改进 | One pass through [Improve a project](../guide/agent-workflow.md#improve-a-project). It can end with a reviewed pull request or without a change. |
| Plan review | 方案审核 | Lead with “Is the change worth making?”. `APPROVE` applies to the plan. The commit still needs its own review. |
| No change | 不改 | `NO_CHANGE` is a valid result. For people it is “not worth doing” (不值得做). Give the reason and what would reopen the question. Never show it as a failure. |
| Overnight delegation | 智能托管 | The agent can ask for a decision during authorized work. State the scope and give a small example. |
| Human input required | 需人工 | Say which decision needs the owner and why. |
| Policy preview | 策略试跑 | Describe what would happen. A preview provides no review verdict. |

Keep public examples about the choice, the evidence and the next action. Avoid promises of unattended completion, automatic merging or guaranteed use of a different model family. OwlGate does not search, schedule or write code: say that the owner or their scheduler starts a round.

Keep three kinds of claims apart, on the README and on the site: what is available now, what was done once with a public pull request, and what is not verified yet. Move a claim up only with new public evidence. A tested design, a replay or a simulated round is not a shown result. Keep operational recovery steps in the relevant reference. For UI strings use the [panel vocabulary](panel-design-system.md) and both message catalogs.

## Visual sources

- **App mark.** Edit [the 256-unit owl](../../assets/icon.svg) first. Export [the 256 px PNG](../../assets/icon.png) with transparent outer corners. Keep the round amber body, light face, bright eyes and single chest feather.
- **Sidebar.** Maintain the single 24-unit monochrome path in `orca-plugin.json` under `contributes.panels[].icon`. Keep the eyes separated from the rim and use the host foreground. Inspect at 16, 20 and 24 px on both themes and in the selected button. The catalog PNG and the status bar control have different jobs.
- **Catalog.** Use the same owl on charcoal `#12161E` with amber `#E8A33A`. Keep [the cover](../../assets/cover.png) a static English PNG, 1600 × 1000, at most 1 MiB. At 400 px wide the name, the lead and all three tasks must still read. Describe the visible content in `cover.alt`. Leave out versions and live identifiers.
- **Plugin page screenshots.** Keep up to six 1600 × 1000 English PNGs in `assets/screenshots/`, each at most 1.5 MiB. Each frames a real panel image from `docs/media/` with one short benefit and an “Example data” label. Leave out the panel footer, which shows a version.
- **Orca screenshots.** Use the 480 px panel with synthetic projects. In the usage guide, show the Host list and link to its filtered view. Pair a plan note with a verified fix in the guide. Show the selected duration and scope for delegation. Label replays and possible icon placeholders. Keep account names, paths, private projects and actual quotas out of published examples.
- **README.** Keep it a landing page a newcomer takes in within half a minute: the two problems and what OwlGate does about them, the plugin install command, one real case, who does what, a minimal quick start, the entry for agents, what is proven so far and links. Keep the install command above the animation, and show one animation only. Everything else lives in [the usage guide](../guide/usage.md). Use the icon once at the title. Link the pull request of every real case and say which facts come only from local records. Keep every GIF readable as prose when motion is unavailable. In the alt text, name the improvement and review GIFs as real cases and the delegation GIF as an example. Use the matching language, including the text inside frames.
- **Site home.** It reuses the README's overview, table of roles and list of what is proven, so change them there. The four steps of the real round, the two entries (new people, agents) and the three tasks are written in `tools/build-docs.mjs`.
- **Motion.** Keep each walkthrough near ten seconds, with a stable layout and a single sequence of changes. The improvement round follows PR #357 from the finding to the owner's merge and names who did each step. The review case follows PR #178 from plan to verified fix, with the steps and verdicts as recorded. The overnight example follows a choice about reusing a function and uses synthetic data. Times illustrate a sequence, never a latency claim. Keep demonstrations in `docs/media/`, separate from the plugin runtime.
- **Live panel.** Follow [the panel system](panel-design-system.md). Use Orca components and theme tokens. Keep motion and brand colors in the presentation assets.

## Change a surface

Start from [the showcase playbook](../guide/maintaining-showcase.md). Update the corresponding example in both languages, then check the next action against the current CLI help or panel. Record which parts you inspected in the PR. Screenshots of panel content cannot verify the sidebar button that hosts it.
