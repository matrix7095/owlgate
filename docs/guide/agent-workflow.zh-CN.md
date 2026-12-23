# 在 Orca 里审核方案、检查代码和开启智能托管

[English](./agent-workflow.md) · [快速开始](../../README.zh-CN.md#快速开始) · [Agent 使用指引](../../skills/owlgate/SKILL.md)

编程助手可以请另一个 Agent 审方案、查提交。你休息时，正在工作的助手也可以请 Oracle 比较小范围的技术选择。Orca 提供会话、可用模型和账号信息。OwlGate 按策略安排审查并记录结论。代码平台决定是否允许合并。

## 从试跑开始

在装有 CLI 的仓库中运行 `owlgate policy test --explain --json`。查看 `data.action`、`data.ruleIndex` 和 `data.explanation`。试跑可以查询 Orca，不会启动审查或发布提交状态。用户只要求预览时，到此停下。

在 Orca 的项目终端中先检查环境，再查看模型和额度。以下命令会查询当前主机，不会授予托管权限。

~~~sh
owlgate doctor --json
owlgate quotas --json
owlgate policy test --explain --json
~~~

在设置的「策略」页核对 Oracle 和 Reviewer 的候选顺序。如果没有可用模型，先检查客户端登录和额度，再决定是否调整配置。只在仓库负责人授权后运行 `owlgate init`，它会写入推送前提醒。参见[接入一个项目](./agent-workflow.zh-CN.md#接入一个项目)。

下文路径以 OwlGate 源码仓库为例。在其他项目使用时，把示例复制到仓库外，换成实际改动和路径。在 Orca 会话里按工作阶段分别执行。以下命令可以派发 Agent 并记录结果。

工作区没有审查记录时，可以复制试跑命令，在选定主机的目标仓库运行。点击复制不会执行命令。

## 接入一个项目

接入只有这一套步骤。有没有加载 OwlGate Skill 都适用。

1. **先看，不写。** 运行 `owlgate version` 和 `owlgate doctor --json`。读 `data.scope`、`data.checks.policy` 和 `data.checks.prePushHook`。再看 Lefthook、未提交的改动，以及可能存有旧草稿的分支和 PR。有旧草稿就接着做，不重复提问。
   - 5.0.0 之前的 `owlgate init` 可能修改托管平台的分支保护。没有 `data.scope` 的版本报告不了定位。两种情况都只读不写，说明哪些没能核对，请负责人升级。
2. **按 `data.scope.status` 处理。**
   - `present`：展示并沿用，不再起草。
   - `missing`：属于正常情况。负责人要求接入时才继续。普通任务里不提它，接着做任务。
   - `invalid`：报告 `reason` 和 `path`。原有权限内的修复可以继续，不必先有有效定位。
   - `unavailable`：原因里写明缺什么。本地文本不能当作可信定位。新仓库在根目录 `AGENTS.md` 起草，负责人同意后推送默认分支。其他仓库先拉取，再看一次。
3. **按证据起草。** 看实际入口、谁在用、出错由谁处理、以前拒绝过哪些功能。写最短的定位：谁使用、做什么、哪些归别处。标出假设。只问答案会改变方向的问题。负责人同意前，草稿只放在对话里。没有答复就不改。
4. **负责人同意后**运行 `owlgate init`。它安装 `pre-push` 提醒，保留已有配置和钩子。使用 Lefthook 时，它会在 Lefthook 文件里加一条命令。这是项目改动，要展示并提交，没有其他改动时也一样。然后用 `OwlGate-Scope-Approved: <负责人原话>` 提交定位，运行 `owlgate review`。
5. **在原任务里写交接**：仓库和基线提交、OwlGate 版本、交付到哪一步（研究、已审查的 PR 或合入）、预算、哪些内容可以外发、通知谁、怎么停止。接入本身不带来这些许可。托管、排程和自动交付各需单独批准。

## 项目定位

定位是根目录 `AGENTS.md` 里的一个章节。例如：

~~~md
## Project Scope

显示所选主机的审查结果。任务调度交给宿主。
~~~

已有独立文档时，该章节只放一个链接，例如 `[项目定位](docs/scope.md)`。使用简单的仓库相对路径。模型会收到链接指向的整份 Markdown 文档，里面只放定位，不放敏感信息。

新派发的方案审核、托管决策和代码审查使用本地保存的 `origin/HEAD`。缺少它时，仅在 `origin/main` 和 `origin/master` 中恰好存在一个时使用该分支。工作区或指定的审查基线不能为自己扩大职责。定位变更合入并拉取后才生效。远端跟踪引用过旧时，定位也会过旧。默认分支的定位没变时，已有的通过或批准可以复用，不会重新派发。定位变了，下一条命令会重新评审。

缺少基线、章节缺失或重复、文件不可读或超过 128 KiB、定位超过 2,048 个 UTF-16 代码单元时，省略这段上下文。模型参考定位做判断。它不授予托管权限。主 Agent 仍需核对原始请求和实际改动。自主研究及其频率由外部 Agent 控制。

### 方向锁

默认分支有有效基线时，修改定位（章节及其链接文件）后，`owlgate review` 会停下，直到负责人同意。推送检查只提醒。负责人在对话里同意后，Agent 在设定新定位的提交末尾空一行，加上 `OwlGate-Scope-Approved: <负责人原话>`。批准绑定这份内容，之后再改需要重新批准。审查进程不能加这行尾注，负责人不在时 Agent 也不能加。Git 出错时一律拦下。与默认分支没有共同历史的分支不做检查。参见 [ADR-0017](../adr/0017-plan-evidence.md)。

## 需要方案的路径

这条规则默认关闭。先确认所有执行端都支持 [ADR-0017](../adr/0017-plan-evidence.md)，再将下列示例配置写入项目的 `.owlgate/policy.yaml`。合入默认分支并拉取后生效。

~~~yaml
version: 1
oracle:
  require_plan_for: ["src/kernel/**", "contracts/schemas/**"]
~~~

用 `owlgate policy test --explain` 预览。在实际开发工作树先执行 `owlgate oracle plan <文件> --json`。批准后，把返回的 `data.commitTrailer` 原样放进每个受管提交的末尾，之前留一个空行。例如 `OwlGate-Plan: plan-12345678`。一批改动使用同一份方案。只合入上游已有工作无需尾注，解决冲突时新写的受管改动仍需尾注。

用 `owlgate why HEAD` 查看记录。缺少证据时保留工作，从获批基线重新准备带有正确尾注的改动。不得擅自改写共享历史，不得声称补审发生在开发前。更改项目定位或放宽规则须由负责人处理。跳过原因不能代替方案。推送后若平台缺少状态，在同一提交上运行 `owlgate review --sync-only` 补发结果，核实后再合并。

## 1. 方案审核

两台主机使用同一个项目路径。给缓存键加上主机 ID 可以区分它们。但切换主机后，旧请求才返回怎么办？[示例方案](../../skills/owlgate/examples/plan.md)还要求显示结果前核对当前主机。

```sh
owlgate oracle plan skills/owlgate/examples/plan.md --json
```

读取 `data.result`。遇到 `REVISE`，修改阻塞项后用同一个文件重新评审。Oracle 先判断它是否仍是同一份方案；目标变了或多了长期职责，就从完整首审开始。遇到 `NO_CHANGE`（退出码 1）就停手，不实现，也不换个说法再交。汇报 `data.summary` 里的理由和 `data.revisitWhen` 里的重开条件。条件满足后再提交，并写上原案例编号。遇到 `ASK_OWNER`（退出码 3），把 `data.askOwner` 里的编号选项给负责人看，把回答原话写进方案的 `## Owner decision` 章节，再运行一次 `owlgate oracle plan`。遇到 `CONFIRM`（退出码 3），说明方案已过 Oracle（`APPROVE`，或到轮数上限后把剩余阻塞项转为关注点），但负责人要求先确认：把方案和 `data.options` 给负责人看，等批准后再动手。把回答追加在方案末尾，不要改动上面的文字。引用的负责人决定只在它写明的对象、动作和期限内有效，执行前先确认它仍然有效。遇到 `APPROVE`，带着仍需关注的问题进入开发。方案批准不代表代码通过审查。

![Orca 展开的方案意见，切换主机后忽略上一台主机迟到的响应。](../media/plan-zh.png)

## 2. 推送前代码审查

作者实现方案、测试并提交。确保工作区干净。审查期间保持文件和 HEAD 不变。

```sh
owlgate review --json
```

遇到 `BLOCK`，修复问题、提交再审。遇到 `PASS`，核对审查的提交编号。推送后检查远端同一提交的 `owlgate/review`。跳过审查也可以返回退出码 0。用 `owlgate why HEAD` 查看依据。参见[结果字段与退出码](../protocol.md)。

![首轮查出缓存键缺少主机 ID，第二轮确认修复。](../media/fix-zh.png)

### 试用项目专属的审查准则

[接口兼容](../../skills/owlgate/examples/rubrics/api-compatibility.md)示例检查旧调用方能否继续读取响应。[编辑器保存](../../skills/owlgate/examples/rubrics/editor-save.md)示例检查重新打开后能否保留修改。两份示例默认不启用。在临时项目中选用一份或两份，复制到 `.owlgate/rubrics/`，保留已有文件。按项目目录调整 `paths`。

```sh
owlgate policy test --paths src/api/profile.ts --json
owlgate policy test --paths web/editor/save.ts --json
```

沿用示例路径时，在 `data.rubrics.active` 中依次查看 `repo/api-compatibility` 和 `repo/editor-save`。在 `data.rubrics.skipped` 中查看跳过原因。这两条建议级准则只用于首轮审查。提示词预算不足时可能跳过。

试跑读取工作目录。正式审查读取可信基线。新增、修改或移除仓库准则必须经过人工审查。采用准则后，在后续改动中验证实际效果。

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

早上用 `owlgate report` 看晨报，或在「机器」页选择「待处理」。对比[全部工作区](../media/host-zh.png)和[筛选后的列表](../media/attention-zh.png)。顶部合计仍覆盖整台主机。同一快照后续重试真实通过的历史报错会从「Needs attention」移至「Superseded retry errors」（JSON 中为 `supersededErrors` 与 `errorSummary`），且每条记录仍可用 `owlgate why` 追查。

截图由 Orca 用隔离的演示数据渲染。名称、时间、用量和结果仅用于演示。场景回放中模型图标显示为占位。各图展示独立示例，与 PR #236 的实测数据无关。

## 衡量提效

在已有项目中运行下面的命令。默认只看本地记录，不读取会话原文。

```sh
owlgate report --project --days 30 --json
```

| 问题 | 读取 `data` 下的字段 | 统计范围 |
| --- | --- | --- |
| 有多少审查首轮通过？ | `quality.firstPassCount / quality.reviewedCases` | 仅统计有有效审查轮次的记录。 |
| 有多少次托管决定？ | `delegationDecisions` 的条数 | 统计窗口内记录的决定。无法据此推算节省的工时。 |
| 哪些记录仍需人工？ | `humanNeeded` 的条数和 `totalCases` | 近期更新记录中当前需要人工的数量。之前介入、后来解决的记录不在其中。 |
| 有多少审查附有方案？ | `reviews.withApprovedPlan` 和 `reviews.total` | 按审查开始时的批准证据统计。证据缺失见 `reviews.unconfirmed`。 |

分母为零时记为未知。对比相同时长内的同类任务，逐项记录从请求人工到收到回复的等待时长、手动转发次数和确认修复的问题。缺失数据单独标记。首轮通过率不能单独证明审查质量。

分开统计首次使用和已有环境。记录成功试跑人数、尝试人数和首次试跑耗时中位数。报告可能包含本地路径、项目标识和决策详情。只分享经过检查的汇总数据。
