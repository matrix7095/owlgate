<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/media/branch-dark.svg">
    <img src="./docs/media/branch.svg" width="600" alt="">
  </picture>
</p>

<h1 align="center">OwlGate</h1>

English · [简体中文](./README.zh-CN.md) · [Get started](https://matrix7095.github.io/owlgate/start.html) · [For agents](#for-agents) · [Orca plugin](https://orca.dev/plugins/matrix7095/owlgate)

**You set the direction. Agents make the improvements.**

A one-time request can lead to years of maintenance. Even useful changes can gradually steer a project away from its original purpose.

OwlGate lets coding agents keep improving your project on their own without changing what the project is. It is an open source [Orca](https://orca.dev/) plugin. It checks each plan against the project’s scope, whether the idea came from you or an agent, and a second agent independently reviews the committed code.

Agents choose what to improve within the limits you set. **You decide what the project takes on.**

```sh
orca plugin install matrix7095/owlgate
```

[Set up your project](#quick-start) · [How it works](#how-owlgate-works) · [Explore without installing](#find-opportunities-with-an-external-agent)

## Two bowls or a delivery service?

Imagine you run a noodle shop. Your goal is to serve lunch within ten minutes. A staff member notices the line to order blocks pickup. After visiting other shops, they suggest opening a second window. The manager spots some unused counter space and suggests moving pickup there first. A colleague checks wait times and order mix-ups during the lunch rush.

If you ask someone to take two bowls next door, should the shop start accepting delivery orders?

**The agent is the staff member who finds and makes the improvement. OwlGate plays the manager’s role, reviewing the plan and arranging an independent check.** Moving pickup serves your existing goal. You decide whether to offer delivery.

## How OwlGate works

The project records its scope and review process in the repository. Agents can follow the same agreement across models and tools.

| When | Who does what |
| --- | --- |
| At setup | You and your agent record the [project scope](https://matrix7095.github.io/owlgate/scope.html) under `Project Scope` in `AGENTS.md`. OwlGate reads the copy on the default branch. A proposal can’t expand its own authority by editing that file. |
| Before coding | The agent runs `owlgate oracle plan <plan-file.md>`. Oracle, the [plan reviewer](https://matrix7095.github.io/owlgate/plan.html), looks for a simpler way. It can recommend leaving things alone if upkeep outweighs the benefit. A change of direction comes back to you. |
| After a commit | The agent runs `owlgate review`. OwlGate asks another agent for an [independent review](https://matrix7095.github.io/owlgate/review.html). If it finds a defect, the author gets the evidence, fixes the code and asks for another review. |

You can start a round yourself or step in at any time. For reversible engineering choices, you can [delegate a decision for a limited time](https://matrix7095.github.io/owlgate/overnight.html).

## How agents find the next improvement

Our Orca bot assigns eligible tasks. Agents research and implement changes. [See schedules and prompts](https://matrix7095.github.io/owlgate/improve.html#scheduled-handoff)

<p align="center">
  <picture>
    <source media="(max-width: 60em)" srcset="./docs/media/discovery-mobile.svg">
    <img src="./docs/media/discovery.svg" alt="An external agent uses project-improve daily to study user workflows, SDK updates and open source projects. Authorized writers share evidence in GitHub Issues. An Orca bot checks every ten minutes and assigns eligible tasks. Agents implement changes. OwlGate reviews plans and code. The next round checks the result.">
  </picture>
</p>

## Quick Start

Use Node.js 24+, Orca 1.4.292+ and a coding agent such as Claude Code, Codex or Antigravity configured in Orca.

1. Install the [Orca plugin](https://orca.dev/plugins/matrix7095/owlgate). Check the source, permissions and fingerprint. Run the approval command Orca shows only if you trust the plugin.

   ```sh
   orca plugin install matrix7095/owlgate
   ```

2. Open OwlGate with `Mod+Alt+G`. Choose **Install CLI** if prompted. Under **Settings → Host & System → Agent Setup**, choose **Install all**.

3. Start a new agent session in your repository. The agent checks the project first. If the scope is missing, it drafts one with you. It waits for your agreement before writing to the project.

   ```text
   Use the owlgate skill to set up OwlGate in this project.
   ```

4. Give the agent room to choose the work. This example lets it open a pull request and leaves the merge to you.

   ```text
   Improve this project with OwlGate. Follow a task your users do often. Check recent upstream changes and how others solve the same problem. Follow the project's review process. Stop at a reviewed pull request, or tell me why you would leave things as they are.
   ```

Have a request of your own? [See an example](https://matrix7095.github.io/owlgate/start.html#set-a-goal).

[Next time, check whether the change helped](https://matrix7095.github.io/owlgate/improve.html#a-promise-to-look-again). If the agent stops early, it should tell you why or which decision it needs.

**Inspect the policy.** With the CLI installed, `owlgate policy test --explain` previews the rule and possible reviewers for your changes. It starts no review and publishes no status.

<details>
<summary>Use the CLI without the sidebar, or pin a release</summary>

Reviews still run in Orca.

```sh
npm install -g owlgate
owlgate guidance install
```

For a specific release, replace the npm install line with the following command.

```sh
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v6.0.12.tar.gz
```

[Avoid duplicate reminders](./docs/guide/usage.md#avoid-duplicate-reminders) · [Upgrade a paired host](./docs/guide/usage.md#upgrade-the-paired-cli)

</details>

<details>
<summary>Which decisions stay with me?</summary>

![Routine changes proceed within existing permissions. Defects go back to the author. New responsibilities come back to you.](./docs/media/improve.gif)

</details>

## For agents

[Agent index](https://matrix7095.github.io/owlgate/llms.txt) · [Workflow and stop conditions](./docs/guide/agent-workflow.md) · [JSON protocol](./docs/protocol.md)

### Find opportunities with an external agent

No Orca or OwlGate installation is needed for research. Give a coding agent the [project-improve skill](./skills/project-improve/SKILL.md) and a repository it may read. Replace `<repository URL>`. This request keeps the findings in your conversation.

```text
Read https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md
Study <repository URL> read-only. If we built it today for the same users, what could they do for the first time, or stop doing? Check a real workflow, past decisions and recent work elsewhere. Give me the revision, evidence and open questions here. Do not edit, post, schedule or delegate.
```

### Handle a change in the project

Start with the [operator skill](./skills/owlgate/SKILL.md). For a new repository, run `owlgate doctor --json` and follow [Set up a project](./docs/guide/agent-workflow.md#set-up-a-project). For an owner's request, a defect or your own idea, follow [Improve a project](./docs/guide/agent-workflow.md#improve-a-project).

[Read the answer](./docs/guide/agent-workflow.md#read-the-answer). Stop on `NO_CHANGE` and report when to reconsider. Pause the affected action on `ASK_OWNER`, `CONFIRM` or `SCOPE_OWNER_REQUIRED`, and wherever your permission ends. To change OwlGate itself, see [AGENTS.md](./AGENTS.md).

## What you can use today

- **Available today.** Your agent can pick an improvement and take it to a reviewed pull request. It uses [plan review](https://matrix7095.github.io/owlgate/plan.html), [independent code review](https://matrix7095.github.io/owlgate/review.html) and time-limited delegation on the way. The local push hook only sends a reminder.
- **Our goal.** Make this easy to adopt in any project. Each time your agent returns, it checks whether the last change helped and looks for the next opportunity. The project’s purpose carries across tools.
- **What to check.** Which step has disappeared for users? Which questions no longer reach you? What will you have to maintain? [Check the result](https://matrix7095.github.io/owlgate/report.html).

## Learn more

[Documentation](https://matrix7095.github.io/owlgate/) · [Usage guide](./docs/guide/usage.md) · [CLI reference](https://matrix7095.github.io/owlgate/cli.html) · [Orca sidebar](./docs/guide/usage.md#orca-plugin-panel) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [MIT License](./LICENSE)

**[简体中文](./README.zh-CN.md)** · 你定方向，编程 Agent 自主改进项目。OwlGate 是 Orca 的开源插件。它对照项目定位审核方案，再请另一个 Agent 做独立代码审查。

<!-- owlgate:showcase-synced 6.0.10 -->
