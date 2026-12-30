<!-- 在 Orca 中安装 OwlGate，和 Agent 确认项目定位与权限。可以让它自己选要改什么，也可以交代一件你在意的事。 -->

# 在 Orca 里接入 OwlGate

[English](./start.md) · [首页](./index-zh.md)

选一个熟悉的项目，告诉 Agent 用户最在意什么，你允许它做到哪一步。下面的例子允许它提交拉取请求（PR），合并由你决定。

**还没有 Orca？** [先做只读调研](./index-zh.md#explore)，无需安装。

## 在实际使用的主机上安装

需要 Node.js 24+、Orca 1.4.292+ 和一个已配置好的编程 Agent，例如 Claude Code、Codex 或 Antigravity。OpenCode 和 Pi 也支持。在终端运行[插件](https://orca.dev/plugins/matrix7095/owlgate)安装命令。

```sh
orca plugin install matrix7095/owlgate
```

核对来源、权限和指纹。确认信任后再批准。按 `Mod+Alt+G`，按提示选择「安装 CLI」，再打开「设置 → 主机与系统 → Agent 接入 → 一键安装」。

<a id="give-your-agent-a-starting-point"></a>

## 把日常改进交给 Agent

**先确认项目定位。** 在项目仓库里打开一个新的 Agent 会话，把下面这句话发到对话里。

```text
Use the owlgate skill to set up OwlGate in this project.
```

Agent 应该先读项目，复用已有定位或起草一份。得到你同意后，才会写入项目。[接入时会改什么](./setup-zh.md)。

**让 Agent 自己选要做的事。** 确认项目定位和权限后，可以这样交代。

```text
Improve this project with OwlGate. Follow a task your users do often. Check recent upstream changes and how others solve the same problem. Follow the project's review process. Stop at a reviewed pull request, or tell me why you would leave things as they are.
```

有改动就核对最新提交的审查结果。中途停下时，[看这次答复是什么意思](./agents-zh.md#read-the-answer)。

<a id="set-a-goal"></a>

## 已经有想改进的方向？

你也可以直接说希望哪件事变得更容易。你的要求和 Agent 自己发现的机会都要经过同样的审核。

> 构建失败时，我想从报告里直接找到出错的步骤，不用自己翻日志。先看看现有工具能提供什么。可以改报告，别触发重试。按项目约定审查，PR 留给我合。

你或已有的定时任务启动下一轮时，[先复查上次改动的效果](./improve-zh.md#a-promise-to-look-again)。

## 查看当前的审查规则

装好命令行工具（CLI）后，在仓库里运行以下命令。预览可能查询 Orca，不会发起审查或发布状态。

```sh
owlgate policy test --explain
```

检查匹配的规则和候选审查员。实际提交仍需按项目规定单独审查。

<a id="orca-plugin-panel"></a>

## Orca 侧栏

在「worktree」查看具体问题，在「项目」比较各分支，在「主机」查看哪些事项还需要你决定。[谁来审查改动](./models-zh.md) · [查看报告](./report-zh.md)。

**示例数据。** fmtconv 只做格式转换。换成 Rust 没问过你。一个从 JSON 里挑字段的小参数会让它变成另一个工具，这件事要你决定。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../media/decision-zh-dark.png">
  <img src="../../media/decision-zh-light.png" width="480" alt="侧栏示例。fmtconv 要不要也从 JSON 里挑字段？">
</picture>

**只想用 CLI？** 审查仍使用 Orca。在目标主机上安装 CLI 和 Agent 指引。

```sh
npm install -g owlgate
owlgate guidance install
```
