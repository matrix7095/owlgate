# OwlGate identity and writing guide

Owners want their agents to work out what to improve next without the project drifting from its purpose. Start public pages there: a one-time request can become a long-term obligation, and individually reasonable changes add up. Then define OwlGate by the outcome: agents keep improving the project on their own, and the owner keeps its direction. The headline is "You set the direction. Agents make the improvements." Plan review, code review and time-limited delegation are how OwlGate gets there. Name them after the definition and keep those names the same across the CLI, plugin, repository and agent instructions.

Land two readers. A person should know within half a minute what they decide and how to start. An agent should find at once what it may do, the one procedure to follow and when to stop. Both procedures live in [How agents work with OwlGate](../guide/agent-workflow.md). Other pages link there and never repeat the steps.

## How we talk

The reader writes code. They know git, pull requests, code review and tests, and have never heard of OwlGate. Write like the documentation of a good open-source project: plain, precise and calm. Pages for agents (the workflow guide, the skill, the protocol) stay exact: commands, fields, exit codes and stop conditions are never simplified.

- **Use the normal engineering words.** Plan, code review, commit, merge and scope need no substitute.
- **Explain only what is specific to OwlGate,** once, at first use: the project scope is what the project does and does not do. Oracle reviews plans, Reviewer reviews commits.
- **Start with the owner’s concern.** Individually reasonable changes can give a project new responsibilities over time. Explain why the owner’s own requests follow the same review.
- **Vary the sentences.** Avoid slogans, matched halves and rows that all have the same shape.
- **Use a short, hypothetical example.** Explain the real engineering decision immediately afterward. Keep historical issues and pull requests out of the landing pages and listing.
- **Publish both READMEs and the site in English and Simplified Chinese.** Preserve source quotes, commands, agent prompts and paths. The CLI, operator material and catalog listing use English. Localize UI labels in the catalogs.

| | English |
| --- | --- |
| Too abstract | OwlGate is the decision gate between your coding agents and you. |
| Too childish | Agents grade their own homework. OwlGate sends someone to look for mistakes. |
| Right | Agents choose the next improvement. OwlGate checks the plan against the project scope, and a different agent reviews the commit. |

Test the first screen: can a developer say what OwlGate does, what they do and what the agent does?

## Start with the decision

| Audience | First question | Show first | Where to go next |
| --- | --- | --- | --- |
| Owner evaluating OwlGate | What do I still have to do? | Rearranging the kitchen keeps the shop what it is. Offering delivery makes it a different business. | [Install the plugin](../../README.md#quick-start) |
| Developer who doubts the review | What could the reviewer catch? | A link for a failed build opens the wrong log after a retry. Show how to reproduce it and check the fix. | [Code review](../guide/usage.md#independent-code-review) |
| Author planning a change | What could fail before I write the code? | A reply from a previous host can arrive after switching. Ask for a test of that case. | [Plan example](../../skills/owlgate/examples/plan.md) |
| Coding agent | What can I do now, and when do I stop? | The task, the one procedure for it, what each answer means and what only the owner decides | [Start here](../guide/agent-workflow.md#start-here) |
| Owner away overnight | Which choices can wait? | An authorized, routine choice between two approaches. Reserve uncertain or high-risk choices for the owner. | [Delegation](../guide/overnight-autopilot.md) |
| Contributor | What must stay true? | The same decision, evidence and action in the CLI and panel | [Engineering rules](../../CONTRIBUTING.md) |

Use the outcome as the headline. Name the actor in the explanation. Reviewer inspects committed changes. Oracle reviews plans, compares eligible options and arbitrates disputes. The coding agent makes edits and runs tests. Orca hosts sessions. The Git host enforces required checks.

## One vocabulary

| English | Use |
| --- | --- |
| Code review | Lead with a specific finding and its fix. Use `BLOCK` and `PASS` for actual verdicts. |
| Project scope | The short text in `AGENTS.md` that the owner agreed to: what the project does and does not do. Use “direction” in headlines. |
| Improvement round | One pass through [Improve a project](../guide/agent-workflow.md#improve-a-project). It can end with a reviewed pull request or without a change. |
| Plan review | Lead with “Is the change worth making?”. `APPROVE` applies to the plan. The commit still needs its own review. |
| No change | `NO_CHANGE` is a valid result. For people it is “not worth doing”. Give the reason and what would reopen the question. Never show it as a failure. |
| Time-limited delegation | The agent can ask for a decision during authorized work. State the scope and give a small example. |
| Human input required | Say which decision needs the owner and why. |
| Policy preview | Describe what would happen. A preview provides no review verdict. |

Keep public examples about the choice, the evidence and the next action. Avoid promises of unattended completion, automatic merging or guaranteed use of a different model family. OwlGate does not search, schedule or write code: say that the owner or their scheduler starts a round.

Separate available features, illustrative examples and longer-term goals. Claims about results need evidence. For UI strings use the [panel vocabulary](panel-design-system.md) and both message catalogs.

## Visual sources

- **App mark.** Edit [the 256-unit owl](../../assets/icon.svg) first. Export [the 256 px PNG](../../assets/icon.png) with transparent outer corners. Keep the round amber body, light face, bright eyes and single chest feather.
- **Sidebar.** Maintain the single 24-unit monochrome path in `orca-plugin.json` under `contributes.panels[].icon`. Keep the eyes separated from the rim and use the host foreground. Inspect at 16, 20 and 24 px on both themes and in the selected button. The catalog PNG and the status bar control have different jobs.
- **Catalog.** Use the same owl on charcoal `#12161E` with amber `#E8A33A`. Keep [the cover](../../assets/cover.png) a static English PNG, 1600 × 1000, at most 1 MiB. At 400 px wide the name, the lead and all three tasks must still read. Describe the visible content in `cover.alt`. Leave out versions and live identifiers.
- **Plugin page screenshots.** Keep up to six 1600 × 1000 English PNGs in `assets/screenshots/`, each at most 1.5 MiB. Each frames a real panel image from `docs/media/` with one short benefit and an “Example data” label. Leave out the panel footer, which shows a version.
- **Orca screenshots.** Use the 480 px panel with synthetic projects. In the usage guide, show the Host list and link to its filtered view. Pair a plan note with a verified fix in the guide. Show the selected duration and scope for delegation. Label replays and possible icon placeholders. Keep account names, paths, private projects and actual quotas out of published examples.
- **README.** Start with the owl and branch artwork, the two problems, the definition and the plugin install command. Show the sample sidebar question below the command. Keep one hypothetical story, the quick start, an agent entry and the limits of the workflow. Keep both languages useful without motion.
- **Site home.** Use the same artwork. The first screen names the two problems, defines OwlGate, says what Orca is and shows the install command. Pair the short noodle shop story with the repository example and the sample sidebar question. Follow it with scope, plan review, independent code review, a research prompt and a short table of when OwlGate fits. See [site maintenance](../site/README.md).
- **Motion.** The two README walkthroughs show what the agent can do, what needs fixing and when the owner decides. The first frame must work by itself. Keep timing illustrative and supply meaningful alt text. The detailed usage guide has separate review and delegation examples.
- **Live panel.** Follow [the panel system](panel-design-system.md). Use Orca components and theme tokens. Keep motion and brand colors in the presentation assets.

## Change a surface

Start from [the showcase playbook](../guide/maintaining-showcase.md). Update both public editions and check the next action against the current CLI help or panel. Record what you inspected in the PR. A panel screenshot cannot verify the sidebar button that hosts it.
