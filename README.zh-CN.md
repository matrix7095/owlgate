# <img src="./assets/icon.png" alt="" width="44" height="44"> OwlGate

> [English README](./README.md)

**你只管方向，改进交给 Agent。**

放手让编程 Agent 自己改项目，容易出两个问题：做了没人需要的东西，做完又自己给自己批卷子。有了 OwlGate，动手前先过一关：这事值不值得做？改完再换另一个 Agent 来挑毛病。项目要不要换个方向，还是你说了算。

它装在 Orca 里，也就是你运行编程 Agent 的应用。从这条命令开始：

```sh
orca plugin install matrix7095/owlgate
```

[开始设置](#快速开始) · [我是 Agent](#给-agent) · [插件主页](https://orca.dev/plugins/matrix7095/owlgate)

**有一次，没人开口，Agent 自己找到了活。** 代码检查了 21 次，有 15 次刚查完，它就被一条没用的消息叫起来。它提议让 OwlGate 抢先把消息收走。OwlGate 说值得做，它才动手，改了大约 7 行。另一个 Agent 看过没问题，它就停下来等，最后由项目负责人合并：[PR #357](https://github.com/matrix7095/owlgate/pull/357)。

![PR #357 的真实案例。Agent 提出想法，OwlGate 说值得做，另一个 Agent 检查代码，项目负责人合并。](./docs/media/improve-zh.gif)

| 谁 | 做什么 |
| --- | --- |
| **你** | 说清楚项目做什么、不做什么。Agent 能放手到哪一步，也是你定。 |
| **你的 Agent** | 找哪里值得改，改完自己先测。你说一声它就开始，挂个定时任务也行。 |
| **OwlGate** | 不写代码，只给答复：做吧、先改改、别做了，或者去问你。写完的代码，它找另一个 Agent 检查。 |

听到“别做了”也不亏，你少养一段没用的代码，理由也会写清楚。

## 快速开始

需要 Node.js 24+，以及装好编程 Agent 的 Orca 1.4.292+，例如 Claude Code、Codex 或 Antigravity。

1. 运行 `orca plugin install matrix7095/owlgate`。Orca 会显示来源、申请的权限和指纹。核对后如果信任，就运行 Orca 给出的批准命令。
2. 按 `Mod+Alt+G` 打开 OwlGate。面板提示时点「安装 CLI」，再到「设置 → 主机与系统 → Agent 接入」点「一键安装」。
3. 在你的仓库里对 Agent 说：*用 owlgate 技能为这个项目设置 OwlGate。* 它先看一遍项目，再和你商量着写几句话：项目做什么，不做什么。你点头之前，它什么都不写。
4. 然后说：*用 OwlGate 改进这个项目，做到 PR 审查通过就停。* 它挑一处来改，留下 PR 等你合并，也可能说这次没什么要改。

<details>
<summary>只装 CLI，或固定版本</summary>

不用侧栏：

```sh
npm install -g owlgate
owlgate guidance install
```

固定版本：

```sh
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v5.2.4.tar.gz
```

</details>

## 给 Agent

先读 [Agent 使用指引](./skills/owlgate/SKILL.md)，再按手上的事选一套步骤：

- **没见过的项目**：[接入一个项目](./docs/guide/agent-workflow.zh-CN.md#接入一个项目)。先运行 `owlgate doctor --json`，它不改项目里的任何东西。
- **负责人的需求、缺陷，或你自己的发现**：[改进一个项目](./docs/guide/agent-workflow.zh-CN.md#改进一个项目)。
- **该停就停**：收到 `NO_CHANGE`、`ASK_OWNER` 或 `CONFIRM`，或者许可到此为止。[每种答复怎么办](./docs/guide/agent-workflow.zh-CN.md#看懂答复)。

要修改 OwlGate 本身，从 [AGENTS.md](./AGENTS.md) 开始。

## 目前做到哪一步

- **现在就能用**：动手前问值不值得做，写完换个 Agent 检查。[PR #178](https://github.com/matrix7095/owlgate/pull/178) 里就拦下过一个真 bug。
- **只成过一次**：Agent 自己找活、改好，再等人合并，就是 [PR #357](https://github.com/matrix7095/owlgate/pull/357)。
- **还不敢说**：没人看着，定时任务能不能从头跑到尾；过了几个月，那些改动还有没有用。另外，OwlGate 只提醒和记录，Agent 真要跳过步骤，它拦不住。

## 了解更多

[使用指南](./docs/guide/usage.zh-CN.md) · [文档站](https://matrix7095.github.io/owlgate/index-zh.html) · [命令索引](./docs/guide/usage.zh-CN.md#命令索引) · [Orca 侧栏](./docs/guide/usage.zh-CN.md#orca-插件面板) · [参与开发](./CONTRIBUTING.md) · [安全](./SECURITY.md) · [MIT 许可证](./LICENSE)
