<!-- 你定方向，编程 Agent 自主改进项目。OwlGate 是 Orca 的开源插件。它对照项目定位审核方案，再请另一个 Agent 做独立代码审查。 -->

# 你定方向，Agent 自主改进项目。

[English](./index.md)

为满足临时需求而增加的功能，可能需要维护多年。即使每次改动都解决了实际问题，项目也可能逐渐偏离初衷。

OwlGate 让编程 Agent 持续自主改进项目，又不把项目改歪。它是 Orca 的开源插件：无论需求由你还是 Agent 提出，都依据项目定位审核方案；代码提交后，由另一个 Agent 独立审查。

Agent 在授权范围内选择下一项改进。**项目是否承担新职责，由你决定。**

[接入你的项目](./start-zh.md) · [如何实现](#how-it-works)

<a id="why-owlgate"></a>

## 假如你开了一家面馆

你的目标是让顾客在进店后十分钟内吃上热面。

店员发现，面已经做好，点单的队伍却挡住了取餐口。他参考了几家同行的做法，建议增设一个取餐窗口。

店长发现柜台另一端还有空位，建议先把取餐区移过去。调整后，另一位店员在午餐高峰核实等候时间是否缩短、取餐是否准确。

## 送一次，还是天天送？

有一天，你请店员给隔壁送两碗面。如果把「提供外送」写进菜单，门店今后就需要安排人手，保证午餐高峰也能按时送达。

**Agent 是提出并落实改进的店员，OwlGate 是审核方案、安排复查的店长。** 调整取餐区符合现有目标。是否长期提供外送服务，仍由你决定。

<a id="how-it-works"></a>

## OwlGate 如何把关

项目定位和审查流程保存在仓库中。更换模型或开发工具后，Agent 仍可沿用这些约定。你可以手动发起改进，也可以随时介入。

### 确认项目定位

你确认[项目定位](./scope-zh.md)后，Agent 将其写入仓库根目录 `AGENTS.md` 的 `Project Scope`。审核以默认分支上的版本为准。当前方案无法通过修改定位自行扩大权限。

### 实施前审核方案

Agent 运行 `owlgate oracle plan <plan-file.md>`。Oracle 负责[审核方案](./plan-zh.md)，评估能否用更简单的方式实现同一目标。若收益不足以抵消维护成本，可以保留现状。

### 提交后独立审查代码

作者运行 `owlgate review`。OwlGate 请另一个 Agent [独立审查提交](./review-zh.md)。发现缺陷后，作者根据证据修复并提交复查。本地推送检查只作提醒，流程仍由 Agent 遵守。

<a id="explore"></a>

## 如何发现下一项改进

我们用 Orca Bot 派单，由 Agent 调研和实施。 [查看定时配置与指令 ›](./improve-zh.md#scheduled-handoff)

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
