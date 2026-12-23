# <img src="./assets/icon.png" alt="" width="44" height="44"> OwlGate

> [English README](./README.md)

**你定方向，Agent 持续改进项目。**

OwlGate 是编程 Agent 和你之间的决策关口。动手前，它先判断一项改动合不合项目定位、值不值得做。提交后，它请另一个 Agent 审查。会改变方向的事，交给你定。

```sh
orca plugin install matrix7095/owlgate
```

[开始设置](#快速开始) · [我是 Agent](#给-agent) · [插件主页](https://orca.dev/plugins/matrix7095/owlgate)

**一次没人布置的改进。** 有个 Agent 发现，多数审查结束后自己都会被白白叫醒一次。它写了方案，获批后才动手；另一个 Agent 审查通过，它就停在 PR 上。最后由负责人合并：[PR #357](https://github.com/matrix7095/owlgate/pull/357)。

![PR #357 的真实案例。Agent 发现多数审查后会被白白叫醒一次，Oracle 批准方案，审查员放行提交，负责人合并 PR。](./docs/media/improve-zh.gif)

| 谁 | 做什么 |
| --- | --- |
| **你** | 认可一段简短的项目定位。定位要不要改、Agent 能做到哪一步，由你决定。 |
| **你的 Agent** | 找到值得改的地方，动手改，自己测。由你开口，或由你的定时任务启动。 |
| **OwlGate** | 对每份方案给出答复：可以做、先改改、不值得做，或者请你定。提交后请另一个 Agent 审查。 |

“不值得做”也是好结果。你会看到理由，以及什么情况下值得再提。

## 快速开始

需要 Node.js 24+，以及装好编程 Agent 的 Orca 1.4.292+，例如 Claude Code、Codex 或 Antigravity。

1. 运行 `orca plugin install matrix7095/owlgate`。Orca 会显示来源、申请的权限和指纹。核对后如果信任，就运行 Orca 给出的批准命令。
2. 按 `Mod+Alt+G` 打开 OwlGate。面板提示时点「安装 CLI」，再到「设置 → 主机与系统 → Agent 接入」点「一键安装」。
3. 在你的仓库里对 Agent 说：*用 owlgate 技能为这个项目设置 OwlGate。* 它先看现状，再和你一起起草定位。你同意之前，它什么都不写。
4. 然后说：*用 OwlGate 改进这个项目，做到 PR 审查通过就停。*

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

- **现在就能用**：审方案、审提交。在 [PR #178](https://github.com/matrix7095/owlgate/pull/178) 里，审查拦下过一个真实的 bug。
- **做成过一次**：Agent 自己发起的改进，就是 [PR #357](https://github.com/matrix7095/owlgate/pull/357)。
- **还没证明**：没人在场的定时任务能走完全程，以及几个月后收益还在。OwlGate 只提醒和记录，没法强迫 Agent 照流程走。

## 了解更多

[使用指南](./docs/guide/usage.zh-CN.md) · [文档站](https://matrix7095.github.io/owlgate/index-zh.html) · [命令索引](./docs/guide/usage.zh-CN.md#命令索引) · [Orca 侧栏](./docs/guide/usage.zh-CN.md#orca-插件面板) · [参与开发](./CONTRIBUTING.md) · [安全](./SECURITY.md) · [MIT 许可证](./LICENSE)
