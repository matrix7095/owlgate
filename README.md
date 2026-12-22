# <img src="./assets/icon.png" alt="" width="44" height="44"> OwlGate

> [中文文档](./README.zh-CN.md)

**Have another agent check your commits before you push.**

OwlGate is the decision gate between your coding agents and you. In Orca, the agents you already run (Claude Code, Codex, Antigravity) review each other's work, and only owner-level decisions come to you.

```sh
orca plugin install matrix7095/owlgate
```

[Set it up](#quick-start) · [Plugin page](https://orca.dev/plugins/matrix7095/owlgate)

**A bug it caught in this repository.** In [PR #178](https://github.com/matrix7095/owlgate/pull/178), Antigravity changed how OwlGate reads its command flags. After the change, `--skip false` counted as `--skip`, the switch that skips a review. Codex blocked the commit, the author fixed the parser and Codex passed the fix before the merge.

![Real case from PR #178. Claude approves the plan, Codex blocks a commit that reads --skip false as skip, and the fix passes a second review.](./docs/media/review.gif)

<sub>The pull request names both cases, `plan-91430eca` and `rev-8105e16b`. The author's agent and the blocked first round come from our local review records.</sub>

| | What it does | Start with |
| --- | --- | --- |
| **Code review** | Another agent checks your commits before you push | `owlgate review` |
| **Plan review** | [Checks scope and value](./docs/guide/agent-workflow.md#one-improvement-cycle) before coding | `owlgate oracle plan plan.md` |
| **Overnight delegation** | Routine choices proceed within limits you set | `owlgate presence status` |

Delegation covers only the repository and the hours you grant, then stops; high-risk decisions still wait for you:

![Example. The owner delegates for eight hours in one repository. Oracle chooses the existing function and the coding agent continues writing tests.](./docs/media/delegation.gif)

## Quick Start

Needs Node.js 24+ and Orca 1.4.292+ with a coding agent.

1. Run `orca plugin install matrix7095/owlgate`. Orca shows the source, the access OwlGate asks for and a fingerprint. If you trust it, run the approval command Orca prints.
2. Press `Mod+Alt+G` to open OwlGate. Press **Install CLI** if the panel asks for it, then **Install all** under **Settings → Host & System → Agent Setup**.
3. In your repository, ask your agent: *Use the owlgate skill to set up OwlGate in this project.* Prefer the commands? Run `owlgate init`, commit, then `owlgate review`.

**Without the sidebar**, install only the CLI:

```sh
npm install -g owlgate
owlgate guidance install
```

Pinned release:

```sh
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v5.1.3.tar.gz
```

## Learn more

[Usage guide](./docs/guide/usage.md) · [Docs site](https://matrix7095.github.io/owlgate/) · [CLI reference](./docs/guide/usage.md#cli-reference) · [Orca sidebar](./docs/guide/usage.md#orca-plugin-panel) · [Agent skill](./skills/owlgate/SKILL.md) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [MIT License](./LICENSE)

<!-- owlgate:showcase-synced 4.12.3 -->
