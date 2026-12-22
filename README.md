# <img src="./assets/icon.png" alt="" width="44" height="44"> OwlGate

> [中文文档](./README.zh-CN.md)

**Review plans before coding. Check commits before push. Keep routine decisions moving overnight.**

OwlGate is the decision gate between your coding agents and you. In Orca, the agents you already run (Claude Code, Codex, Antigravity) check each other's plans and commits, and only owner-level decisions come to you.

A reviewer catches a missing host ID in a cache key, the author fixes it, and a second review verifies the fix:

![Example review. Oracle approves the plan, Reviewer blocks the first commit, and the fix passes a second review.](./docs/media/review.gif)

| | What it does | Start with |
| --- | --- | --- |
| **Plan review** | Finds gaps before any code is written | `owlgate oracle plan plan.md` |
| **Code review** | Another agent checks each commit before push | `owlgate review` |
| **Overnight delegation** | Routine choices proceed within limits you set | `owlgate presence status` |

Delegation covers only the repository and the hours you grant, then stops; high-risk decisions still wait for you:

![Example. The owner delegates for eight hours in one repository. Oracle chooses the existing function and the coding agent continues writing tests.](./docs/media/delegation.gif)

## Quick Start

Needs Node.js 24+ and Orca 1.4.292+ with a coding agent.

```sh
npm install -g owlgate
owlgate guidance install
```

Then, in your repository, ask your agent: *Use the owlgate skill to set up OwlGate in this project.* Prefer the commands? Run `owlgate init`, commit, then `owlgate review`.

Pinned release:

```sh
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v4.13.1.tar.gz
```

## Learn more

[Usage guide](./docs/guide/usage.md) · [Docs site](https://matrix7095.github.io/owlgate/) · [CLI reference](./docs/guide/usage.md#cli-reference) · [Orca sidebar](./docs/guide/usage.md#orca-plugin-panel) · [Agent skill](./skills/owlgate/SKILL.md) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [MIT License](./LICENSE)

<!-- owlgate:showcase-synced 4.12.3 -->
