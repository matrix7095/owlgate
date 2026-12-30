<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/media/branch-dark.svg">
    <img src="./docs/media/branch.svg" width="600" alt="">
  </picture>
</p>

<h1 align="center">OwlGate</h1>

[English](./README.md) · 简体中文 · [使用指南](https://matrix7095.github.io/owlgate/start-zh.html) · [给 Agent 的指引](#给-agent-的指引) · [Orca 插件](https://orca.dev/plugins/matrix7095/owlgate)

**你定方向，Agent 自主改进项目。**

我想把「下一步改什么」也交给 Agent。可我又担心，每次改动单看都挺合理，半年后连我都快认不出自己的项目了。

**所以，我提的需求也得审。** OwlGate 是 [Orca](https://orca.dev/) 里给编程 Agent 用的开源插件。它对照项目定位审核方案，再请另一个 Agent 独立审查代码。日常改进在授权内继续，要承担新职责，先问你。

```sh
orca plugin install matrix7095/owlgate
```

[接入你的项目](#快速开始) · [了解工作原理](#owlgate-如何把关) · [免安装做调研](#让外部-agent-寻找改进机会)

## 送一次，还是天天送？

假如你开了一家面馆，希望客人十分钟内吃上热面。店员发现点单和取餐挤在一起，去看了几家生意好的店，回来提议再开一个窗口。店长看了看，柜台另一头还空着，挪块取餐牌就够了。改完再请另一位同事看看，客人有没有少等，有没有人拿错餐。

**你是老板，Agent 是主动想办法的店员，OwlGate 像负责把关的店长。** 今天请人给隔壁送两碗面，明天要不要把「本店提供外送」印在菜单上？这个决定要留给你。

## OwlGate 如何把关

你提的需求和 Agent 自己发现的机会，都走同一套流程。

| 什么时候 | 谁来做 |
| --- | --- |
| 接入项目 | 你确认后，Agent 把[项目定位](https://matrix7095.github.io/owlgate/scope-zh.html)写进 `AGENTS.md` 的 `Project Scope`。审核以默认分支上的定位为准。即使 Agent 同时改了这段话，这次仍按原来的约定审。 |
| 动手前 | Agent 运行 `owlgate oracle plan <plan-file.md>`。Oracle 是[方案审核员](https://matrix7095.github.io/owlgate/plan-zh.html)，它会看有没有更简单的办法。收益抵不过维护成本，可以不改。改变方向得先问你。 |
| 提交后 | Agent 运行 `owlgate review`。OwlGate 请另一个 Agent [独立审查](https://matrix7095.github.io/owlgate/review-zh.html)。发现缺陷就把证据交给作者，修好再查。 |

你或现有的定时任务启动下一轮。Agent 先看上次改动有没有用，再去查新的开发包、接口和工具，看看优秀的开源项目怎么做。你随时可以介入。

两种可撤销的技术方案确实难分高下时，你可以[限时委托](https://matrix7095.github.io/owlgate/overnight-zh.html) OwlGate 做选择。

## 快速开始

需要 Node.js 24+、Orca 1.4.292+，以及已在 Orca 中配置好的编程 Agent，例如 Claude Code、Codex 或 Antigravity。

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
npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v6.0.10.tar.gz
```

[避免重复提醒（英文）](./docs/guide/usage.md#avoid-duplicate-reminders) · [升级配对主机（英文）](./docs/guide/usage.md#upgrade-the-paired-cli)

</details>

<details>
<summary>哪些事需要我来决定？</summary>

![日常改进按授权继续，代码缺陷交回 Agent 修复，新增长期职责由你决定。](./docs/media/improve-zh.gif)

</details>

## 给 Agent 的指引

[Agent 索引（英文）](https://matrix7095.github.io/owlgate/llms.txt) · [工作流程和停止条件（英文）](./docs/guide/agent-workflow.md) · [JSON 协议（英文）](./docs/protocol.md)

### 让外部 Agent 寻找改进机会

只做调研，无需安装 Orca 或 OwlGate。把[调研指南（英文）](./skills/project-improve/SKILL.md)和有权读取的仓库地址交给编程 Agent。替换 `<repository URL>` 后发送。这段话只授权调研，结果留在当前对话。

```text
Read https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md
Study <repository URL> read-only. If we built it today for the same users, what could they do for the first time, or stop doing? Check a real workflow, past decisions and recent work elsewhere. Give me the revision, evidence and open questions here. Do not edit, post, schedule or delegate.
```

### 在项目中处理改动

先读[操作指南（英文）](./skills/owlgate/SKILL.md)。接入新仓库时，运行 `owlgate doctor --json`，再按[接入项目](https://matrix7095.github.io/owlgate/setup-zh.html)操作。负责人提的需求、缺陷和 Agent 自己发现的机会都走[改进项目](https://matrix7095.github.io/owlgate/improve-zh.html)。

[读懂答复](https://matrix7095.github.io/owlgate/agents-zh.html#read-the-answer)。遇到 `NO_CHANGE`，说明重新考虑的条件后停下。遇到 `ASK_OWNER`、`CONFIRM`、`SCOPE_OWNER_REQUIRED` 或到达授权边界，暂停受影响的操作。修改 OwlGate 本身时读 [AGENTS.md](./AGENTS.md)。

## 现在能用什么？

- **现在能用。** [方案审核](https://matrix7095.github.io/owlgate/plan-zh.html)、[独立代码审查](https://matrix7095.github.io/owlgate/review-zh.html)和限时委托。推送前的本地检查只提醒。
- **我们的目标。** 让任何项目都能接上这套做法。每一轮，Agent 先检查上次的改动有没有用，再找下一件事。换了工具，项目约定仍然算数。
- **怎么判断。** 看用户少了哪一步、你少回答了哪些问题、往后需要多维护什么。[检查实际效果](https://matrix7095.github.io/owlgate/report-zh.html)。

## 继续阅读

[中文文档](https://matrix7095.github.io/owlgate/index-zh.html) · [使用指南](https://matrix7095.github.io/owlgate/start-zh.html) · [命令参考](https://matrix7095.github.io/owlgate/cli-zh.html) · [Orca 侧栏](https://matrix7095.github.io/owlgate/start-zh.html#orca-plugin-panel) · [贡献指南（英文）](./CONTRIBUTING.md) · [安全说明（英文）](./SECURITY.md) · [MIT 许可证（英文）](./LICENSE)
