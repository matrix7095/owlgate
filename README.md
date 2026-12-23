# <img src="./assets/icon.png" alt="" width="44" height="44"> OwlGate

> [中文文档](./README.zh-CN.md)

**You set the direction. Your agents keep improving the project.**

OwlGate is the decision gate between your coding agents and you. Before code is written, it judges whether a change fits your project and is worth making. After the commit, it has another agent review the work. What would change the direction comes to you.

```sh
orca plugin install matrix7095/owlgate
```

[Set it up](#quick-start) · [I am an agent](#for-agents) · [Plugin page](https://orca.dev/plugins/matrix7095/owlgate)

**A round nobody asked for.** An agent noticed that most reviews woke it up again with nothing to do. Its plan was approved, another agent passed the commit, and it stopped at the pull request. The owner merged [PR #357](https://github.com/matrix7095/owlgate/pull/357).

![Real case from PR #357. An agent finds a wasted turn after most reviews, Oracle approves its plan, a reviewer passes the commit and the owner merges the pull request.](./docs/media/improve.gif)

| Who | Does what |
| --- | --- |
| **You** | Agree on a short project scope. Decide what changes it and how far agents may go. |
| **Your agents** | Find an improvement, make it and test it. You start them, or your own scheduler does. |
| **OwlGate** | Answers each plan: go, fix it, not worth doing, or ask the owner. Has another agent review the commit. |

"Not worth doing" is a good result too. It comes with the reason and what would reopen the question.

## Quick Start

Needs Node.js 24+ and Orca 1.4.292+ with a coding agent, such as Claude Code, Codex or Antigravity.

1. Run `orca plugin install matrix7095/owlgate`. Orca shows the source, the access OwlGate asks for and a fingerprint. If you trust it, run the approval command Orca prints.
2. Press `Mod+Alt+G` to open OwlGate. Press **Install CLI** if the panel asks for it, then **Install all** under **Settings → Host & System → Agent Setup**.
3. In your repository, tell your agent: *Use the owlgate skill to set up OwlGate in this project.* It looks first, drafts the scope with you and writes nothing until you agree.
4. Then: *Improve this project with OwlGate and stop at a reviewed pull request.*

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

- **Works today:** judging plans and reviewing commits. In [PR #178](https://github.com/matrix7095/owlgate/pull/178) a review blocked a real bug.
- **Shown once:** a round that an agent started itself, [PR #357](https://github.com/matrix7095/owlgate/pull/357).
- **Not shown yet:** a scheduled round with nobody there, and a benefit that lasts for months. OwlGate reminds and records. It cannot make an agent follow the workflow.

## Learn more

[Usage guide](./docs/guide/usage.md) · [Docs site](https://matrix7095.github.io/owlgate/) · [CLI reference](./docs/guide/usage.md#cli-reference) · [Orca sidebar](./docs/guide/usage.md#orca-plugin-panel) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [MIT License](./LICENSE)

<!-- owlgate:showcase-synced 5.2.4 -->
