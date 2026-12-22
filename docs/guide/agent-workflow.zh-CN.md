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

在设置的「策略」页核对 Oracle 和 Reviewer 的候选顺序。如果没有可用模型，先检查客户端登录和额度，再决定是否调整配置。只在仓库负责人授权后运行 `owlgate init`，它会写入配置和推送前提醒。

下文路径以 OwlGate 源码仓库为例。在其他项目使用时，把示例复制到仓库外，换成实际改动和路径。在 Orca 会话里按工作阶段分别执行。以下命令可以派发 Agent 并记录结果。

工作区没有审查记录时，可以复制试跑命令，在选定主机的目标仓库运行。点击复制不会执行命令。

## 项目定位

[OwlGate Skill](../../skills/owlgate/SKILL.md) 帮负责人在根目录 `AGENTS.md` 写一个章节。例如：

~~~md
## Project Scope

显示所选主机的审查结果。任务调度交给宿主。
~~~

已有独立文档时，该章节只放一个链接，例如 `[项目定位](docs/scope.md)`。使用简单的仓库相对路径。模型会收到链接指向的整份 Markdown 文档，里面只放定位，不放敏感信息。

新派发的方案审核、托管决策和代码审查使用本地保存的 `origin/HEAD`。缺少它时，仅在 `origin/main` 和 `origin/master` 中恰好存在一个时使用该分支。工作区或指定的审查基线不能为自己扩大职责。定位变更合入并拉取后才生效。远端跟踪引用过旧时，定位也会过旧。复用已有结论不会重新派发。

缺少基线、章节缺失或重复、文件不可读或超过 128 KiB、定位超过 2,048 个 UTF-16 代码单元时，省略这段上下文。模型参考定位做判断。它不授予托管权限。主 Agent 仍需核对原始请求和实际改动。自主研究及其频率由外部 Agent 控制。

### 方向锁

默认分支有有效基线时，修改定位（章节及其链接文件）后，`owlgate review` 会停下，直到负责人同意。推送检查只提醒。负责人在对话里同意后，Agent 在设定新定位的提交末尾空一行，加上 `OwlGate-Scope-Approved: <负责人原话>`。批准绑定这份内容，之后再改需要重新批准。审查进程不能加这行尾注，负责人不在时 Agent 也不能加。Git 出错时一律拦下。与默认分支没有共同历史的分支不做检查。参见 [ADR-0017](../adr/0017-plan-evidence.md)。

## 一轮改进

定时任务、上游发布、问题报告和负责人临时请求都可以触发同一轮工作。外部 Agent 可以直接使用下面这段任务说明。触发器限定预算，沿用已有权限。

> 拉取默认分支，核对项目定位和负责人最新指示。先恢复未完成的工作，再检查旧改动是否兑现收益。选择一个有证据的机会，与维持现状做同条件对照。在授权内完成方案审核、实施、验证、代码审查和交付。收益抵不过维护成本就停止。记录下次可以复查的结果。

~~~sh
git fetch origin
owlgate status --attention --json
owlgate report --project --json
git log --first-parent -12 --oneline
~~~

1. 先看原任务、已有 PR、`owlgate why <case_id>`、当前提交和 CI。单凭 PASS 不能确认交付。陌生项目经授权执行 `owlgate init --json`。如果 `data.scope.status` 不是 `present`，核对远端，和负责人确认目的、职责和排除项，再依赖定位开展自主改进。普通工作仍可继续。
2. 对照起始定位、实际调用方和 `data.history.topics`。检查从 `firstSha` 到 `latestSha` 的改动，包含首个提交。连续增加职责时检查偏航。多次未达预期时追查根因。复测以前有效的改动。用 `data.quality` 找反复出问题的文件。即使没有缺陷，也检查相关上游发布、接口、源码变更或维护者决定。用 `git log --first-parent --grep='^OwlGate-Outcome:'` 查更早记录。在外部任务中记下查过的范围，下次换一个。
3. 把原始请求或观察、基线提交、来源和上次结果写进方案。用同一输入比较维持、复用、简化、删除等可行做法。写明收益、失败、调用方覆盖、时间、成本、回滚和能否定收益的观察。查看 `data.oracleItems` 和上次任务，跳过条件没变的旧方案。调研长期得不偿失时，在授权内降低触发频率或停止。保留质量检查。
4. 执行下文的方案审核与代码审查。只有 `APPROVE` 才能在原授权内实施。遇到 `NO_CHANGE`（退出码 1），停止当前方案。在原任务记下案例编号、原因和 `data.revisitWhen`。缩小方案、出现新证据或负责人明确接受这项成本后重新评审。不要重复抽取结论。
5. 核对交付提交。需要长期复查时，在提交说明最后一段给每个主题留一行可选的 Git 尾注，与共同作者尾注紧邻。写稳定的主题名、事件和可复查的观察。`add` 和 `remove` 表示承担或移除一项职责，`miss` 和 `verify` 表示预期落空或已验证。压缩合并时保留尾注，合入后再查默认分支。

~~~text
OwlGate-Outcome: plan-value verify 重放重复字段方案时停止且未发凭据。Oracle 协议改动后复测。
~~~

后续测量和无代码决定留在原任务或 PR，无需空提交。下次重跑同一检查，按最初预期决定保留、替换、撤销或淘汰。核算误停、负责人中断、总时间和用量时，计入 OwlGate 之外的调研。

负责人纠正方向时停止受影响的工作，暂停外部触发器，再次写入前重新核对授权。`owlgate pause` 阻止本机发起新的审核，无法取消运行中的执行者。换机后重新拉取 Git，从原任务恢复证据。本机审批和待确认记录不能迁移。缺少证据时标为未确认。参见[能力边界](../adr/0023-plan-value-and-outcomes.md)。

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

读取 `data.result`。遇到 `REVISE`，修改阻塞项后重新评审。遇到 `ASK_OWNER`（退出码 3），把 `data.askOwner` 里的编号选项给负责人看，把回答原话写进方案的 `## Owner decision` 章节，再运行一次 `owlgate oracle plan`。遇到 `CONFIRM`（退出码 3），说明方案已过 Oracle（`APPROVE`，或到轮数上限后把剩余阻塞项转为关注点），但负责人要求先确认：把方案和 `data.options` 给负责人看，等批准后再动手。遇到 `APPROVE`，带着仍需关注的问题进入开发。方案批准不代表代码通过审查。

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
