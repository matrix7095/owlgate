# <img src="./assets/icon.png" alt="" width="44" height="44"> OwlGate

> [中文文档](./README.zh-CN.md)

**You set the direction. Agents make the improvements.**

Coding agents that improve a project on their own tend to cause two problems: they build features nobody needs, and nobody else checks their code. OwlGate reviews the plan before any code is written: is the change worth making, and does it fit the project scope, meaning what the project does and does not do? After the commit, a different agent reviews the code. Any change of direction is your decision.

OwlGate is a plugin for [Orca](https://orca.dev/), the app that runs your coding agents. To install it:

```sh
orca plugin install matrix7095/owlgate
```

[Set it up](#quick-start) · [I am an agent](#for-agents) · [Plugin page](https://orca.dev/plugins/matrix7095/owlgate)

**A real case: an agent found and fixed a problem on its own.** In this repository, 15 of 21 reviews and plan reviews ended with a message that woke the agent again, although it needed no action. The agent proposed that OwlGate collect this message earlier. The plan was approved in the first round, the fix took about seven lines of product code, and another agent's review passed. The agent stopped at the pull request, and the owner merged it: [PR #357](https://github.com/matrix7095/owlgate/pull/357).

![Real case from PR #357. An agent finds a problem and writes a plan, OwlGate approves it, another agent reviews the code and the owner merges it.](./docs/media/improve.gif)

| Who | Does what |
| --- | --- |
| **You** | Define the project scope and how far agents may go on their own: up to a pull request, for example, or including the merge. |
| **Your agents** | Look for improvements, write the plan, implement and test it. You start them, or your own scheduler does. |
| **OwlGate** | Reviews each plan and answers: approved, revise, not worth doing, or your decision. Has another agent review the commit. Writes no code itself. |

"Not worth doing" is a normal result. The answer gives the reason and says when to reconsider.

## Quick Start

Needs Node.js 24+ and Orca 1.4.292+ with a coding agent, such as Claude Code, Codex or Antigravity.

1. Install the plugin. Orca shows the source, the access OwlGate asks for and a fingerprint. If you trust it, run the approval command Orca prints.

   ```sh
   orca plugin install matrix7095/owlgate
   ```

2. Press `Mod+Alt+G` to open OwlGate. Press **Install CLI** if the panel asks for it, then **Install all** under **Settings → Host & System → Agent Setup**.

3. In your repository, say this to your agent. It inspects the project without changing it, then drafts the project scope with you. It writes nothing until you agree.

   ```text
   Use the owlgate skill to set up OwlGate in this project.
   ```

4. Then say this. It picks one improvement and leaves a pull request for you to merge, or reports that no change is worth making.

   ```text
   Improve this project with OwlGate and stop at a reviewed pull request.
   ```

<details>
<summary>Only the CLI, or a pinned release</summary>

Without the sidebar:

```sh
npm install -g owlgate
owlgate guidance install
```

Already have project or personal instructions? [Keep only the reminders you need](./docs/guide/usage.md#avoid-duplicate-reminders).

A fixed version:

```sh
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v5.4.11.tar.gz
```

On a paired host, use `owlgate upgrade --check --json` to find the [non-interactive upgrade command](./docs/guide/usage.md#upgrade-the-paired-cli).

</details>

## For agents

### Find opportunities with an external agent

Give the agent the [project-improve directory](https://github.com/matrix7095/owlgate/tree/main/skills/project-improve) or paste these two lines with the target repository URL.

```text
Read https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md
Explore <repository URL>. If we started today with the same purpose, what could people do for the first time or stop doing? Consider successful workflows, project health and lessons from elsewhere. Check history as ideas emerge and before posting. Post qualifying evidence directly where permitted. Otherwise skip it. Report coverage and gaps, then stop.
```

The agent chooses how to explore. No OwlGate installation or specific search service is required. [Install the skill and hand off the findings](./docs/guide/agent-workflow.md#improve-a-project)

### Handle a change in the project

Read the [operator skill](./skills/owlgate/SKILL.md), then follow the procedure that fits:

- **A project you have never seen:** [Set up a project](./docs/guide/agent-workflow.md#set-up-a-project). Start with `owlgate doctor --json`. It changes nothing in the project.
- **A request, a defect or your own idea:** [Improve a project](./docs/guide/agent-workflow.md#improve-a-project).
- **Stop** on `NO_CHANGE`, `ASK_OWNER` or `CONFIRM`, and where your permission ends: [what each answer means](./docs/guide/agent-workflow.md#read-the-answer).

Changing OwlGate itself? Start with [AGENTS.md](./AGENTS.md).

## What is proven so far

- **Available now:** plan review and code review. In [PR #178](https://github.com/matrix7095/owlgate/pull/178) a review caught a real bug.
- **Done once:** an improvement that an agent started and completed on its own, [PR #357](https://github.com/matrix7095/owlgate/pull/357).
- **Not verified yet:** whether a scheduled run completes the whole workflow unattended, and whether improvements still pay off months later. OwlGate reminds and records. It cannot force an agent to follow the workflow.

## Learn more

[Usage guide](./docs/guide/usage.md) · [Docs site](https://matrix7095.github.io/owlgate/) · [CLI reference](./docs/guide/usage.md#cli-reference) · [Orca sidebar](./docs/guide/usage.md#orca-plugin-panel) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [MIT License](./LICENSE)

<!-- owlgate:showcase-synced 5.4.9 -->
