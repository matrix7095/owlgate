<!-- OwlGate 是 Orca 的开源插件。编程 Agent 自主改进项目，OwlGate 对照项目定位审核方案，再请另一个 Agent 独立审查代码。项目要不要承担新职责，由你决定。 -->

# 你定方向，Agent 自主改进项目。

[English](./index.md)

如果每次改进都得我先想到，写成工单，再交给 Agent，项目能走多远，还是得看我有多少空。

我想把「下一步改什么」也交给 Agent。可我又担心，每次改动单看都挺合理，半年后再打开项目，连我都快认不出它了。

**所以，我提的需求也得审。** OwlGate 对照项目定位审方案，提交后再请另一个 Agent 检查代码。日常改进可以继续，要接下新职责，先问我。

[接入你的项目](./start-zh.md) · [如何实现](#how-it-works)

<a id="why-owlgate"></a>

## 假如你开了一家面馆

你是老板，希望客人进门十分钟内就能吃上热面。

店员发现，面早煮好了，取餐的人却被点单的队伍堵在外面。他去看了几家生意好的店，回来提议再开个取餐窗口。

店长看了看，说「柜台另一头还空着，把取餐牌挪过去就行。」店员动手改。午饭高峰，店长请另一位同事看看，客人有没有少等，有没有人拿错餐。

## 送一次，还是天天送？

有一天，你说「今天帮隔壁送两碗面吧」。第二天，店员准备把「本店提供外送」印上菜单。店长得先问你，往后天天都接外送吗？午饭最忙的时候，谁来送？

**你是老板，编程 Agent 是主动想办法的店员，OwlGate 像负责把关的店长。** 挪块取餐牌不用你操心。要不要从此接外送，得由你决定。

<a id="how-it-works"></a>

## OwlGate 如何把关

你临时提的需求和 Agent 自己发现的机会，走同一套流程。换了模型或工具，项目里的约定仍然算数。

### 先说清项目要做什么

你确认后，Agent 把[项目定位](./scope-zh.md)写进仓库根目录 `AGENTS.md` 的 `Project Scope`。审核以默认分支上的版本为准。即使 Agent 在这次改动中重写了定位，审核仍按原来的约定来。

### 动手前，先看值不值得做

Agent 运行 `owlgate oracle plan <plan-file.md>`。负责[审核方案](./plan-zh.md)的 Oracle 会看能否用更简单的办法解决同一个问题。收益抵不过维护成本，可以不改。新增长期职责，由你决定。

### 提交后，换一个 Agent 查代码

作者运行 `owlgate review`。OwlGate 在 Orca 中请另一个 Agent [独立审查提交](./review-zh.md)。发现缺陷，就把证据交给作者。修好后，再检查问题是否解决。

<a id="explore"></a>

## 项目用得好好的，还能改什么？

下一轮先看上次的改动有没有用。再跟着用户办一件平时就很顺利的事。里面有没有哪一步，其实可以省掉？看看新工具、上游开发包（SDK）和其他开源项目。要是今天从头做，有什么过去做不到的事，现在可以办到了？

你或现有的定时任务启动每一轮，外部 Agent 负责调研和实施。你随时可以介入。推送前的本地检查只提醒，流程仍靠 Agent 遵守。

[接入你的项目](./start-zh.md) · [给 Agent 的指引](./agents-zh.md) · [查看命令](./cli-zh.md)

### 只做调研，免安装

把下面的 `<repository URL>` 换成仓库地址，整段交给有权读取它的 Agent。[这份指南（英文）](https://github.com/matrix7095/owlgate/blob/main/skills/project-improve/SKILL.md)只授权调研，结果留在对话里。

```text
Read https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md
Study <repository URL> read-only. If we built it today for the same users, what could they do for the first time, or stop doing? Check a real workflow, past decisions and recent work elsewhere. Give me the revision, evidence and open questions here. Do not edit, post, schedule or delegate.
```
