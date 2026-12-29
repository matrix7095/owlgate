# <img src="./assets/icon.png" alt="" width="44" height="44"> OwlGate

> [English README](./README.md)

**你定方向，改进交给 Agent。**

让编程 Agent 自主改进项目，常见的问题有两个：做了没人需要的功能，写完的代码又只有它自己检查过。OwlGate 在写代码之前审核方案，看改动是否值得做、是否符合项目定位，也就是你确认过的“做什么、不做什么”。代码提交后，由另一个 Agent 审查。要不要改变项目方向，始终由你决定。

OwlGate 是 [Orca](https://orca.dev/) 的插件，Orca 是运行编程 Agent 的应用。安装命令：

```sh
orca plugin install matrix7095/owlgate
```

[开始设置](#快速开始) · [我是 Agent](#给-agent) · [插件主页](https://orca.dev/plugins/matrix7095/owlgate)

**真实案例：Agent 自己发现并修复了一个问题。** 在本仓库的 21 次审查和方案审核中，有 15 次结束后，Agent 又被一条不需要处理的消息唤醒。它提出方案，让 OwlGate 更早收取这条消息。方案第一轮就获得批准，产品代码改了约 7 行，另一个 Agent 审查通过。它停在 PR，最后由项目负责人合并：[PR #357](https://github.com/matrix7095/owlgate/pull/357)。

![PR #357 的真实案例。Agent 发现问题并提出方案，OwlGate 批准方案，另一个 Agent 审查代码，项目负责人合并。](./docs/media/improve-zh.gif)

| 谁 | 做什么 |
| --- | --- |
| **你** | 确定项目定位，以及 Agent 能自主到哪一步，例如只做到 PR，还是可以合并。 |
| **你的 Agent** | 寻找改进点，写方案，实现并测试。由你发起，也可以接入你自己的定时任务。 |
| **OwlGate** | 审核方案，答复是批准、先修改、不值得做，或者需要你决定。提交后安排另一个 Agent 审查。它自己不写代码。 |

“不值得做”是正常结果，答复会写明理由，以及什么情况下可以重新考虑。

## 快速开始

需要 Node.js 24+，以及装好编程 Agent 的 Orca 1.4.292+，例如 Claude Code、Codex 或 Antigravity。

1. 安装插件。Orca 会显示来源、申请的权限和指纹。核对后如果信任，就运行 Orca 给出的批准命令。

   ```sh
   orca plugin install matrix7095/owlgate
   ```

2. 按 `Mod+Alt+G` 打开 OwlGate。面板提示时点「安装 CLI」，再到「设置 → 主机与系统 → Agent 接入」点「一键安装」。

3. 在你的仓库里，对 Agent 说下面这句。它先只读检查项目，再和你一起起草项目定位。你同意之前，它不写入任何文件。

   ```text
   用 owlgate 技能为这个项目设置 OwlGate。
   ```

4. 再说这一句。它选一个改进点，完成后留下 PR 等你合并。如果没有值得做的改动，它会直接说明。

   ```text
   用 OwlGate 改进这个项目，做到 PR 审查通过就停。
   ```

<details>
<summary>只装 CLI，或固定版本</summary>

不用侧栏：

```sh
npm install -g owlgate
owlgate guidance install
```

已有项目或个人规则？[让 OwlGate 只提醒缺少的部分](./docs/guide/usage.zh-CN.md#避免重复提醒)。

固定版本：

```sh
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v5.4.13.tar.gz
```

在配对主机上，运行 `owlgate upgrade --check --json` 获取[非交互升级命令](./docs/guide/usage.zh-CN.md#升级配对主机的-cli)。

</details>

## 给 Agent

### 让外部 Agent 寻找改进机会

把 [project-improve 目录](https://github.com/matrix7095/owlgate/tree/main/skills/project-improve)或下面两行交给外部 Agent。把占位符换成目标仓库地址。

```text
阅读 https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md
探索 <仓库地址>。如果今天从头设计，用户和目标不变，哪些事用户以前做不到、现在能做了？哪些步骤可以省掉？从日常使用、项目健康和外部实践中寻找机会。形成想法和发布前各查一次历史。符合条件且有权限就直接提 Issue 或补充新证据，否则跳过。说明查了什么、遗漏了什么，到此结束。
```

技能提供探索方向，具体怎么查由 Agent 决定。无需安装 OwlGate，也不依赖特定搜索服务。[安装发现技能与接手工单](./docs/guide/agent-workflow.zh-CN.md#改进一个项目)

### 在项目中处理改动

先读 [Agent 使用指引](./skills/owlgate/SKILL.md)，再按手上的事选一套步骤：

- **没见过的项目**：[接入一个项目](./docs/guide/agent-workflow.zh-CN.md#接入一个项目)。先运行 `owlgate doctor --json`，它不改项目里的任何东西。
- **负责人的需求、缺陷，或你自己的发现**：[改进一个项目](./docs/guide/agent-workflow.zh-CN.md#改进一个项目)。
- **该停就停**：收到 `NO_CHANGE`、`ASK_OWNER` 或 `CONFIRM`，或者许可到此为止。[每种答复怎么办](./docs/guide/agent-workflow.zh-CN.md#看懂答复)。

要修改 OwlGate 本身，从 [AGENTS.md](./AGENTS.md) 开始。

## 目前做到哪一步

- **已经可用**：方案审核和代码审查。在 [PR #178](https://github.com/matrix7095/owlgate/pull/178) 中，审查拦下了一个真实的 bug。
- **成功过一次**：Agent 自己发起并完成一次改进，见 [PR #357](https://github.com/matrix7095/owlgate/pull/357)。
- **尚未验证**：无人值守的定时任务能否走完整个流程，以及改进在几个月后是否仍然有效。OwlGate 只提醒和记录，不能强制 Agent 遵守流程。

## 了解更多

[使用指南](./docs/guide/usage.zh-CN.md) · [文档站](https://matrix7095.github.io/owlgate/index-zh.html) · [命令索引](./docs/guide/usage.zh-CN.md#命令索引) · [Orca 侧栏](./docs/guide/usage.zh-CN.md#orca-插件面板) · [参与开发](./CONTRIBUTING.md) · [安全](./SECURITY.md) · [MIT 许可证](./LICENSE)
