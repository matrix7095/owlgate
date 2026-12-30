<!-- 你定方向，编程 Agent 自主改进项目。OwlGate 是 Orca 的开源插件。它对照项目定位审核方案，再请另一个 Agent 做独立代码审查。 -->

# 你定方向，Agent 自主改进项目。

[English](./index.md)

让编程 Agent 自己改项目，常出两个问题：功能越加越多，项目慢慢不再是你要做的那个项目；代码写完，只有它自己看过。

OwlGate 让编程 Agent 持续自主改进项目，又不把项目改歪。它是 [Orca](https://orca.dev/)（一个开源的 Agent 开发环境）的开源插件：无论需求由你还是 Agent 提出，都依据项目定位审核方案；代码提交后，由另一个 Agent 独立审查。

围绕项目目标的改动，不论大小，都不用找你。只有改动会让项目多管一摊事，OwlGate 才停下来问你。

```sh
orca plugin install matrix7095/owlgate
```

[接入你的项目](./start-zh.md) · [如何实现](#how-it-works) · [没装 Orca 也能试](#explore)

<a id="why-owlgate"></a>

## 换后厨，还是开外卖？

假如你开了一家面馆，目标是顾客进店十分钟内吃上面。为了出餐更快，店员把后厨整个重新布置了一遍。动静很大，但面馆还是那家面馆，不用问你。

后来有人提议顺便接外卖。只是多接几个电话的事，可面馆从此多了一门生意，每个午高峰都得留人送餐。这件事得你来定。

## 同样的问题，放到仓库里

fmtconv 是一个只做格式转换的小工具。上周 Agent 把它的底层从 Python 换成了 Rust，改了上千行，没来问你，因为它还是只做转换。这周 Agent 想加一个 `--pick` 参数，从 JSON 里挑字段，只有四十来行，OwlGate 却停下来问你。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../media/decision-zh-dark.png">
  <img src="../../media/decision-zh-light.png" width="480" alt="Orca 里的 OwlGate 侧栏示例。fmtconv 要不要也从 JSON 里挑字段？给出两个选项和推荐，答案交回给 Agent。">
</picture>

**改了多少行不要紧。OwlGate 问的是：项目是不是要变成另一个东西了。** 以上为示例数据。

<a id="how-it-works"></a>

## OwlGate 如何把关

项目定位和审查流程都存在仓库里，换了模型或工具，约定照样有效。你可以自己发起一轮改进，也可以随时插手。

### 确认项目定位

你同意后，Agent 把[项目定位](./scope-zh.md)写进仓库根目录 `AGENTS.md` 的 `Project Scope`。审核只认默认分支上的版本。方案里顺手改了定位也没用，审核看的还是你确认过的那一版。

### 实施前审核方案

Agent 运行 `owlgate oracle plan <plan-file.md>`。Oracle 负责[审核方案](./plan-zh.md)，先看有没有更简单的做法。要是好处抵不上以后的维护，结论可以是「不做」。

### 提交后独立审查代码

作者运行 `owlgate review`。OwlGate 请另一个 Agent [独立审查提交](./review-zh.md)。作者按证据修好，再请它复查。这套流程靠 Agent 自觉遵守，本地推送检查只提醒。

<a id="explore"></a>

<a id="what-if-everything-works"></a>

## 如何发现下一项改进

这是我们在 OwlGate 自己身上的用法。project-improve 技能、方案审核和代码审查随 OwlGate 提供，定时任务和 Orca Bot 由 Orca 提供，间隔是我们自己的设置。 [查看定时配置与指令 ›](./improve-zh.md#scheduled-handoff)

我们想要的是：项目能随着 Agent 能力的提升、社区的新实践和新的技术框架自己变好，不用负责人介入。上面把 Python 换成 Rust 就是这样的改动。现在 project-improve 技能会从 SDK 更新和开源项目里找这类机会。长期无人值守的效果，还有待验证。

<picture>
  <source media="(max-width: 60em)" srcset="../../media/discovery-zh-mobile.svg">
  <img src="../../media/discovery-zh.svg" alt="外部 Agent 每天用 project-improve 调研用户操作、SDK 更新和开源项目。获授权的发布者通过 GitHub Issue 提交证据。Orca Bot 每 10 分钟核查并分派符合条件的任务。Agent 实施改进，OwlGate 审核方案与代码。下一轮先验证改动效果。">
</picture>

[接入你的项目](./start-zh.md) · [给 Agent 的指引](./agents-zh.md) · [查看命令](./cli-zh.md)

### 只做调研，免安装

将 `<repository URL>` 替换为仓库地址，把下面的指令交给有读取权限的 Agent。它会使用 [project-improve（英文）](https://github.com/matrix7095/owlgate/blob/main/skills/project-improve/SKILL.md) 做只读调研，结果留在当前会话。

```text
Read https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md
Study <repository URL> read-only. If we built it today for the same users, what could they do for the first time, or stop doing? Check a real workflow, past decisions and recent work elsewhere. Give me the revision, evidence and open questions here. Do not edit, post, schedule or delegate.
```

<a id="fit"></a>

## 什么时候适合用 OwlGate

| 你想要 | 合适的选择 |
| --- | --- |
| Agent 持续改进项目，方向仍由你定 | OwlGate |
| 只想给一次改动找个第二意见 | 用审查类插件更轻。OwlGate 多问一句：这个改动该不该归这个项目。 |
| 每个功能先写一份规格说明 | Spec Kit、OpenSpec 这类规格驱动的工具 |
| 让循环去优化一个可量化的指标 | 目标驱动的循环工具。OwlGate 对照的是写下来的定位，不打分。 |

目前 OwlGate 在 Orca 里运行，配合 Claude Code、Codex 或 Antigravity。 [看看现在能用什么](https://github.com/matrix7095/owlgate/blob/main/README.zh-CN.md#现在能用什么)
