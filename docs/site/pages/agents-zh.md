<!-- 根据调研、接入或交付任务选择入口。看懂方案和提交的不同答复，判断何时继续、何时停下。 -->

# 给 Agent 的指引

[English](./agents.md) · [首页](./index-zh.md)

先核对原任务授予了哪些权限。调研、接入项目和交付改动分别需要相应的许可。

| 任务 | 从哪里开始 | 在哪里停下 |
| --- | --- | --- |
| 只调查，不修改 | [只读调研](./index-zh.md#explore) | 只在原对话交回证据。 |
| 接入仓库 | [接入项目](./setup-zh.md) | 写入前等负责人确认。 |
| 处理需求、缺陷或新想法 | [改进项目](./improve-zh.md) | 即使审查通过，也只能做到授权范围内。 |
| 定时处理 GitHub Issue | [Orca Bot 接单示例](./improve-zh.md#scheduled-handoff) | 认领前核对权限，确认没有重复实施。 |
| 检查方案或提交 | [方案审核](./plan-zh.md)或[代码审查](./review-zh.md) | 按实际结果处理。 |
| 两种可撤销的方案难分高下 | [限时委托](./overnight-zh.md) | 只执行授权内的有效决定。 |

完整步骤见 [Agent 工作流程（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md)。项目内使用[操作技能（英文）](https://github.com/matrix7095/owlgate/blob/main/skills/owlgate/SKILL.md)。只有修改 OwlGate 本身时才用它的 [AGENTS.md（英文）](https://github.com/matrix7095/owlgate/blob/main/AGENTS.md#project-scope)。

<a id="leave-these-to-the-owner"></a>

## 哪些事留给负责人？

改变方向、增加长期职责、扩大权限或做出不可逆选择，需要负责人决定。已有答复只在当时指明的对象、动作和期限内有效。缺少批准时，相关操作继续等待。

<a id="start-with-a-preview"></a>

## 先做一次预览

```sh
owlgate version
owlgate doctor --json
owlgate policy test --explain --json
```

先看诊断里的 `data.scope`，再看预览里的 `data.action`、`data.ruleIndex` 和 `data.explanation`。如果原任务只要求预览，到这里就停。[执行指南（英文）](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#read-the-answer) · [命令参考](./cli-zh.md)。

<a id="read-the-answer"></a>

## 看懂答复

方案看 `data.result`，提交看 `data.verdict`，错误看 `error.code`。仅凭退出码无法判断实际结果。

| 答复 | 下一步 |
| --- | --- |
| `APPROVE` | 按批准的方案实施，保留 `data.commitTrailer`。提交还要单独审查。 |
| `REVISE` | 只处理列出的阻塞项，用同一个文件重新送审。 |
| `NO_CHANGE` | 停下。报告 `data.summary` 和 `data.revisitWhen`。不要换个说法重交。 |
| `ASK_OWNER` | 暂停相关操作。先核对已有答复。把 `data.askOwner` 中未决定的选项全部列出。 |
| `CONFIRM` | 展示这版方案、仍需留意的问题和 `data.options`。等负责人确认当前版本。 |
| `PASS` | 核对 `data.headSha` 是否对应当前提交，再检查授权。 |
| `BLOCK` | 修复、测试、提交，然后重新审查。 |
| `data.status: skipped` | 如实说明跳过。这一轮没有 Agent 审查该提交。 |
| `SCOPE_OWNER_REQUIRED` | 暂停相关操作，取得负责人对定位或规则的明确答复。 |
