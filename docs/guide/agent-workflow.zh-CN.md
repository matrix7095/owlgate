# 在 Orca 里审核方案、检查代码和开启智能托管

[English](./agent-workflow.md) · [快速开始](../../README.zh-CN.md#快速开始) · [Agent 使用指引](../../skills/owlgate/SKILL.md)

编程助手可以请另一个 Agent 审方案、查提交。你休息时，正在工作的助手也可以请 Oracle 比较小范围的技术选择。Orca 提供会话、可用模型和账号信息。OwlGate 按策略安排审查并记录结论。代码平台决定是否允许合并。

## 从试跑开始

在装有 CLI 的仓库中运行 `owlgate policy test --explain --json`。查看 `data.action`、`data.ruleIndex` 和 `data.explanation`。试跑可以查询 Orca，不会启动审查或发布提交状态。用户只要求预览时，到此停下。

下文路径以 OwlGate 源码仓库为例。在其他项目使用时，把示例复制到仓库外，换成实际改动和路径。在 Orca 会话里按工作阶段分别执行。以下命令可以派发 Agent 并记录结果。

## 1. 方案审核

两台主机使用同一个项目路径。给缓存键加上主机 ID 可以区分它们。但切换主机后，旧请求才返回怎么办？[示例方案](../../skills/owlgate/examples/plan.md)还要求显示结果前核对当前主机。

```sh
owlgate oracle plan skills/owlgate/examples/plan.md --json
```

读取 `data.result`。遇到 `REVISE`，修改阻塞项后重新评审。遇到 `APPROVE`，带着仍需关注的问题进入开发。方案批准不代表代码通过审查。

![Orca 展开的方案意见，切换主机后忽略上一台主机迟到的响应。](../media/plan-zh.png)

## 2. 推送前代码审查

作者实现方案、测试并提交。确保工作区干净。审查期间保持文件和 HEAD 不变。

```sh
owlgate review --json
```

遇到 `BLOCK`，修复问题、提交再审。遇到 `PASS`，核对审查的提交编号。推送后检查远端同一提交的 `owlgate/review`。跳过审查也可以返回退出码 0。用 `owlgate why HEAD` 查看依据。参见[结果字段与退出码](../protocol.md)。

![首轮查出缓存键缺少主机 ID，第二轮确认修复。](../media/fix-zh.png)

## 3. 夜间智能托管

仓库负责人在侧栏依次选择「托管」「8 小时」「仅当前仓库」「签发租约」。用 `owlgate presence status` 核对实际生效的状态。开启托管本身不会启动后台开发任务。

![托管设置示例，选择 8 小时和仅当前仓库。](../media/lease-zh.png)

在授权范围内，编程助手描述至少两个可逆选项、影响路径和限制。[示例选项](../../skills/owlgate/examples/options.yaml)比较了复用已有函数与单独编写函数两种做法。

```sh
owlgate oracle decide skills/owlgate/examples/options.yaml --json
```

只有收到 `DECIDE` 且 `data.option_id` 有效时，助手才按选择继续实现。按 [Agent 使用指引](../../skills/owlgate/SKILL.md)在提交末尾标记决策编号。遇到 `ask_human`、`ESCALATE_HUMAN` 或退出码 3 时，停下相关操作，等待人工决定。参见[托管边界](./overnight-autopilot.md)。

## 一次真实的开发记录

[PR #236](https://github.com/matrix7095/owlgate/pull/236) 由 Claude Opus 审核方案，Codex 实现，Antigravity 中的 Gemini 4 Carbon 审查提交 `bfdf867`。分工来自维护者的本地记录。GitHub 可核对自动检查和合并提交 `3f2d10b`。作者在同一个工作区里就能请求两次审核，省去跨会话复制改动的步骤。

下面是另一套示例配置。作者在 Antigravity 中选择 Gemini 4 Carbon，再在「设置 → 策略」里分别给 Oracle 和 Reviewer 配置首选模型。实际使用谁，还取决于策略、可用性和额度。

![策略页示例。Reviewer 首选 Codex 的 GPT-6.3-Astra，Oracle 首选 Claude 的 Fable 5.2。](../media/policy-zh.png)

早上用 `owlgate report` 看晨报，或在「机器」页选择「待处理」。对比[全部工作区](../media/host-zh.png)和[筛选后的列表](../media/attention-zh.png)。顶部合计仍覆盖整台主机。

截图由 Orca 用隔离的演示数据渲染。名称、时间、用量和结果仅用于演示。场景回放中模型图标显示为占位。各图展示独立示例，与 PR #236 的实测数据无关。
