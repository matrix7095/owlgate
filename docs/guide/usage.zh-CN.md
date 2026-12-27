# OwlGate 使用指南

[English](./usage.md)

[README](../../README.zh-CN.md) 是概览，这里是细节：安装和接入、发起一次改进、日常使用、完整命令索引。如果你是 Agent，请直接读[Agent 如何使用 OwlGate](./agent-workflow.zh-CN.md)。

## 快速开始

需要 Node.js 24 或更高版本、Orca 1.4.292 或更高版本，以及一个可用的编程 Agent（`claude`、`codex`、`opencode`、`pi` 或 `antigravity`）。在 Orca 终端或聊天会话中打开你的仓库。

**已安装。** 运行 `owlgate version` 查看版本。`owlgate policy test --explain` 会显示当前改动命中哪条规则、可能由哪个模型审查。这只是预览，不会启动审查，也不会向代码平台写入状态。

**首次安装。** 装插件会同时装好 [Orca 侧栏](#orca-插件面板)，CLI 由侧栏的「安装 CLI」装好：

```sh
orca plugin install matrix7095/owlgate
```

**只装 CLI。** 从 [npm 安装](https://www.npmjs.com/package/owlgate)，再确认版本。想固定版本，就在 [GitHub 发布页](https://github.com/matrix7095/owlgate/releases/latest)挑一个：

```sh
npm install -g owlgate
owlgate version
```

**配置 Agent。** 每台机器做一次：在 Orca 侧栏的「设置 → 主机与系统 → Agent 接入」点「一键安装」，或运行下面的命令。检测到的每个 Agent 都会装上 OwlGate skill（给 Agent 的使用说明），新会话开始时会收到提醒：

```sh
owlgate guidance install
```

skill 随 CLI 自带（4.10 及以上版本），并跟着 CLI 更新。你手动改过的，或由其他工具管理的 skill 不会被改动。想用 skills CLI 管理，就先运行 `npx skills add matrix7095/owlgate --skill owlgate -g`。

然后在你的仓库里新开一个 Agent 会话，说「用 owlgate skill 把这个项目接入 OwlGate」。Agent 先只读检查项目，再和你一起起草项目定位，说明项目做什么、不做什么。你同意后，它才运行 `owlgate init`。步骤见[接入一个项目](./agent-workflow.zh-CN.md#接入一个项目)。

**手动运行命令。** 按需执行下面的命令。`owlgate init` 会安装推送前提醒，不生成策略文件，也不修改分支规则。如果仓库由别人负责，请先征得同意。

```bash
# 每个仓库初始化一次
owlgate init
owlgate doctor

# 开发时试跑当前改动
owlgate policy test

# 提交改动并确认工作区干净后，再发起审查
owlgate review
owlgate why HEAD
```

`BLOCK` 表示有必须修复的问题：修复、提交，再审一次。`PASS` 表示通过，请在[代码平台](./forges.md)上确认结果对应的是同一笔提交。必需检查和合并由代码平台控制。

在 GitHub 项目中，用 `owlgate doctor --json` 核对默认分支是否要求 `owlgate/review`。查看 `data.checks.reviewProtection`，本地钩子单独显示。OwlGate 不要求设置必需检查。无法完整读取分支规则时，命令会发出警告。[核对状态来源与发布流程](./forges.md#verify-the-default-branch)。

## 避免重复提醒

新用户无需配置。OwlGate 默认简短提醒方案和提交审查。操作手册按任务拆分，查询 Issue 或看到仓库链接无需读取手册。

如果 Codex 在这个仓库已经能读到两条规则，可以在本地声明覆盖范围。只声明已有规则的名称，规则正文留在原处。

```sh
git config --local owlgate.codex.instructions both
```

只覆盖方案时填 `plan`，只覆盖提交审查时填 `review`。本地值替代全局值，填 `none` 可恢复两条默认提醒。未知值也会显示两条。用 `git config --local --unset owlgate.codex.instructions` 恢复继承。仅当该客户端在所有项目都能读到这些规则时才用 `--global`。其他客户端把 `codex` 换成 `claude`、`agy`、`opencode` 或 `pi`。指令移除后请同步撤销声明，OwlGate 不读取个人记忆或猜测哪些指令已加载。

恢复有会话标识的对话时，已发送且未变的默认提醒会跳过。压缩或清空后重新判断。声明不影响缺少方案、未审查提交、方案证据、范围异常或人工确认提醒，也不改变任何审查结果。

## 升级配对主机的 CLI

在配对主机运行 `owlgate upgrade --check --json`。这条命令只检查版本。当 `data.updateAvailable` 为真且有 `data.commands.apply` 时，用户或获授权的 Agent 都可以执行以下命令。需要能访问 GitHub 的 GitHub CLI，且命令行管道须原样传递字节。

```sh
gh release download -R matrix7095/owlgate -p 'owlgate-*.mjs' -O - | owlgate upgrade --apply --json
owlgate version --json
```

GitHub CLI 下载文件。OwlGate 从 `matrix7095/owlgate` 的最新稳定版发布信息核对文件大小和 SHA-256 校验值。此校验信任 GitHub 发布者，不能证明 Orca 插件目录已审查该版本。替换后版本检查失败会恢复旧文件。查看 `data.updated`，再通过原启动脚本确认版本。同版本不会改写文件。

升级只替换配对主机的 CLI 文件，保留启动脚本、策略、提示词和桌面插件。手动重装插件附带的 CLI 可能覆盖新版本。旧版可能忽略 `--apply` 并返回成功。如果没有该命令，首次可用配对安装程序安装支持该选项的版本，或核对 SHA-256 后用[官方发布包](https://github.com/matrix7095/owlgate/releases/latest)替换一次配对主机的 CLI 文件。全局安装 npm 包可能不会改变原启动脚本指向的版本。

## 给 Agent 一个起点

在你的仓库里打开 Agent 会话，说下面任意一句。该运行哪些命令，[OwlGate Skill](../../skills/owlgate/SKILL.md) 会告诉它。

| 你想要 | 就说 |
| --- | --- |
| 接入一个项目 | 用 owlgate 技能为这个项目设置 OwlGate。 |
| 发起一次改进 | 用 OwlGate 改进这个项目，做到 PR 审查通过就停。 |
| 只预览，不做改动 | 用 `owlgate policy test --explain --json` 试跑当前改动。告诉我命中了哪条规则、谁会审查。试跑后停下。 |
| 每份方案都先过目 | 以后先出方案，等我确认再改。 |

最后一句会打开 `oracle.confirm_plans`。打开后，方案要等你确认才算数，打开之前 Oracle 已经批准的方案也一样。说“关掉计划确认”即可关闭。

开发 OwlGate 本身时，遵循 [AGENTS.md](https://github.com/matrix7095/owlgate/blob/main/AGENTS.md)。编写自动化工具时，读取 [JSON 协议与退出码](../protocol.md)。命令成功也包括跳过审查的情况，必须核对审查结论。

## 让改动符合项目定位

项目定位是一段简短说明：这个项目做什么、不做什么。确定之后，只有修改定位或调整 Agent 的自主范围时才需要你。你提出的需求和 Agent 提出的改进，按同一套标准判断。

**发起一次改进**：直接告诉 Agent，或者把[这张表格](./usage.zh-CN.md#给-agent-一个起点)里的那句话交给你现有的定时工具。OwlGate 不会自己发起。每次都走[同一套步骤](./agent-workflow.zh-CN.md#改进一个项目)，结论也可能是“不需要改动”。

**随时可以介入**：`owlgate pause` 停掉新的方案审核和代码审查，`owlgate resume` 恢复。已经在跑的会跑完。

- **定方向**：对 Agent 说「接入 OwlGate」。它和你一起起草根目录 `AGENTS.md` 的 `## Project Scope` 章节，你同意后提交。步骤见[接入一个项目](./agent-workflow.zh-CN.md#接入一个项目)。`owlgate doctor` 会报告定位状态，普通会话不会追问。
- **锁方向**：定位合入默认分支后，修改该章节或它链接的文件时，`owlgate review` 会停下，等负责人在对话里同意，推送检查也会提醒。Agent 把你的原话写进提交尾注 `OwlGate-Scope-Approved: <原话>`。之后再改，需要重新同意。
- **算职责**：内置准则 `owlgate/responsibility-ledger` 让方案审核、托管决策和代码审查核对这次改动新增或减少了哪些长期职责，以及现成工具是否已经承担。
- **问负责人**：方案会改变定位、新增职责、把成本转给用户、把握不足或碰到红线时，`owlgate oracle plan` 返回 `ASK_OWNER`（退出码 `3`），附带编号选项、利弊和推荐项。Agent 在原会话里问你，面板也会显示提问和选项：在选中的那项点「复制答复」，贴回原会话就行。不会自动放行。

参见[定位来源与限制](./agent-workflow.zh-CN.md#项目定位)和 [ADR-0018](../adr/0018-owner-questions.md)。

项目可以[指定必须有方案的路径](./agent-workflow.zh-CN.md#需要方案的路径)。先升级所有客户端，再启用这条可选规则。编程助手负责在相关提交中注明方案编号。

## 方案审核

方案是写代码之前的一份简短说明：要改什么、有哪些限制、怎样验证。审核方案的 Agent 叫 Oracle，它判断改动是否值得做。[示例方案](../../skills/owlgate/examples/plan.md)里有个容易漏掉的情况。切换主机后，上一台主机的请求才返回，怎样防止它覆盖当前面板？

在 Orca 里运行 `owlgate oracle plan <file> --json`。收到 `REVISE` 就修改阻塞项。收到 `NO_CHANGE` 就停手：这个方案不值得做，答复里写明理由和重新考虑的条件。收到 `ASK_OWNER` 就请负责人选一个选项。收到 `APPROVE` 后，带着仍需关注的问题开始实现。收到 `CONFIRM` 说明打开了方案确认，方案已通过 Oracle，先拿给负责人看，等确认后再动手。批准只针对方案。[查看方案意见](../media/plan-zh.png)。

![方案审核的五种答复。APPROVE 可以实现，REVISE 需要先修改方案，NO_CHANGE 不值得做，ASK_OWNER 需要负责人决定，CONFIRM 已通过并等待负责人确认。](../media/plan-results-zh.png)

## 代码审查

![PR #178 的真实案例。Claude 批准方案，Codex 拦下把 --skip false 当成跳过的提交，修复后复审通过。](../media/review-zh.gif)

**它在本仓库拦下的一个 bug。** 在 [PR #178](https://github.com/matrix7095/owlgate/pull/178) 里，Antigravity 改了 OwlGate 解析命令参数的方式。`--skip false` 本应表示不跳过审查，改动之后却和 `--skip` 一样跳过了。Codex 拦下提交，作者修好解析逻辑，Codex 复审通过后才合并。PR 正文记录了 `plan-91430eca` 和 `rev-8105e16b` 两个案例。作者所用的 Agent 和首轮拦截来自我们本地的审查记录。

作者往往难以发现自己代码里的问题，所以由另一个 Agent 审查。它叫 Reviewer，只读取已提交的改动。提交后确认工作区干净，再运行 `owlgate review --json`。如果有必须修复的问题，作者修复、提交，再审一次。推送前核对审查结论和提交编号。命令成功也包括跳过审查的情况。

后面的审查会看得更少。看多少由这个分支上一次的结果决定，JSON 结果的 `data.scope.kind` 会写明：

![同一个分支上运行四次。第一次看全部改动，结果是 BLOCK。修完再审，只看之前的阻塞项和新提交。通过后又有新改动，只看新增部分。同一笔提交再运行，不会开新的审查。](../media/review-scope-zh.png)

已经 `PASS` 还想重新完整审查时，加上 `--force`。

推送时，推送检查只提醒。没审查的提交照样推上去，每个分支提醒一次。它唯一拦下的，是编程助手强推 `main` 或 `master`：

![三次推送。已审查的提交照常推送。没审查的提交照样推送，附带提醒。编程助手强推 main 被拒绝。想强制审查，就在代码平台把 owlgate/review 设为必需检查。](../media/push-check-zh.png)

[查看复审结果](../media/fix-zh.png) · [设置平台必需检查](./forges.md)

## 智能托管

**别让一个小决定卡住一整晚。** 凌晨一点二十，Agent 遇到一个选择：复用现有函数，还是另写一个？如果你开启了托管，它可以请 Oracle 比较两种做法，选定后继续工作。高风险或依据不足的决定会留给你。

![夜间托管示例。用户给一个仓库开启 8 小时托管。遇到小选择时，Oracle 选择复用现有函数，Agent 继续写测试。](../media/delegation-zh.gif)

先用 `owlgate presence status` 查看托管状态。托管生效时，正在工作的助手通过 `owlgate oracle decide <file>` 提交至少两个可逆选项。只有收到 `DECIDE` 才按选择继续。托管只覆盖你授权的仓库和时长，到期自动停止。高风险或拿不准的决定仍由你确认。早上用 `owlgate report` 查看待处理事项。

[下载选项示例](../../skills/owlgate/examples/options.yaml) · [查看 8 小时托管设置](../media/lease-zh.png) · [托管指南](./overnight-autopilot.md)

## 哪些任务需要我？

打开**主机**页，按项目查看各工作区。下图中，一项正在审查，一项通过，只有一项需要人。等你处理的那项排在最上面，写明原因。点击**未通过**可以只看没通过的。

![Orca 主机页示例，三个工作区里只有一个需要人工处理。](../media/host-zh.png)

[查看筛选结果](../media/attention-zh.png) · [完整示例](./agent-workflow.zh-CN.md)

## 在 Orca 里分工协作

举个例子。你在 Antigravity 里用 Gemini 4 Carbon 起草方案，让 Claude 的 Fable 5.2 优先审方案，Codex 的 GPT-6.3-Astra 优先查代码。Orca 运行各个会话，OwlGate 根据策略、可用模型和剩余额度选人。默认优先选择不同模型家族。

<details>
<summary>查看示例配置和真实开发案例</summary>

![分工示例。Antigravity 起草，Claude 审方案，Codex 查提交。](../media/model-routing-zh.png)

[查看策略页示例](../media/policy-zh.png)。作者由你在 Orca 中选择，面板配置 Oracle 和 Reviewer。

[PR #236](https://github.com/matrix7095/owlgate/pull/236) 用的是另一种组合。本地审查记录显示，Claude Opus 审核方案，Codex 实现，Gemini 4 Carbon 审查提交。GitHub 上可以核对平台检查和合并结果。[查看案例](./agent-workflow.zh-CN.md#一次真实的开发记录)。

</details>

## 命令索引

<details>
<summary>命令、参数和退出码</summary>

用 `owlgate --help`、`owlgate <command> --help` 或 `owlgate <command> <subcommand> --help` 查看结构化参数与示例，不会执行命令；输错命令、子命令或参数时会给出相近拼写提示（`Did you mean ...?`）。用 `owlgate --version` 查看版本。

| 命令 | 说明 |
|---|---|
| `owlgate init` | 安装 `pre-push` 提醒，报告项目定位状态 |
| `owlgate doctor` | 检查 Orca 版本、`ORCA_TERMINAL_HANDLE` / `ORCA_AGENT_SESSION_ID`、可用模型、候选表、平台权限、钩子和项目定位。不改动项目 |
| `owlgate review --sync-only [--base <ref>] [--pr <n>]` | 只补发当前干净工作区、相同提交和基线的有效 PASS，不启动评审。 |
| `owlgate review [--base <ref>] [--pr <n\|url>] [--force] [--timeout <min>] [--json]` | 在当前 worktree 派发 Reviewer 审查并写 `owlgate/review` 提交状态 |
| `owlgate review --skip --reason <text>` | 仅经用户明确授权时跳过当前提交的审查（写 `success` 且描述前缀为 `User skipped:`，决策表记 `skipped`） |
| `owlgate oracle plan <file> [--note <rationale>] [--force]` | 编码前方案评审（`APPROVE` / `REVISE` / `NO_CHANGE` / `ASK_OWNER` / `CONFIRM`），记录方案哈希并在审查时附给 Reviewer |
| `owlgate oracle decide <file>` | 托管期间比较可逆选项，给出 `DECIDE` 或转交人工。 |
| `owlgate oracle arbitrate <case_id>` | 对 `BLOCK` 逐条裁决 `upheld` / `overruled`，全部撤销后将 `owlgate/review` 改为 `success` |
| `owlgate dispute <case_id> <finding_id> --reason <text> [--arbitrate]` | 记录申辩；审查会话活着时转发给 Reviewer，达阈值或指定 `--arbitrate` 时进入 Oracle 仲裁 |
| `owlgate policy test [--event <e>] [--stage <review\|plan\|decide>] [--paths <p1,p2>] [--explain] [--json]` | 用当前改动试跑策略、模型选型与准则前置扫描，不派活、不写状态 |
| `owlgate why <sha\|case_id>` | 说明命中的规则、选中的模型与是否同家族降级，并列出等负责人回答的问题（也可接管道 `policy test --json \| owlgate why`） |
| `owlgate status [--all] [--short] [--attention] [--limit <N\|all>] [--compact] [--include-policy] [--repo-root <dir>] [--json]` | 列出各分支审查状态与近期 Oracle 记录 |
| `owlgate report [--since <iso> \| --days <n>] [--project] [--repo-root <dir>] [--usage] [--json]` | 周期/晨间简报或 30 天项目质量汇总（首过率、高频热点文件与准则申辩撤销统计） |
| `owlgate presence status\|resting\|online\|revoke\|test-script` | 查看托管状态、授予/撤销带时效的托管租约，或测试自定义在线探测脚本 |
| `owlgate decide-review <case_id>` | 审阅托管决定。运行 `owlgate decide-review --help` 查看操作。 |
| `owlgate pause` / `owlgate resume` | 暂停或恢复新派活 |
| `owlgate check-push --stdin` | 本地 `pre-push` 钩子入口，只提醒未审查的提交，退出码为 0；已通过的提交推送到 `origin` 后自动补发状态 |
| `owlgate config show\|set\|unset\|promote\|path\|rubric-init` | 查看或修改全局与仓库两层策略配置，或生成仓库自定义准则模板 |
| `owlgate guidance install\|uninstall\|on\|off\|status` | 为各 Agent 安装 OwlGate skill 和不拦截操作的会话提醒（支持 `claude`、`antigravity` / `agy`、`codex`、`opencode`、`pi`） |
| `owlgate badge status\|on\|off\|style\|set` | 配置 Orca worktree 实时状态角标（`emoji` / `minimal` / `text`） |
| `owlgate quotas [--json]` | 查询 Orca 托管各 Agent 账号的实时订阅配额（`orca account list --json`） |
| `owlgate remind` | 实验性非阻塞 Agent 钩子入口，用于按需发出 Oracle/Reviewer 提醒 |
| `owlgate upgrade [--check] [--version <x.y.z>]` 或 `owlgate upgrade --apply` | 检查版本，或从标准输入校验并安装配对主机 CLI 的最新稳定版 |
| `owlgate version` | 输出版本与协议范围 |

### 统一退出码

`0` 成功 · `1` BLOCK、REVISE 或 NO_CHANGE · `2` 前置条件不满足 · `3` 需人工处理 · `4` 无可用模型 · `5` 审查期间工作区或 HEAD 被篡改 · `10` 内部错误。

`owlgate status --repo-root <path>` 在仓库无效时返回错误。指定 `--all` 时仍返回主机汇总并提示路径无效。Git 无法确定比较基点时，命令行省略改动统计并说明原因。

</details>

<details>
<summary>审查进度、策略试跑与故障处理</summary>

### 实时进度、前置校验和失败后的操作

在交互终端中，`owlgate review` 与 `owlgate oracle`（`plan`、`decide`、`arbitrate`）都会向标准错误流输出阶段进度（轮次/阶段、模型、派发、校验与发布），并在等待期间约每 30 秒刷新一次耗时与剩余时间。重定向输出或错误流，或指定 `--json` 时，不显示进度。

`review` 与 `oracle` 会在打开 SQLite 或探测模型前先做前置条件快速失败校验（如 `--timeout`、输入文件缺失、非 Git 仓库时的 `NOT_A_GIT_REPO` 与 `--repo-root <dir>` 提示，以及缺少 Orca 上下文时的 `NO_ORCA_TERMINAL`；但已通过或可沿用结果的 `review` 状态同步仍可在 Orca 终端外执行）。失败时先按提示排查；脚本可以读取 `error.details.recovery` 和可选的 `error.next_command`。审查结论为阻塞时，查看 `data.recovery` 和 `data.findings`。人工跳过命令单独放在文本末行、`error.details.skipCommand` 或 `data.skipCommand` 中。

- 只有获得明确授权，才可以执行下面的命令。
  ```bash
  owlgate review --skip --reason "<原因>"
  ```
- `.owlgate/policy.yaml` 写错时，钩子与 `check-push` **不会**阻断 `git push`，只发通知提醒修复配置。

用 `owlgate why HEAD` 或提交号查询审查时，`status` 和 `action` 表示该轮结论。例如旧提交为 `block`，当前任务的 `caseStatus` 为 `pass`。缺少结论时显示 `unknown`。跳过审查时，`policySkip` 标明是否由策略跳过。用任务编号查询当前状态。查不到记录时，检查 `source` 是否为策略试跑。

### 审查前试跑

运行 `owlgate policy test --explain`，查看比较范围、风险、命中规则、候选模型、可用额度和准则预计消耗。指定 `--json` 时查看 `data.explanation`、`quota` 和 `oracleQuota`。决策摘要与 `owlgate why` 共用同一套说明。只给出路径时，实际改动行数未知。试跑不会派发审查，也不会预判会话复用。

审查结果中的 `data.scope` 说明实际范围和依据。复审检查原有阻塞项和新增改动。上轮通过后，增量审查只看后续改动。同一提交、经核对内容一致的同步提交、测试或文档纯追加冲突、仅命中路径跳过规则的增量以及已并入主干的空差异都可以沿用通过结果，并折叠到原审查单中。通过 `review.max_concurrent_per_agent`（默认 `2`）可以限制跨工作树单代理并发，通过受 L2 保护的 `review.generated_paths` 可以声明仓库级生成目录。`reusedSession` 单独表示是否复用审查终端。

</details>

<details>
<summary>阅读晨报与查找待处理记录</summary>

### 阅读晨报

晨报统计起始时刻以来更新的所有任务和创建的托管决定。方案覆盖率只计入审查开始时有批准依据的方案。`reviews.unconfirmed` 是 `withoutApprovedPlan` 中缺少证据的数量，明细见 `planCoverage[].unconfirmed`。

`owlgate report` 先列出需要处理的任务和待确认的托管决定。时间范围分别按任务更新时间、轮次开始时间和决定创建时间计算。反复拦截的任务可以在后续通过。派发轮数按台账中的审查轮次统计，同一轮重试只算一次。会话复用次数根据相邻轮次的会话编号或终端推断。沿用通过结果不计入派发次数。模型耗时只统计可测量的轮次。裁决撤销占比反映历史记录，不能直接当作真实误报率。

`owlgate report --usage` 从本机会话记录估算整个会话的消耗，可能包含时间范围外的活动。无法匹配的会话和缺少模型名称或使用过多个模型的会话不计入估算。缺少数据时显示未知。默认晨报只读取台账。

### 查找待处理记录

运行 `owlgate status --short`，按工作树查看最近 100 条任务记录。运行 `owlgate status --all --attention`，只看被拦截、出错、工作树发生意外变更或需要人工处理的记录。用 `owlgate why <case_id>` 查看原因。在交互式终端中查询指定任务时，还可以看到未解决的阻断项和可用的文件位置。

最近一轮结束且有 Orca 派发编号时，`owlgate why <case_id>` 提供只读回看命令。JSON 输出中的字段是 `data.workerReadCommand`。在原主机的 Orca 终端执行该命令，可以查看最多 40 行记录，过程不会重启 Agent。输出可能含有私人信息。Orca 没有留存输出时，仍可以查看 OwlGate 记录的结论。回看内容不能作为批准依据。

默认读取最近 100 条记录。加 `--limit 500` 可扩大范围。运行 `owlgate status --all --attention --limit all` 可检查本机所有仓库的完整历史。完整查询会使用更多时间和内存。每个工作树仍显示一条结果。多个活跃请求的状态相同时，优先显示最近更新的请求。JSON 的 `limit` 为正整数或 `"all"`，`hasMore` 表示是否省略了更早的记录。

两种视图都只读。查询会跳过工作区图标同步、策略脚本、模型发现、会话扫描、差异统计和 30 天报告。仓库外运行时需加 `--all`。显式指定无效的 `--repo-root` 会报错。加 `--json` 可获取结构化结果。需要 `--compact` 或 `--include-policy` 时使用原来的状态查询。记录反映历史结果。推送时仍会检查实际提交。

侧栏的项目和主机列表也可筛选「未通过」。顶部统计始终覆盖完整范围。进入工作树后可以返回原筛选列表。

</details>

<details>
<summary>Oracle、Reviewer 与自定义准则</summary>

### 两个角色

| 角色 | 职责 | 选模型策略 | 会话方式 |
|---|---|---|---|
| **Oracle** | 编码前方案评审（`oracle plan`）、托管期间的 L1 决策（`oracle decide`）、争议与连阻仲裁（`oracle arbitrate`） | `roles.oracle` 候选表第一个可用模型，按 `cross_family.oracle`（默认 `prefer_cross`、默认 `xhigh`）与配额下限筛选 | 一问一会话 |
| **Reviewer** | 审查当前 worktree 的 `base..head` 提交 diff（`owlgate review`） | `roles.reviewer` 候选表，按 `cross_family.reviewer`（默认 `prefer_cross`）与配额下限筛选 | 每轮结束（`PASS` 或 `BLOCK`）即释放并关 tab；下一轮用复审上下文新开审查。仅审查方提问时保留 |

### 可组合准则（Rubrics）

无需修改核心提示词模板，即可按角色挂接工程审查与方案准则：

- **三层命名空间**：官方内置 `owlgate/*`（`policy/rubrics/*.md`）、个人全局 `user/*`（`~/.config/owlgate/rubrics/*.md` 或 `%APPDATA%\owlgate\rubrics\*.md`）、仓库自定义 `repo/*`（`.owlgate/rubrics/*.md`）。
- **五条内置准则**（默认以 `advisory` 仅提醒模式启用，严重度确定性封顶低于 `blocker`）：`owlgate/reviewer-lean-diff`、`owlgate/reviewer-new-comments`、`owlgate/oracle-plan-sharpen`、`owlgate/oracle-decide-premortem` 与 `owlgate/responsibility-ledger`。
- **零 token 前置扫描与单阶段预算**：声明式前置扫描（`diff_new_comments`、`missing_companion_path`、`min_added_lines`）在派发前跳过无关准则；超出 `rubrics.max_tokens_per_stage`（默认 `800`）时确定性裁剪 `advisory` 准则，始终保留 `blocking` 准则。
- **防自审绕过（`INV-18`）**：执行 `review` 与 `oracle` 时，`repo/*` 准则严格从受信任的 `base_sha` git 引用读取（`owlgate policy test` 试跑时读取本地工作区准则供预览），任何修改 `.owlgate/rubrics/**` 或放宽 `blocking` 准则的改动都会触发确定性 L2 人工升级。

</details>

## Orca 插件面板

在目标主机运行 `orca plugin install matrix7095/owlgate`。Orca 会显示插件来源、权限和指纹。核对后再决定是否授权插件运行。单独安装 CLI 不会安装面板。

在 Orca 中按 `Mod+Alt+G` 打开 OwlGate。用 **worktree** 查看当前问题，用**项目**比较不同分支，用**主机**查看跨仓库的待处理事项。

<details>
<summary>查看时间线与配置审查策略</summary>

侧栏面板（`src/apps/plugin/panel.tsx`）采用跟随 Orca 当前 worktree 的时间线检查器设计，不重复渲染对话内容，并内置编译期中英文双语界面（自动跟随 Orca 语言或手动切换）：

- **时间线主视图（3 个范围：`Worktree` / `项目` / `主机`）**：
  - **审查诊断**。点击底栏的「诊断」，查看当前工作树、项目或主机在今日、近 24 小时或近 7 天的汇总。可预览后复制，也可选一轮查看详情。配对主机只统计可见时间线。在源机上，能唯一匹配的 Codex 和 Antigravity 轮次可显示部分工具事件和请求用量。参数相同不代表浪费了 Token。工具状态片段需单独选中并确认。面板不会自动发送内容。
  - **同步时间与下一步**。远程工作区显示上次同步时间，保存设置不会改变这个时间。最新步骤需要人工处理时，面板会给出下一步。审查员提问时，「打开终端」只尝试定位已有终端，不会重启 Agent。缺少原因的旧记录显示通用提示。
  - **Worktree**：按时间倒序串联 Oracle 方案评审、Reviewer 多轮审查、发现/修复的问题、争议仲裁、模型、耗时与 `totalTokens`。点击步骤原地展开修复验收标准、证据、复现命令与遗留阻塞项，在阻塞或需人工步骤下提供可复制的 `owlgate why` 排查命令，并支持直接跳转终端/恢复会话（`agent.resume`）与定位源码文件（`editor.open`）；空工作区支持按当前改动事件驱动预览门禁结果。
  - **项目 / 主机**：汇总当前仓库下多个 worktree 或当前主机上全部仓库的门禁状态，并在「项目」视图提供可折叠的**近 30 天**审查质量汇总（审查总数、首过率、平均轮次、中位单轮耗时、多轮阻塞项、高频热点文件与准则命中/撤销统计）。
  - **顶栏、状态栏与底栏控制**：切换本机与已配对的 Orca 远程环境（`env:<name>`）、通过 Orca 状态栏或快捷键 `Mod+Alt+G` 开关侧栏、开始或结束限时**托管**、暂停或继续审查，以及打开「设置」；持久状态提示（离线、CLI 缺失/过期、策略错误）与单行操作回执分层展示。
- **设置视图（2 个子页签）**：
  - **策略**：编辑全局与仓库两层策略（跨家族规则、Oracle / Reviewer 候选链与思考强度、模型目录失败时的缓存兜底与登录续期/未登录提示、轮数与 token 上限），配合行内字段校验与底部固定保存/放弃栏，保存失败时修改保留可再存一次，清除仓库覆盖后可以撤销；管理可组合**准则**（`owlgate/*`、`user/*`、`repo/*` 执法级别、单阶段预算与本地模板新建）、设置各 Agent **额度保底**（`quotas`）、配置**托管**静默时段（含 IANA 时区）与自定义探测脚本、执行「试跑当前改动」（`policy test`），并将配置保存到本机或配对主机。
  - **主机与系统**：管理 **Agent 接入**（每个 Agent 的 OwlGate skill 和会话提醒，`guidance`）、开关 **worktree 实时状态角标**（`badge`）、切换面板语言（自动 / English / 简体中文）、查看插件与 CLI 版本、在本机或配对主机安装/重装内置 CLI（自动清理闲置的辅助同步/模型/安装终端标签）、只读检查 GitHub 新版本标签，以及查看/复制/导出/清空脱敏排查日志。

</details>

<details>
<summary>配对主机、写入的文件与卸载说明</summary>

### 配对主机执行与插件目录外写入说明

- **配对主机终端执行**：切换到配对环境（`env:<name>`）时，插件会在该主机临时打开 Orca 终端（`orca terminal create` / `read` / `close`）执行 `owlgate ... --json` 以读取状态、试跑策略、保存 `.owlgate/policy.yaml` 或切换 `presence` / `pause`（配对远端需运行匹配当前协议的 CLI，旧版本将提示一键同步升级）。点击「安装 / 重装 CLI」时，插件直接将当前插件包内已经审核的 CLI、策略、内置准则与提示词文件经该终端流式同步到远端，并在临时 staging 目录校验 SHA-256 后再原子替换，**不会**在运行时从 GitHub 下载可执行代码。
- **插件目录外写入的 PATH shim 与状态文件**：
  - **本机 Linux / macOS**：
    - `~/.local/bin/owlgate`：带 `# owlgate-plugin-shim` 标记的 PATH shim，指向插件内置 `bin/owlgate.mjs`；若目标路径已存在无该标记的文件或符号链接，绝不覆盖。
    - `~/.local/state/owlgate/`：本机 SQLite 状态库（`owlgate.v1.sqlite`）与导出的排查日志（`logs/owlgate-diag-*.log`）。
  - **本机 Windows**：
    - `%LOCALAPPDATA%\owlgate\owlgate.cmd`：带 `rem owlgate-plugin-shim` 标记的 PATH shim；若已存在无标记的脚本或符号链接，绝不覆盖。
    - `%USERPROFILE%\.local\state\owlgate\`：本机 SQLite 状态库与导出的排查日志。
  - **配对远端 Linux / macOS**（仅在手动触发远端安装/同步 CLI 时写入）：
    - `~/.local/share/owlgate/`：同步的插件内置 CLI（`bin/`）、默认策略与内置准则（`policy/`、`policy/rubrics/`）及提示词模板（`prompts/`）。
    - `~/.local/bin/owlgate`：带 `# owlgate-plugin-shim` 标记的 PATH shim（保留已存在的非插件管理文件或符号链接）。
  - **配对远端 Windows**（仅在手动触发远端安装/同步 CLI 时写入）：
    - `%LOCALAPPDATA%\owlgate\`：同步的插件内置 CLI（`bin/`）、默认策略与内置准则（`policy/`、`policy/rubrics/`）、提示词模板（`prompts/`）及带标记保护的 `owlgate.cmd`。
  - **Agent skill 副本**（仅在「Agent 接入」点安装或运行 `owlgate guidance install` 时，写入所选主机）：
    - `~/.claude/skills/owlgate/`（以及其他正在使用的 Claude 配置目录）、`~/.agents/skills/owlgate/`（Codex、OpenCode、Pi 共用）和 `~/.gemini/config/skills/owlgate/`（Antigravity）。每份副本带 `.owlgate-managed.json`。OwlGate 只更新或删除自己安装且未被修改的副本，不碰符号链接和其他工具管理的副本。
  - **仓库级文件**（仅在执行 `owlgate init`、新建仓库准则模板或保存策略时写入）：
    - 保存仓库设置时写入的 `.owlgate/policy.yaml`、可选自定义准则 `.owlgate/rubrics/*.md`，以及 `owlgate init` 写入的 `.git/hooks/pre-push`（若仓库使用 Lefthook，则在 `lefthook.yml` 的 `pre-push:` 下追加 `owlgate` 条目 `run: owlgate check-push --stdin`）。

### 卸载与清理

1. 在每台主机的「Agent 接入」点「全部移除」，或运行 `owlgate guidance uninstall`，移除会话提醒和 OwlGate 安装的 skill 副本。然后在 Orca 中卸载插件（执行 `orca plugin uninstall owlgate` 或在插件管理界面卸载）。
2. 在本机（以及曾通过面板安装过 CLI 的配对远端主机）仅清理校验过归属标记的普通文件 PATH shim、OwlGate 同步子目录与可选状态目录（绝不删除符号链接或非插件管理的文件）：

**Linux / macOS**：

```bash
# 1. 仅当 ~/.local/bin/owlgate 是普通文件（非符号链接）且包含归属标记行时才删除
if [ -f ~/.local/bin/owlgate ] && [ ! -L ~/.local/bin/owlgate ] && grep -Fxq '# owlgate-plugin-shim' ~/.local/bin/owlgate; then
  rm -f ~/.local/bin/owlgate
fi
# 2. 仅删除 OwlGate 同步的清单文件（不跟随符号链接、不删除用户自建文件），目录为空时再删除空目录
for rel in \
  bin/owlgate.mjs bin/owlgate.bundle.mjs \
  policy/default.yaml policy/l2-rules.yaml \
  policy/rubrics/reviewer-lean-diff.md policy/rubrics/reviewer-new-comments.md \
  policy/rubrics/oracle-plan-sharpen.md policy/rubrics/oracle-decide-premortem.md \
  policy/rubrics/responsibility-ledger.md \
  prompts/reviewer.md prompts/oracle-plan.md prompts/oracle-decide.md prompts/oracle-arbitrate.md; do
  sub="${rel%%/*}"
  p="$HOME/.local/share/owlgate/$rel"
  parent="$(dirname "$p")"
  if [ ! -L "$HOME/.local/share/owlgate" ] && [ ! -L "$HOME/.local/share/owlgate/$sub" ] && [ ! -L "$parent" ] && [ -f "$p" ] && [ ! -L "$p" ]; then
    rm -f "$p"
  fi
done
rmdir ~/.local/share/owlgate/bin ~/.local/share/owlgate/policy/rubrics ~/.local/share/owlgate/policy ~/.local/share/owlgate/prompts ~/.local/share/owlgate 2>/dev/null || true
```

**Windows（PowerShell）**：

```powershell
$ogDir = Join-Path $env:LOCALAPPDATA "owlgate"
# 1. 仅当 owlgate.cmd 是普通文件（非符号链接）且包含完整标记行 rem owlgate-plugin-shim 时才删除
$shim = Join-Path $ogDir "owlgate.cmd"
if (Test-Path -LiteralPath $shim -PathType Leaf) {
  $item = Get-Item -LiteralPath $shim -Force
  if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    if ((Get-Content -LiteralPath $shim) -contains 'rem owlgate-plugin-shim') {
      Remove-Item -LiteralPath $shim -Force
    }
  }
}
# 2. 仅删除 OwlGate 同步的清单文件（不跟随符号链接、不删除用户自建文件），目录为空时再删除空目录
$manifestFiles = @(
  'bin\owlgate.mjs', 'bin\owlgate.bundle.mjs',
  'policy\default.yaml', 'policy\l2-rules.yaml',
  'policy\rubrics\reviewer-lean-diff.md', 'policy\rubrics\reviewer-new-comments.md',
  'policy\rubrics\oracle-plan-sharpen.md', 'policy\rubrics\oracle-decide-premortem.md',
  'policy\rubrics\responsibility-ledger.md',
  'prompts\reviewer.md', 'prompts\oracle-plan.md', 'prompts\oracle-decide.md', 'prompts\oracle-arbitrate.md'
)
if ((Test-Path -LiteralPath $ogDir -PathType Container) -and -not ((Get-Item -LiteralPath $ogDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
  foreach ($rel in $manifestFiles) {
    $subDir = Join-Path $ogDir ($rel.Split('\')[0])
    $p = Join-Path $ogDir $rel
    $parentDir = Split-Path -Parent $p
    if ((Test-Path -LiteralPath $subDir -PathType Container) -and -not ((Get-Item -LiteralPath $subDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -and (Test-Path -LiteralPath $parentDir -PathType Container) -and -not ((Get-Item -LiteralPath $parentDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      if (Test-Path -LiteralPath $p -PathType Leaf) {
        $f = Get-Item -LiteralPath $p -Force
        if (-not ($f.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
          Remove-Item -LiteralPath $p -Force
        }
      }
    }
  }
  foreach ($dir in (Join-Path $ogDir 'bin'), (Join-Path $ogDir 'policy\rubrics'), (Join-Path $ogDir 'policy'), (Join-Path $ogDir 'prompts'), $ogDir) {
    if ((Test-Path -LiteralPath $dir -PathType Container) -and -not ((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      if (-not (Get-ChildItem -LiteralPath $dir -Force)) { Remove-Item -LiteralPath $dir -Force }
    }
  }
}
```

**可选——删除本地审查状态库与导出的排查日志**（仅在确认不再保留历史记录时手动执行）：

```bash
# Linux / macOS
rm -rf ~/.local/state/owlgate
```

```powershell
# Windows (PowerShell)
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue "$env:USERPROFILE\.local\state\owlgate"
```

3. 在曾运行过 `owlgate init` 的仓库中，可按需删除 `.owlgate/policy.yaml` 并清理钩子与分支保护：
   - 若仓库使用 **Lefthook**（`lefthook.yml`），请仅移除 `pre-push:` 下的 `owlgate`（`run: owlgate check-push --stdin`）条目并保留其他钩子（按需重新执行 `lefthook install`）。
   - 否则，仅当 `.git/hooks/pre-push` 调用 `owlgate check-push` 时将其删除（若与其他钩子共用，仅删去 `owlgate` 对应行）。
   - 若该仓库将彻底停用 OwlGate 且 `owlgate/review` 是默认分支的必需状态检查，请在代码平台（GitHub / GitLab / Gitea）的分支保护设置中移除 `owlgate/review`，避免后续 PR 因等待已停用的状态检查而无法合入。

</details>

## 文档索引

- [Agent 如何使用 OwlGate](./agent-workflow.zh-CN.md)
- [架构与代码导航](../../ARCHITECTURE.md)
- [品牌与文档规范](../design/identity.md)
- [快速上手](./getting-started.md)
- [代码平台集成（GitHub / GitLab / Gitea / generic-git）](./forges.md)
- [夜间托管与晨报](./overnight-autopilot.md)
- [架构分层与策略扩展](./extending.md)
- [协议、Schema 与数据存储](../protocol.md)
- [ADR-0003：Oracle + Reviewer 策略层重构](../adr/0003-oracle-reviewer-policy-layer.md)
- [ADR-0010：可组合准则（Rubrics）](../adr/0010-composable-rubrics.md)
- [ADR-0012：移除旧兼容层与架构简化](../adr/0012-drop-legacy-compat-and-simplify-architecture.md)
- [ADR-0014：多工作树复审优化与并发控制](../adr/0014-multi-worktree-rereview-and-concurrency.md)
- [README 与插件展示资源维护手册](./maintaining-showcase.md)
