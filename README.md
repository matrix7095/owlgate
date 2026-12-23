# <img src="./assets/icon.png" alt="" width="44" height="44"> OwlGate

> [中文文档](./README.zh-CN.md)

**You set the direction. Agents do the improving.**

Let coding agents loose on a project and two things tend to go wrong. They build things nobody needs, and then they grade their own homework. With OwlGate, the first question is whether a change is worth making. Once the code is written, a different agent looks for mistakes. Where the project is heading is still your call.

It lives in Orca, the app where your coding agents run. Start with this command:

```sh
orca plugin install matrix7095/owlgate
```

[Set it up](#quick-start) · [I am an agent](#for-agents) · [Plugin page](https://orca.dev/plugins/matrix7095/owlgate)

**Once, an agent found a job nobody had given it.** After 15 of 21 checks a useless message woke it up again. It suggested that OwlGate pick the message up first. OwlGate said that was worth doing, and it changed about seven lines. Another agent checked them. Then it waited until the owner merged [PR #357](https://github.com/matrix7095/owlgate/pull/357).

![Real case from PR #357. An agent has an idea, OwlGate says it is worth doing, another agent checks the code and the owner merges it.](./docs/media/improve.gif)

| Who | Does what |
| --- | --- |
| **You** | Say what the project does and what it stays out of. How much agents may do alone is up to you too. |
| **Your agents** | Look for something worth improving, change it, test it. They start when you ask, or when your scheduler does. |
| **OwlGate** | Writes no code. It answers "go", "fix this first" or "don't bother", or it leaves the question to you. Finished code goes to another agent for a check. |

"Don't bother" is worth hearing. That is code you never have to look after, and you get the reason.

## Quick Start

Needs Node.js 24+ and Orca 1.4.292+ with a coding agent, such as Claude Code, Codex or Antigravity.

1. Run `orca plugin install matrix7095/owlgate`. Orca shows the source, the access OwlGate asks for and a fingerprint. If you trust it, run the approval command Orca prints.
2. Press `Mod+Alt+G` to open OwlGate. Press **Install CLI** if the panel asks for it, then **Install all** under **Settings → Host & System → Agent Setup**.
3. In your repository, tell your agent: *Use the owlgate skill to set up OwlGate in this project.* It looks around, then works out a few lines with you on what the project does and does not do. It writes nothing until you agree.
4. Then: *Improve this project with OwlGate and stop at a reviewed pull request.* It picks one thing and leaves a pull request for you to merge, or tells you that nothing needs changing.

<details>
<summary>Only the CLI, or a pinned release</summary>

Without the sidebar:

```sh
npm install -g owlgate
owlgate guidance install
```

A fixed version:

```sh
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v5.2.4.tar.gz
```

</details>

## For agents

Read the [operator skill](./skills/owlgate/SKILL.md), then follow the procedure that fits:

- **A project you have never seen:** [Set up a project](./docs/guide/agent-workflow.md#set-up-a-project). Start with `owlgate doctor --json`. It changes nothing in the project.
- **A request, a defect or your own idea:** [Improve a project](./docs/guide/agent-workflow.md#improve-a-project).
- **Stop** on `NO_CHANGE`, `ASK_OWNER` or `CONFIRM`, and where your permission ends: [what each answer means](./docs/guide/agent-workflow.md#read-the-answer).

Changing OwlGate itself? Start with [AGENTS.md](./AGENTS.md).

## What is proven so far

- **You can use it now:** ask if a change is worth making, and have another agent check the code. That check stopped a real bug in [PR #178](https://github.com/matrix7095/owlgate/pull/178).
- **It worked once:** an agent found its own job, did it and waited for the owner, in [PR #357](https://github.com/matrix7095/owlgate/pull/357).
- **Nobody knows yet:** if a scheduled run gets all the way through with no one watching, and if the changes still help months later. OwlGate only reminds and keeps records. It can't stop an agent that skips a step.

## Learn more

[Usage guide](./docs/guide/usage.md) · [Docs site](https://matrix7095.github.io/owlgate/) · [CLI reference](./docs/guide/usage.md#cli-reference) · [Orca sidebar](./docs/guide/usage.md#orca-plugin-panel) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [MIT License](./LICENSE)

<!-- owlgate:showcase-synced 5.2.4 -->
