<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/media/branch-dark.svg">
    <img src="./docs/media/branch.svg" width="600" alt="">
  </picture>
</p>

<h1 align="center">OwlGate</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/owlgate"><img src="https://img.shields.io/npm/v/owlgate" alt="npm 版本"></a>
  <a href="https://github.com/matrix7095/owlgate/actions/workflows/ci.yml"><img src="https://github.com/matrix7095/owlgate/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI 状态"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/npm/l/owlgate" alt="MIT 许可证"></a>
</p>

[English](./README.md) · 简体中文 · [使用指南](https://matrix7095.github.io/owlgate/start-zh.html) · [给 Agent 的指引](#给-agent-的指引) · [Orca 插件](https://orca.dev/plugins/matrix7095/owlgate)

**你定方向，Agent 自主改进项目。**

让编程 Agent 自己改项目，常出两个问题：功能越加越多，项目慢慢不再是你要做的那个项目；代码写完，只有它自己看过。

OwlGate 让编程 Agent 持续自主改进项目，又不把项目改歪。它是 [Orca](https://orca.dev/)（一个开源的 Agent 开发环境）的开源插件：无论需求由你还是 Agent 提出，都依据项目定位审核方案；代码提交后，由另一个 Agent 独立审查。

围绕项目目标的改动，不论大小，都不用找你。只有改动会让项目多管一摊事，OwlGate 才停下来问你。

```sh
orca plugin install matrix7095/owlgate
```

[接入你的项目](#快速开始) · [了解工作原理](#owlgate-如何把关) · [免安装做调研](#让外部-agent-寻找改进机会)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/media/decision-zh-dark.png">
    <img src="./docs/media/decision-zh-light.png" width="480" alt="Orca 里的 OwlGate 侧栏示例。fmtconv 要不要也从 JSON 里挑字段？给出两个选项和推荐，答案交回给 Agent。">
  </picture>
</p>

以上为示例数据。fmtconv 只做格式转换。上周从 Python 换成 Rust，没问过你。这周一个四十来行、从 JSON 里挑字段的参数却要问，因为加了它，工具就成了另一个东西。

## 换后厨，还是开外卖？

假如你开了一家面馆，目标是顾客进店十分钟内吃上面。为了出餐更快，店员把后厨整个重新布置了一遍。动静很大，但面馆还是那家面馆，不用问你。

后来有人提议顺便接外卖。只是多接几个电话的事，可面馆从此多了一门生意，每个午高峰都得留人送餐。这件事得你来定。

对应到上面那个仓库：换成 Rust 是布置后厨，`--pick` 参数是接外卖。

## OwlGate 如何把关

项目定位和审查流程保存在仓库中。更换模型或开发工具后，Agent 仍可沿用这些约定。

| 什么时候 | 谁来做 |
| --- | --- |
| 接入项目 | 你确认[项目定位](https://matrix7095.github.io/owlgate/scope-zh.html)后，Agent 将其写入 `AGENTS.md` 的 `Project Scope`。审核以默认分支上的版本为准，当前方案无法通过修改定位自行扩大权限。 |
| 实施前 | Agent 运行 `owlgate oracle plan <plan-file.md>`。Oracle 负责[审核方案](https://matrix7095.github.io/owlgate/plan-zh.html)，评估更简单的实现。若收益不足以抵消维护成本，可以保留现状。涉及方向调整时，由你决定。 |
| 提交后 | Agent 运行 `owlgate review`。OwlGate 请另一个 Agent [独立审查提交](https://matrix7095.github.io/owlgate/review-zh.html)。发现缺陷时，审查方提供证据，作者修复后再提交复查。 |

你可以手动发起改进，也可以随时介入。对于授权范围内的可逆技术选择，你可以[限时委托](https://matrix7095.github.io/owlgate/overnight-zh.html) OwlGate 决策。

## 如何发现下一项改进

这是我们在 OwlGate 自己身上的用法。project-improve 技能、方案审核和代码审查随 OwlGate 提供，定时任务和 Orca Bot 由 Orca 提供，间隔是我们自己的设置。 [查看定时配置与指令](https://matrix7095.github.io/owlgate/improve-zh.html#scheduled-handoff)

我们想要的是：项目能随着 Agent 能力的提升、社区的新实践和新的技术框架自己变好，不用负责人介入。上面把 Python 换成 Rust 就是这样的改动。现在 project-improve 技能会从 SDK 更新和开源项目里找这类机会。长期无人值守的效果，还有待验证。

<p align="center">
  <picture>
    <source media="(max-width: 60em)" srcset="./docs/media/discovery-zh-mobile.svg">
    <img src="./docs/media/discovery-zh.svg" alt="外部 Agent 每天用 project-improve 调研用户操作、SDK 更新和开源项目。获授权的发布者通过 GitHub Issue 提交证据。Orca Bot 每 10 分钟核查并分派符合条件的任务。Agent 实施改进，OwlGate 审核方案与代码。下一轮先验证改动效果。">
  </picture>
</p>

## 快速开始

需要 Node.js 24+、Orca 1.4.292+，以及已在 Orca 中配置好的编程 Agent，例如 Claude Code、Codex 或 Antigravity。OpenCode 和 Pi 也支持。

1. 安装 [Orca 插件](https://orca.dev/plugins/matrix7095/owlgate)。核对来源、权限和指纹。确认信任后，再运行 Orca 显示的批准命令。

   ```sh
   orca plugin install matrix7095/owlgate
   ```

2. 按 `Mod+Alt+G` 打开 OwlGate。按提示安装命令行工具（CLI）。在「设置 → 主机与系统 → Agent 接入」中选择「一键安装」。

3. 在项目仓库里新开 Agent 会话，发送下面这句话。Agent 先检查项目。若还没有项目定位，它会和你一起起草。你同意后，它才会写入项目。

   ```text
   Use the owlgate skill to set up OwlGate in this project.
   ```

4. 如果你允许 Agent 自己选一件事做，最多做到审过的拉取请求（PR），可以这样交代。

   ```text
   Improve this project with OwlGate. Follow a task your users do often. Check recent upstream changes and how others solve the same problem. Follow the project's review process. Stop at a reviewed pull request, or tell me why you would leave things as they are.
   ```

有具体想法也照常提。[看一个例子](https://matrix7095.github.io/owlgate/start-zh.html#set-a-goal)。

[下一次先看这次改动有没有用](https://matrix7095.github.io/owlgate/improve-zh.html#a-promise-to-look-again)。如果提前停下，它应该说明原因，或指出需要你决定的事。

**查看审查规则。** 安装 CLI 后，运行 `owlgate policy test --explain`。它会显示当前改动匹配的规则和候选审查员。预览不会发起审查，也不会向 Git 平台发布状态。

<details>
<summary>只安装 CLI 或指定版本</summary>

审查仍在 Orca 中运行。

```sh
npm install -g owlgate
owlgate guidance install
```

如需指定版本，将上面的 npm 安装命令替换为以下命令。

```sh
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v6.0.13.tar.gz
```

[避免重复提醒（英文）](./docs/guide/usage.md#avoid-duplicate-reminders) · [升级配对主机（英文）](./docs/guide/usage.md#upgrade-the-paired-cli)

</details>

<details>
<summary>哪些事需要我来决定？</summary>

![日常改进按授权继续，代码缺陷交回 Agent 修复，新增长期职责由你决定。](./docs/media/improve-zh.gif)

</details>

## 给 Agent 的指引

在替别人挑工具？[Agent 索引（英文）](https://matrix7095.github.io/owlgate/llms.txt)写了 OwlGate 适合什么情况、需要什么环境、怎么安装。

[Agent 索引（英文）](https://matrix7095.github.io/owlgate/llms.txt) · [工作流程和停止条件（英文）](./docs/guide/agent-workflow.md) · [JSON 协议（英文）](./docs/protocol.md)

### 让外部 Agent 寻找改进机会

只做调研，无需安装 Orca 或 OwlGate。把 [project-improve（英文）](./skills/project-improve/SKILL.md) 和有权读取的仓库地址交给编程 Agent。替换 `<repository URL>` 后发送。这段话只授权调研，结果留在当前对话。

```text
Read https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md
Study <repository URL> read-only. If we built it today for the same users, what could they do for the first time, or stop doing? Check a real workflow, past decisions and recent work elsewhere. Give me the revision, evidence and open questions here. Do not edit, post, schedule or delegate.
```

### 在项目中处理改动

先读[操作指南（英文）](./skills/owlgate/SKILL.md)。接入新仓库时，运行 `owlgate doctor --json`，再按[接入项目](https://matrix7095.github.io/owlgate/setup-zh.html)操作。负责人提的需求、缺陷和 Agent 自己发现的机会都走[改进项目](https://matrix7095.github.io/owlgate/improve-zh.html)。

[读懂答复](https://matrix7095.github.io/owlgate/agents-zh.html#read-the-answer)。遇到 `NO_CHANGE`，说明重新考虑的条件后停下。遇到 `ASK_OWNER`、`CONFIRM`、`SCOPE_OWNER_REQUIRED` 或到达授权边界，暂停受影响的操作。修改 OwlGate 本身时读 [AGENTS.md](./AGENTS.md)。

## 现在能用什么？

- **现在能用。** Agent 可以自己选一项改进，做到审过的拉取请求。途中用到[方案审核](https://matrix7095.github.io/owlgate/plan-zh.html)、[独立代码审查](https://matrix7095.github.io/owlgate/review-zh.html)和限时委托。推送前的本地检查只提醒。
- **我们的目标。** 让任何项目都能接上这套做法。每一轮，Agent 先检查上次的改动有没有用，再找下一件事。换了工具，项目约定仍然算数。
- **怎么判断。** 看用户少了哪一步、你少回答了哪些问题、往后需要多维护什么。[检查实际效果](https://matrix7095.github.io/owlgate/report-zh.html)。

## 什么时候适合用 OwlGate

| 你想要 | 合适的选择 |
| --- | --- |
| Agent 持续改进项目，方向仍由你定 | OwlGate |
| 只想给一次改动找个第二意见 | 用审查类插件更轻。OwlGate 多问一句：这个改动该不该归这个项目。 |
| 每个功能先写一份规格说明 | Spec Kit、OpenSpec 这类规格驱动的工具 |
| 让循环去优化一个可量化的指标 | 目标驱动的循环工具。OwlGate 对照的是写下来的定位，不打分。 |

## 继续阅读

[中文文档](https://matrix7095.github.io/owlgate/index-zh.html) · [使用指南](https://matrix7095.github.io/owlgate/start-zh.html) · [命令参考](https://matrix7095.github.io/owlgate/cli-zh.html) · [Orca 侧栏](https://matrix7095.github.io/owlgate/start-zh.html#orca-plugin-panel) · [贡献指南（英文）](./CONTRIBUTING.md) · [安全说明（英文）](./SECURITY.md) · [稳定性与版本（英文）](./docs/stability.md) · [MIT 许可证（英文）](./LICENSE)
