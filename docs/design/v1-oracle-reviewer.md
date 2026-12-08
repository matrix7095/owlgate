# owlgate v1：Oracle + Reviewer 策略层重构

- 状态：待实施
- 日期：2026-12-07
- 目标版本：`1.0.0`（破坏性变更）
- 读者：负责实施的编码 Agent。完成后由设计方按第 16 节逐条验收。

---

## 1. 一句话定位

owlgate 是 Orca 插件。它只决定三件事：**什么时候审、派哪个角色、用哪个 Agent 和模型**，并让 Reviewer 的结论能拦住合入。

派活、传话、会话、历史、worktree、模型列表都交给 Orca。拦截合入交给代码平台的必需状态检查。owlgate 不再自己起进程、管隔离环境、签名或保存对话记录。

## 2. 两个角色

| | Oracle | Reviewer |
|---|---|---|
| 职责 | 审方案、做复杂判断、仲裁争议 | 检查某个 commit 的代码改动 |
| 触发 | 开工前方案审查；托管期间的 L1 分叉；Reviewer 与作者僵持 | 推送、开 PR、合入前 |
| 模型取向 | **最强**：推理深、视野广，默认 `xhigh` | **最严谨**：逐条按指令检查，不放过、不臆测 |
| 家族约束 | 不考虑家族，强度优先 | 由配置 `reviewer_family` 决定，默认优先跨家族，找不到时用同家族并注明 |
| 输入 | 方案文档或选项列表 + 相关上下文 | `base..head` 改动 + 已批准方案（如有）+ 上一轮问题清单 |
| 输出 | `APPROVE` / `REVISE` / `DECIDE <option_id>` / `ESCALATE_HUMAN` | `PASS` / `BLOCK` |
| 会话 | 一个问题一个会话，可追问 | 一个分支一个会话，复审优先派回原会话 |
| 效力 | 软：记入决策表，Reviewer 审代码时对照 | 默认拦截：写平台状态 `owlgate/review`，分支保护设为必需；用户可随时 `--skip` 放行，`enforce: false` 时只提醒 |

角色关系：

1. 方案先过 Oracle，再写代码。Reviewer 拿到已批准方案，检查实现是否偏离。
2. Reviewer 连续驳回达到阈值，或作者对某条问题提出申辩，交 Oracle 逐条仲裁。被裁定不成立的问题从清单中撤销。
3. 命中 L2 红线（生产金融写入、生产破坏性变更、权限或安全降级、未授权对外发送、纯产品偏好），两个角色都不处理，直接交给人。

现有代码里的 `arbitrator` 角色并入 Oracle，不再单独存在。

## 3. 设计原则

1. **Orca 优先。** Orca 已有的能力一律调用，不自己实现。新增功能前先查 `orca agent-context` 和插件宿主 API（第 6 节）。
2. **策略是纯函数。** 输入事件和改动特征，输出一个决定。不读写外部状态，便于表驱动测试。
3. **事后核验，不做事前隔离。** 审查员加载用户的全部个人规则。审查前后各检查一次工作区，不一致就作废这一轮。
4. **Orca 访问收口在一个端口。** 所有 `orca` CLI 和宿主 API 调用都经过 `OrcaPort` 接口，测试用假实现。
5. **辅助，不卡死。** owlgate 是辅助工具，最终决定权在用户。任何拦截都必须给出一条用户可以执行的放行路径（`owlgate review --skip`）。找不到理想模型时降级并注明，不报错停住。

## 4. 不做的事（非目标）

- 不隔离 HOME、不做环境变量白名单、不做沙箱。
- 不签名，不发防伪 tag，不做三级服务端防御探测。
- 不接管合并。合并由平台完成，owlgate 只写状态。
- 不保存、不渲染对话内容。对话回看由 Orca「代理会话历史」负责。
- 不自动给模型排名。「最强」「最严谨」由用户在候选表里排顺序。
- 不支持没有必需状态检查的纯 git 远端做硬拦截，只做 `pre-push` 提醒。

## 5. 总体架构

```
触发 ─────────> 策略 ─────────> 执行 ─────────> 生效
Orca 钩子/git    owlgate 内核     Orca orchestration   平台 commit status
pre-push/CLI     (纯函数)         (worker-start ...)   + 分支保护
                    │
                    └── 决策表 SQLite（只存策略需要的数据）
```

### 5.1 目录结构（目标）

```
src/
  kernel/
    policy.ts          # 策略引擎：匹配规则、选模型（纯函数）
    roles.ts           # Oracle / Reviewer 的提示词组装与结论格式
    review-loop.ts     # Reviewer 多轮状态机（纯函数，输入当前状态和事件，输出下一步）
    model-family.ts    # 保留现有实现
    risk.ts            # L0/L1/L2 分级（由现有 classify.ts 改写）
  ports/
    orca.ts            # OrcaPort 接口
    forge.ts           # ForgePort 接口：setCommitStatus / getCommitStatus / requireStatus
    store.ts           # StorePort 接口：决策表读写
  adapters/
    orca-cli/          # OrcaPort 的 CLI 实现
    forge/{github,gitlab,gitea,generic-git}/   # 保留现有 HTTP 客户端，只留状态相关方法
    git/               # 保留 runGit 等基础函数
    sqlite/            # StorePort 实现
  apps/
    cli/               # 第 9 节的命令
    plugin/            # 钩子、事件、面板
policy/
  default.yaml         # 内置默认策略
  l2-rules.yaml        # 保留
```

`tools/arch-check.ts` 的分层规则同步更新：`kernel` 不得依赖 `adapters` 和 `apps`；`adapters` 只能依赖 `ports` 和 `kernel` 的类型。

## 6. Orca 能力对照

实施时只用下表的能力。标「未验证」的，必须先在第 15 节阶段 0 实测。

### 6.1 CLI（Orca 1.4.292）

| 用途 | 命令 | 状态 |
|---|---|---|
| 派审查员到当前 worktree | `orca orchestration worker-start --worktree current --agent <a> --model <m> --effort <e> --spec-file <path> [--run <id>] [--retry-request <uuid>] --json` | 未验证（`orca-routing` 在用） |
| 复审派回原终端 | `orca orchestration worker-start --terminal <handle> --task <id> --retry-of <dispatch>` 或 `--spec-file` | 未验证 |
| 读 worker 状态和结果 | `orca orchestration worker-read --dispatch <id> --json` | 未验证（`orca-routing` 在用） |
| 审查员交卷 | 审查员执行 `orca orchestration send --type worker_done --outcome succeeded\|failed ...` | 未验证（`orca-routing` 的提示词在用） |
| 审查员追问 | 审查员执行 `orca orchestration ask --question ...` | 未验证 |
| 申辩转给审查员 | `orca orchestration send --to <handle> --type handoff --body-file -` | 未验证（`lark-bridge` 在用） |
| 可用 Agent 和模型 | `orca agent installed --json`、`orca agent models --json` | 已有代码在用 |
| 作者是谁 | `orca agent list --worktree current --json`（字段 `agent`） | 已验证 |
| 判断会话结束 | `orca agent list` 的 `state: done` | 已验证 |
| 关闭审查 tab | `orca terminal close --terminal <handle> --tab` | 已验证 |

已验证的问题：`orca worktree create --agent ...` 一步完成会返回 `agent_session_operation_unknown`。需要新 worktree 时分两步：先 `worktree create`，再 `agent launch`。v1 默认在当前 worktree 审查，不建新 worktree。

### 6.2 插件宿主 API（`orca.host.call`，在 orcad 1.4.292 中确认存在）

| 方法 | 用途 | 所需权限 |
|---|---|---|
| `agent.listSessions` | 会话列表：`sessionId`、`agent`、`workspaceId`、`branch`、`messageCount`、`totalTokens`、`running` | `history:read` |
| `agent.resume` | 按 `sessionId` 在 worktree 里恢复一个已结束的会话 | `agent:launch` |
| `terminal.focus` | 跳到正在运行的终端（仅桌面端） | `workspace:write` |
| `workspace.open` | 跳到 worktree | `workspace:write` |
| `notifications.show`、`statusBar.update` | 通知和状态栏 | 现有代码在用 |

注意：宿主的 `terminal.close` 只能关闭插件自己开的终端，或当前聚焦 worktree 里的终端。审查员由 CLI 派出，所以关闭也用 CLI。

### 6.3 插件钩子和事件

- 钩子 `agent.tool.before`：返回 `{ deny: string }` 可拦截工具调用。
- 事件 `agent.status.changed`、`workspace.changed`：已在订阅。

## 7. 策略层

### 7.1 配置文件 `.owlgate/policy.yaml`

仓库级配置，`owlgate init` 生成。没有该文件时用 `policy/default.yaml`。

```yaml
version: 1
enforce: true              # false 时钩子和 check-push 只提醒、不拦截

roles:
  oracle:                 # 按顺序选第一个可用的；「最强」由用户排序
    - { agent: claude, model: claude-opus-5-5, effort: xhigh }
    - { agent: codex,  model: gpt-6.2-astra,   effort: xhigh }
  reviewer:               # 按顺序选第一个可用的，家族规则见 review.reviewer_family；「最严谨」由用户排序
    - { agent: codex,  model: gpt-6.2-astra,   effort: high }
    - { agent: claude, model: claude-opus-5-5, effort: high }

review:
  reviewer_family: prefer_cross   # prefer_cross（默认）| require_cross | any
  arbitrate_after: 3      # 连续 BLOCK 达到此轮数，交 Oracle 仲裁
  max_rounds: 6           # 达到此轮数仍 BLOCK，交给人
  rotate_after_rounds: 3  # 同一审查会话复用超过此轮数，换新会话
  rotate_after_tokens: 400000   # 同一审查会话 totalTokens 超过此值，换新会话

rules:                    # 从上到下匹配，命中第一条即停止
  - when: { risk: L2 }
    then: { action: human }
  - when: { paths: ["docs/**", "**/*.md", ".changeset/**"], only: true }
    then: { action: skip }
  - when: { paths: ["src/kernel/**", "schemas/**"] }
    then: { action: review, effort: xhigh }
  - when: { lines_changed: ">800" }
    then: { action: review, effort: xhigh }
  - default:
    then: { action: review }
```

规则字段：

| 字段 | 含义 |
|---|---|
| `paths` | picomatch 模式列表。默认「任一改动文件命中」。`only: true` 表示「全部改动文件都命中」 |
| `lines_changed` | 比较表达式，如 `">800"` |
| `risk` | `L0` / `L1` / `L2`，由 `kernel/risk.ts` 按 `policy/l2-rules.yaml` 计算 |
| `event` | `push` / `pr_create` / `pr_merge` / `manual` |
| `then.action` | `review` / `skip` / `human` |
| `then.effort` | 覆盖候选表里的 effort |
| `then.model` | 可选，指定候选表中某一项的 `model`，跳过排序 |

用 JSON Schema 校验配置，加入 `tools/generate-contracts.ts` 的生成流程。配置错误时：钩子和 `check-push` 放行并发 Orca 通知提醒修配置；`review`、`oracle`、`policy test` 报错退出并指出错误位置。不静默回退到默认策略。

### 7.2 策略函数

```ts
// kernel/policy.ts
export interface PolicyInput {
  readonly event: "push" | "pr_create" | "pr_merge" | "manual";
  readonly changedFiles: readonly { path: string; added: number; deleted: number }[];
  readonly risk: "L0" | "L1" | "L2";
  readonly authorAgent: string | null;          // 来自 orca agent list
  readonly authorFamily: string | null;         // 由 model-family 推断
  readonly available: readonly { agent: string; model: string }[];  // 来自 orca agent models
  readonly reviewState: ReviewState | null;     // 本分支当前审查状态，见 8.2
}

export type PolicyDecision =
  | { action: "skip"; reason: string; ruleIndex: number }
  | { action: "human"; reason: string; ruleIndex: number }
  | { action: "review"; role: "reviewer"; pick: ModelPick; reuseSession: boolean; reason: string; ruleIndex: number }
  | { action: "arbitrate"; role: "oracle"; pick: ModelPick; reason: string }
  | { action: "no_model"; role: "oracle" | "reviewer"; reason: string };

// ModelPick 增加 crossFamily: boolean | null，记录本次是否跨家族（null 表示作者家族未知）

export interface ModelPick { agent: string; model: string; effort: string; family: string }

export function decide(policy: Policy, input: PolicyInput): PolicyDecision;
export function pickModel(candidates: readonly Candidate[], available: PolicyInput["available"], excludeFamily: string | null): ModelPick | null;
```

选模型规则：

1. 按候选表顺序遍历，跳过 `available` 里没有的组合。
2. Reviewer 按 `review.reviewer_family` 处理家族：
   - `prefer_cross`（默认）：先找与作者不同家族的第一个可用候选；找不到时取第一个可用候选（同家族），并在 `reason` 中写明「无可用跨家族模型，已用同家族 <model>」。
   - `require_cross`：只接受跨家族候选；找不到时返回 `no_model`。
   - `any`：不看家族，取第一个可用候选。
   - `authorFamily` 为 `null` 时按 `any` 处理，并在 `reason` 中写明「作者家族未知」。
3. 候选表中没有任何可用项（或 `require_cross` 下没有跨家族项）时返回 `no_model`。CLI 退出码 4，提示用户改候选表或用 `owlgate review --skip` 放行。

`reuseSession` 的判断：存在活着的上一轮审查终端，且轮数小于 `rotate_after_rounds`，且该会话 `totalTokens` 小于 `rotate_after_tokens`。

## 8. Reviewer 流程

### 8.1 主流程（`owlgate review`）

由作者 Agent 在被审 worktree 中调用。命令阻塞，直到得到结论。

0. **用户跳过**：带 `--skip --reason <text>` 时，不调用策略、不派活，直接写状态 `owlgate/review = success`，描述为「用户跳过：<原因>」，决策表记 `status = skipped`，退出码 0。`--reason` 必填。
1. **前置检查**：`git status --porcelain` 为空，且 `HEAD` 已推送或可确定 `base`。否则退出码 2，提示先提交。
2. **算 base**：PR 存在时用 PR 的 base；否则用 `git merge-base HEAD origin/<默认分支>`。
3. **策略**：组装 `PolicyInput`，调用 `decide()`，结果写入决策表。
   - `skip`：写状态 `owlgate/review = success`，描述为「策略跳过：<原因>」，退出码 0。
   - `human`：写状态 `pending`，发 Orca 通知，退出码 3。提示中给出 `--skip` 放行命令。
   - `no_model`：退出码 4。提示中给出 `--skip` 放行命令。
4. **组装任务说明**（spec 文件，放在 `<state>/cases/<case_id>/round-<n>/spec.md`）：
   - 角色说明和检查要求（`prompts/reviewer.md`）
   - `base_sha`、`head_sha`、改动文件列表
   - 已批准方案的路径（如有）
   - 上一轮的问题清单和本轮相对上一轮的增量 diff（复审时）
   - 结论文件的绝对路径和 JSON 格式（8.3）
   - 交卷方式：写结论文件，然后发 `worker_done`
5. **派活**：`reuseSession` 为真时派回原终端，否则新开。重试编号用 `sha256(case_id + round)` 派生，同一轮重试不会重复派活。回执分类照搬 `orca-routing/core/orca.mjs` 的 `classifyReceipt()` 和 `isRecoverableStartUnknown()`，移植为 TypeScript。
6. **等待**：轮询 `worker-read --dispatch`，直到 worker 结束或超时（默认 30 分钟，可配置）。
7. **事后核验**：`HEAD` 仍等于 `head_sha`，且 `git status --porcelain` 为空。不满足时本轮作废，状态记为 `tampered`，退出码 5。
8. **读结论**：按 JSON Schema 校验结论文件。文件缺失或格式错误，同一轮重试一次，仍失败则交给人。
9. **生效**：
   - `PASS`：写状态 `owlgate/review = success`，目标 commit 为 `head_sha`。
   - `BLOCK`：写状态 `failure`，向标准输出打印问题清单，退出码 1。
10. **轮数检查**：BLOCK 且轮数达到 `arbitrate_after`，自动进入仲裁（10.3）。达到 `max_rounds`，交给人。
11. **收尾**：不复用时关闭审查 tab。会话保留在 Orca 历史中。

### 8.2 状态（决策表中每个分支一条）

```
ReviewState = {
  case_id, repo, branch, worktree_path,
  round, last_reviewed_sha, last_verdict: PASS|BLOCK|null,
  open_findings: Finding[],
  reviewer: { agent, model, family, terminal_handle, session_id, dispatch_id } | null,
  arbitrations: number
}
```

`kernel/review-loop.ts` 只负责状态转移，用表驱动测试覆盖：首轮、复审复用、复审换会话、达到仲裁阈值、仲裁后全部撤销、达到上限、事后核验失败。

### 8.3 Reviewer 结论格式

```json
{
  "verdict": "PASS | BLOCK",
  "head_sha": "<必须等于被审 commit>",
  "summary": "一句话结论",
  "findings": [
    {
      "id": "F1",
      "severity": "blocker | major | minor",
      "file": "src/x.ts",
      "line": 42,
      "claim": "问题是什么",
      "evidence": "为什么判断有问题",
      "repro": "可执行的复现命令，没有则为 null",
      "prior_id": "上一轮对应问题的 id，新问题为 null"
    }
  ],
  "resolved_prior_ids": ["上一轮已修复的问题 id"]
}
```

规则：`verdict` 为 `BLOCK` 时至少有一条 `severity: blocker` 的问题；只有 `major` 或 `minor` 时必须为 `PASS`。内核校验这一条，违反即视为格式错误。

## 9. Oracle 流程

### 9.1 方案审查（`owlgate oracle plan <file>`）

1. 读取方案文件，计算内容哈希。
2. 用 `roles.oracle` 候选表选模型，不排除同家族。
3. 派活方式同 8.1 第 5、6 步。spec 包含方案全文路径、仓库上下文说明和结论格式。
4. 结论：`APPROVE` 时把「方案路径 + 哈希 + case_id」写入决策表，作为本分支的已批准方案；`REVISE` 时打印修改意见，退出码 1。

### 9.2 L1 决策（`owlgate oracle decide <options-file>`）

- `presence` 为 `online` 时不调用 Oracle，直接返回 `ask_human`。
- `presence` 为 `resting` 时调用 Oracle。结论为 `DECIDE <option_id>`，且必须带非空 `rollback_plan`，否则视为格式错误；或者为 `ESCALATE_HUMAN`。
- 选项少于 2 个时拒绝，退出码 2。

### 9.3 仲裁（`owlgate oracle arbitrate <case_id>`，也由 8.1 第 10 步自动触发）

- 输入：当前 `open_findings`、作者对每条问题的申辩（如有）、相关 diff。
- 结论：每条问题给出 `upheld`（成立）或 `overruled`（撤销），附理由。
- 全部 `overruled`：写状态 `success`，描述注明「经 Oracle 仲裁通过」。
- 仍有 `upheld`：维持 `failure`，`arbitrations += 1`。同一 case 第二次仲裁仍有成立项时，交给人。

### 9.4 Oracle 结论格式

```json
{
  "kind": "plan | decide | arbitrate",
  "result": "APPROVE | REVISE | DECIDE | ESCALATE_HUMAN | RULED",
  "option_id": "仅 decide",
  "rollback_plan": "仅 decide，非空",
  "points": ["REVISE 的修改意见"],
  "rulings": [{ "finding_id": "F1", "ruling": "upheld | overruled", "reason": "..." }]
}
```

## 10. 触发和拦截

### 10.1 插件钩子 `agent.tool.before`

钩子对 Orca 中所有工作区生效。仓库没有 `.owlgate/policy.yaml` 时使用 `policy/default.yaml`。不需要先执行 `owlgate init`。

匹配 Agent 的 shell 工具调用，命令以下列开头时检查：

- `git push`
- `gh pr create`
- `gh pr merge`

检查方法：读决策表中当前 worktree 分支的状态。`last_verdict === "PASS"` 且 `last_reviewed_sha === HEAD`，或策略对当前改动返回 `skip` 时放行；否则返回：

```
{ deny: "owlgate: HEAD <sha7> 还没有通过 Reviewer。运行 `owlgate review` 审查；如需跳过，运行 `owlgate review --skip --reason \"<原因>\"`。" }
```

另外，`.owlgate/policy.yaml` 中 `enforce: false` 时，钩子和 `check-push` 只提示、不拦截（返回 `undefined` 并在通知中提醒）。默认 `enforce: true`。

钩子必须在 500 毫秒内返回，只读本地数据库和 `git rev-parse HEAD`，不调用网络、不派活。出错时放行（`onError: pass`），由平台必需状态兜底。

### 10.2 `pre-push`

`owlgate init` 安装 `pre-push`，调用 `owlgate check-push --stdin`，逻辑与 10.1 相同，给手动推送的人使用。

### 10.3 平台状态

- 状态名固定为 `owlgate/review`，取值 `pending` / `success` / `failure`。描述栏写结论摘要和 case_id。
- GitHub 使用 commit status（`POST /repos/{owner}/{repo}/statuses/{sha}`），**不用 check run**。check run 需要 GitHub App 身份，个人 token 写不了。
- GitLab、Gitea 使用各自的 commit status API。复用 `adapters/forge` 现有的 HTTP 客户端和凭据读取。
- `owlgate init` 把 `owlgate/review` 设为默认分支的必需检查。没有权限时打印手动设置步骤，不失败。
- `generic-git` 远端不写状态，`doctor` 提示「只能软拦截」。

## 11. CLI（v1 全部命令）

| 命令 | 说明 | 来源 |
|---|---|---|
| `owlgate init` | 生成 `.owlgate/policy.yaml`，安装 `pre-push`，设置必需检查 | 改写 |
| `owlgate doctor` | 检查 Orca 版本、可用模型、候选表是否有可用项、平台权限、钩子 | 改写 |
| `owlgate review [--pr <n>] [--timeout <min>] [--json]` | 8.1 | 取代 `submit` |
| `owlgate review --skip --reason <text>` | 用户主动放行当前 HEAD（8.1 第 0 步） | 新增 |
| `owlgate oracle plan <file>` | 9.1 | 取代 `plan-review` |
| `owlgate oracle decide <file>` | 9.2 | 取代 `decision` |
| `owlgate oracle arbitrate <case_id>` | 9.3 | 取代 `dispute` 的仲裁部分 |
| `owlgate dispute <case_id> <finding_id> --reason <text>` | 记录申辩。审查会话活着时转发给审查员；达到阈值后进入仲裁 | 改写 |
| `owlgate policy test [--event <e>] [--json]` | 用当前改动试跑策略，不派活、不写状态 | 新增 |
| `owlgate why <sha\|case_id>` | 说明当时命中哪条规则、选了哪个模型、为什么 | 新增 |
| `owlgate status [--json]` | 列出各分支当前审查状态和 Oracle 问题 | 改写 |
| `owlgate report [--since <iso>]` | 晨报，供 Orca automation 定时调用 | 取代 `ketchup`、`trail`、`insights` |
| `owlgate presence online\|resting` | 设置在线状态，影响 9.2 | 保留 |
| `owlgate pause` / `resume` | 暂停或恢复新派活 | 保留 |
| `owlgate check-push --stdin` | 10.2 | 取代 `verify-push` |
| `owlgate config` | 查看和修改配置 | 改写 |
| `owlgate version` | 版本 | 保留 |

删除的命令：`submit`、`plan-review`、`decision`、`show`、`dismiss`、`verify-push`、`attest`、`merge`、`audit`、`ketchup`、`trail`、`insights`、`key`、`forge`、`self`。旧命令名在 v1 中直接报「未知命令」，并提示对应的新命令，不保留别名。

退出码统一：0 成功，1 BLOCK 或 REVISE，2 前置条件不满足，3 需要人，4 无可用模型，5 事后核验失败，10 内部错误。

`owlgate review` 以任何非 0 码退出时，输出的最后一行都是可直接执行的放行命令：`owlgate review --skip --reason "<原因>"`。「交给人」的含义是发 Orca 通知等用户决定，用户可以继续修、改配置或跳过，流程不会停在 owlgate 里。

## 12. 插件面板

主界面仅保留两个日常工作页签（不渲染对话内容），顶部支持服务器切换（`local` 与 Orca 已配对远程环境 `env:<name>`，默认跟随当前打开项目所在主机）与统一提示条，底部固定版本信息、托管/暂停快捷开关及右下角 `⚙ 设置` 入口。

主界面页签：

| 页签 | 内容 | 交互 |
|---|---|---|
| Reviewer | 品牌图标、分支名、轮数、是否仲裁过、模型、`totalTokens`、中文结论徽标 | 点击跳到审查会话 |
| Oracle | 品牌图标、问题标题、类型（方案/决策/仲裁）、模型、`totalTokens`、中文结论徽标 | 点击跳到 Oracle 会话 |

设置子页（右下角 `⚙` 进入，`← 设置` 返回，扁平无嵌套卡片布局）：

| 子页签 | 内容 | 交互 |
|---|---|---|
| 模型 | 可用模型总数与刷新、Reviewer（含跨家族优先开关）与 Oracle 候选链、品牌 PNG 图标、内联可搜索模型选择器、思考强度与排序/增删 | 直接写回目标主机的 `.owlgate/policy.yaml` |
| 策略 | 仓库工作区切换、通俗中文匹配规则列表、「试跑当前改动」（调用 `policy test`，带品牌图标展示命中规则与选中模型）、未过审禁止推送（`enforce`）、跨家族审查策略、自动仲裁/轮数上限/会话轮换阈值与休息托管 | 试跑策略或写回 `.owlgate/policy.yaml` / `owlgate.v1.sqlite` |
| 系统 | 插件/CLI 版本、CLI 路径、连接方式、`检查更新`、`重装`/一键升级、可展开的 `排查日志`（导出/复制/刷新/清空，含模型目录局部告警）及统一的 `提示词模板` 概览 | 检查更新、重装升级 CLI、导出或复制脱敏排查日志 |

跳转逻辑：

1. 用 `agent.listSessions` 按 `sessionId` 找到会话。
2. `running === true`：调用 `terminal.focus`。
3. 否则：调用 `agent.resume`，再对返回的终端调用 `terminal.focus`。
4. 找不到会话：用 `workspace.open` 打开所在 worktree，并提示「会话已不在 Orca 历史中」。

`totalTokens` 从 `agent.listSessions` 读，不从日志解析。

`orca-plugin.json` 声明所需权限：`history:read`、`agent:launch`、`workspace:write`、`workspace:read`。

改完面板后，按 `AGENTS.md`「After a panel or UI change」截图，并对比改动前后。

## 13. 数据存储

文件：`~/.local/state/owlgate/owlgate.v1.sqlite`（WAL）。旧的 `ledger.v1.sqlite` 不迁移、不读取，`doctor` 提示可以手动删除。

```sql
CREATE TABLE cases (
  case_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('reviewer','oracle')),
  kind TEXT NOT NULL,                 -- review | plan | decide | arbitrate
  repo TEXT NOT NULL, branch TEXT, worktree_path TEXT NOT NULL,
  status TEXT NOT NULL,               -- running | pass | block | approve | revise | decided | human | tampered | error
  round INTEGER NOT NULL DEFAULT 0,
  base_sha TEXT, last_reviewed_sha TEXT,
  plan_path TEXT, plan_hash TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE rounds (
  case_id TEXT NOT NULL REFERENCES cases(case_id),
  round INTEGER NOT NULL,
  head_sha TEXT,
  trigger TEXT NOT NULL,              -- push | pr_create | pr_merge | manual | auto_arbitrate
  rule_index INTEGER, reason TEXT NOT NULL,
  agent TEXT, model TEXT, effort TEXT, family TEXT,
  orca_run_id TEXT, orca_task_id TEXT, orca_dispatch_id TEXT,
  terminal_handle TEXT, session_id TEXT,
  result TEXT,                        -- 结论 JSON 原文
  started_at TEXT NOT NULL, ended_at TEXT,
  PRIMARY KEY (case_id, round)
);

CREATE TABLE findings (
  case_id TEXT NOT NULL, finding_id TEXT NOT NULL,
  first_round INTEGER NOT NULL, last_round INTEGER NOT NULL,
  severity TEXT NOT NULL, file TEXT, line INTEGER, claim TEXT NOT NULL,
  status TEXT NOT NULL,               -- open | resolved | overruled | upheld
  dispute TEXT, ruling_reason TEXT,
  PRIMARY KEY (case_id, finding_id)
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- presence、pause
```

不存 token 数和对话内容，需要时从 Orca 读。

## 14. 删除清单

| 路径或模块 | 处理 |
|---|---|
| `src/adapters/agent-cli/`（进程管理、隔离 HOME、环境变量白名单、卡死检测、`findUntrustedAntigravityWorkspaceConfigs`） | 删除 |
| `src/adapters/git/pool.ts`（`WorktreePool`） | 删除 |
| `src/adapters/sandbox/` | 删除 |
| `src/adapters/crypto/` | 删除 |
| `src/adapters/frame/` | 删除，除非新面板仍在使用 |
| `src/kernel/attestation.ts`、`defense.ts`、`merge.ts` | 删除 |
| `src/kernel/presence.ts`、`escalations.ts`、`settle.ts`、`classify.ts`、`prompts.ts`、`review-intensity.ts` | 按需并入 `policy.ts`、`roles.ts`、`risk.ts`、`review-loop.ts`，其余删除 |
| `src/adapters/forge/*` 中探测防御能力、分支保护以外的写操作 | 删除；保留 HTTP 客户端、凭据、状态读写、必需检查设置 |
| `src/apps/cli/commands/` 中第 11 节列出的已删除命令 | 删除 |
| `src/apps/cli/commands/preflight.ts`（base/head 双副本复现） | 删除。复现由 Reviewer 在会话中按 `repro` 字段自行执行 |
| `src/extensions/gates/`、`src/extensions/presets/` | 合并进 `policy/default.yaml`，删除扩展点 |
| `docs/invariants.md` 中与签名、tag、防御层级、worker 隔离相关的不变量 | 标记为「v1 已废止」，并在 ADR 中逐条列出 |
| `tools/check-tla.ts` 及相关 TLA 规格 | 若只覆盖签名和防御流程则删除，并同步 `npm run verify` |
| `templates/ci/*` | 改为只检查 `owlgate/review` 状态，或删除 |
| `skills/` 中的 owlgate skill | 按新命令重写 |

删除前用 `rg` 确认没有剩余引用。`npm run verify` 必须通过。

## 15. 实施阶段

### 15.1 交付方式

- **只开一个 PR。** 分支 `feat/v1-oracle-reviewer`，从最新 `origin/main` 拉出。本设计文档也随这个 PR 提交。
- **按阶段顺序实现，不跳步、不并行。** 上一阶段的验证点全部通过，才开始下一阶段。
- **每个阶段结束时提交一次**，commit 标题为 `feat(v1): phase <N> - <名称>`。阶段内可以有多个 commit，但最后一个必须是这个标题，方便逐阶段检查。
- 阶段 1 完成后推送分支，开 **Draft PR**。之后每个阶段推送一次，并在 PR 描述的「阶段验证记录」里勾选该阶段的验证点，贴上关键命令的输出（截取最后 20 行以内）。
- 阶段 7 完成、第 16 节验收清单自查通过后，再把 PR 改为 Ready。
- 只加一个 `.changeset`，类型 `major`。

### 15.2 验证规则

- 每个阶段的验证点都必须实际执行。没有执行的，在 PR 描述中写「未执行」和原因，不得勾选。
- 阶段 1 到 6：`npm run typecheck` 和该阶段列出的测试必须通过。旧模块被删除导致的旧测试失败，在同一阶段删除对应的旧测试，并在验证记录里列出删了哪些。
- 阶段 7：`npm run verify` 必须通过。
- 已知环境问题：`tests/plugin/panel-visual-audit.test.ts` 依赖本机 `orca plugin test`，在缺少插件类型文件的 Orca 服务器上会失败。遇到时写明失败原文，不得跳过或改测试来掩盖。
- 需要真实 Orca 或 GitHub 的验证点，在一个临时 Orca worktree 中执行，用完删除 worktree 和测试分支。写平台状态的验证只用测试分支，不碰 `main`。
- 不新增测试框架、Mock 库或端到端框架。Orca 用假 `OrcaPort`，平台用假 `ForgePort`。

### 阶段 0：实测 Orca 执行链路

不改产品代码。实测脚本放在仓库外的临时目录，不提交。结果写进 ADR 0003 的「验证记录」一节（ADR 在阶段 1 提交）。

| 编号 | 验证内容 | 通过标准 |
|---|---|---|
| S1 | 在一个 Orca 终端里运行 `orca orchestration worker-start --worktree current --agent codex --model <m> --spec-file <f> --json` | 返回 `state: ready`，带 `runId`、`taskId`、`dispatchId`、`terminal` |
| S2 | worker 按 spec 写结论文件并发 `worker_done` | `orca orchestration worker-read --dispatch <id> --json` 能看到结束和 `outcome` |
| S3 | 从**非 Orca 终端**（普通 shell）运行 S1 | 记录是否可行。不可行时，`owlgate review` 必须在 Orca 终端中运行，`doctor` 要检查 |
| S4 | 对 S1 的终端用 `--terminal` 派第二个任务 | 新任务进入原会话，审查员能复述上一轮内容 |
| S5 | 从 dispatch 找到对应的 `agent.listSessions` 的 `sessionId` | 找到稳定的对应关系。找不到时，按 `workspaceId + agent + createdAt` 最近匹配，并写明误差 |
| S6 | 用 `orca plugin dev request` 在开发插件里调用 `agent.resume` 和 `terminal.focus` | 能打开并聚焦一个已结束的会话 |
| S7 | 审查员发 `orca orchestration ask` | 记录问题送到哪里（作者终端还是 owlgate），以及 owlgate 如何回答或转人 |

**验证点 0：**
- [ ] S1–S7 每一项都有结论（通过、不通过、部分可行）和命令输出摘录。
- [ ] S1、S2、S4 全部通过。任一不通过，停止实施，向设计方报告，不得自行改用无头进程。

### 阶段 1：ADR 和骨架

- 写 `docs/adr/0003-oracle-reviewer-policy-layer.md`：定位、两个角色、废止的不变量和理由、阶段 0 验证记录。
- 建立 `src/ports/`（`orca.ts`、`forge.ts`、`store.ts` 只有接口）和新目录结构，更新 `tools/arch-check.ts` 的分层规则。
- 加 `.changeset`，类型 `major`。
- 提交本设计文档。

**验证点 1：**
- [ ] `npm run typecheck` 通过。
- [ ] `npm run test:arch` 通过，且新增一条用例：`kernel/` 引用 `adapters/` 时 arch-check 报错。
- [ ] `docs/adr/0003-oracle-reviewer-policy-layer.md` 存在，包含 S1–S7 的结论。
- [ ] `.changeset/` 下只有一个新文件，类型为 `major`。
- [ ] Draft PR 已开，描述里有「阶段验证记录」清单。

### 阶段 2：策略层

- `kernel/policy.ts`、`kernel/risk.ts`、`policy.yaml` 的 JSON Schema、`policy/default.yaml`。
- `owlgate policy test`、`owlgate why`（此时 `why` 只支持 `policy test` 的输出）。
- 配置错误时的行为按 7.1 节：钩子类入口放行并提醒，主动命令报错并指出位置。

**验证点 2：**
- [ ] 单元测试覆盖并通过：规则匹配顺序、`only: true`、`lines_changed`、L2 优先、候选表跳过不可用项、`reviewer_family` 三种取值（含 `prefer_cross` 降级到同家族）、作者家族未知、无可用模型、配置格式错误。
- [ ] `npm run contracts:check` 通过（schema 已纳入生成流程）。
- [ ] 在本仓库运行 `node bin/owlgate.mjs policy test --json`，输出包含 `action`、`ruleIndex`、`reason`，有模型时包含 `agent`、`model`、`family`、`crossFamily`。
- [ ] 把 `policy.yaml` 故意写错一个字段后运行 `policy test`，报错信息指出文件和字段。
- [ ] 只改一个 `.md` 文件时，`policy test` 返回 `skip`。

### 阶段 3：Reviewer

- `adapters/orca-cli` 实现 `OrcaPort`：`workerStart`、`workerRead`、`listAgents`、`listModels`、`closeTerminal`。移植 `orca-routing/core/orca.mjs` 的 `classifyReceipt()`、`isRecoverableStartUnknown()`、`deriveRetryRequestUUID()`。
- `adapters/sqlite` 实现 `StorePort`（第 13 节的表）。
- `kernel/review-loop.ts` 和 `owlgate review` 全流程（8.1 节），含 `--skip`。此阶段先不写平台状态，结论只写决策表。

**验证点 3：**
- [ ] 单元测试通过：`review-loop` 状态表（首轮、复审复用、复审换会话、达到仲裁阈值、达到上限、事后核验失败）；结论格式校验（含「只有 minor 却 BLOCK」）；回执分类和重试编号的移植用例。
- [ ] 真实 Orca 实测（临时 worktree，提交一个有明显 bug 的小改动）：
  - [ ] `owlgate review` 在**当前 worktree** 开出审查 tab，没有新建 worktree。
  - [ ] 得到 `BLOCK`，退出码 1，最后一行是 `--skip` 命令。
  - [ ] 修复后再次 `owlgate review`，第 2 轮派回同一个终端（对比 `terminal_handle`）。
  - [ ] 得到 `PASS` 后审查 tab 被关闭，会话仍出现在 Orca「代理会话历史」中。
  - [ ] 审查进行中手动改一个文件，本轮作废，退出码 5。
  - [ ] `owlgate review --skip --reason test` 退出码 0，决策表记 `skipped`；不带 `--reason` 时拒绝。
- [ ] 代码中搜索不到 `HOME`、`XDG_CONFIG_HOME`、`CLAUDE_CONFIG_DIR` 的覆盖逻辑：`rg -n "CLAUDE_CONFIG_DIR|XDG_CONFIG_HOME" src` 无新增命中。

### 阶段 4：生效和拦截

- `ForgePort.setCommitStatus` / `getCommitStatus`，GitHub、GitLab、Gitea 三个实现。`owlgate review` 在结论后写 `owlgate/review` 状态。
- 插件钩子（10.1 节）、`owlgate check-push --stdin`、`owlgate init` 安装 `pre-push` 并设置必需检查、`enforce` 开关。

**验证点 4：**
- [ ] 单元测试通过：钩子命令匹配（`git push`、`git push --force origin x`、`gh pr create`、`gh pr merge 12 --squash` 被检查；`git status`、`echo git push` 放行）；HEAD 已通过放行；HEAD 变化拦截；`enforce: false` 只提醒；配置错误放行；钩子内不发网络请求。
- [ ] 三个平台的 `setCommitStatus` 用假 HTTP 响应测试请求路径和参数。
- [ ] 真实 GitHub 实测（测试分支）：`PASS` 后 `gh api repos/<owner>/<repo>/commits/<sha>/statuses` 出现 `owlgate/review = success`；`BLOCK` 时为 `failure`；`--skip` 时为 `success` 且描述含「用户跳过」。
- [ ] `orca plugin dev hook` 模拟 Agent 执行 `git push`：未通过时返回 `deny`，提示中含 `--skip`；通过后返回放行。
- [ ] 钩子单次耗时小于 500 毫秒（在测试或日志中给出实测值）。

### 阶段 5：Oracle

- `owlgate oracle plan|decide|arbitrate`、`owlgate dispute`、`owlgate presence`。
- Reviewer 达到 `arbitrate_after` 时自动仲裁（8.1 第 10 步，9.3 节）。

**验证点 5：**
- [ ] 单元测试通过：Oracle 选模型不排除同家族；`DECIDE` 缺 `rollback_plan` 视为格式错误；`online` 时 `decide` 不派活、返回 `ask_human`；选项少于 2 个拒绝；仲裁全部撤销后状态为 `success`；二次仲裁仍成立时交给人。
- [ ] 真实 Orca 实测：
  - [ ] `owlgate oracle plan docs/design/v1-oracle-reviewer.md` 用 Oracle 候选表第一个可用模型，得到 `APPROVE` 或 `REVISE`，决策表记录方案哈希。
  - [ ] `presence resting` 后 `oracle decide <两个选项的文件>` 得到 `DECIDE` 且带 `rollback_plan`。
  - [ ] 临时把 `arbitrate_after` 设为 1，制造一次 `BLOCK`，确认自动进入仲裁，并在 Orca 中看到 Oracle 会话。

### 阶段 6：面板

- Reviewer、Oracle、策略三个页签和跳转逻辑（第 12 节）。
- `orca-plugin.json` 声明 `history:read`、`agent:launch`、`workspace:write`、`workspace:read`。

**验证点 6：**
- [ ] `npm run test:plugin` 通过；`panel.check.ts` 覆盖三个页签的空状态、有数据、跳转失败提示。
- [ ] `orca plugin check .` 无拒绝、无警告。
- [ ] 按 `AGENTS.md` 截图：三个页签 × 深浅主题 × 360/480 px，附改动前后对比，列出没能截到的视图。
- [ ] 真实点击：正在运行的记录聚焦到终端；已结束的记录通过 `agent.resume` 恢复并聚焦；找不到会话时打开 worktree 并提示。
- [ ] 面板显示的 token 数与 Orca「代理会话历史」一致（截图对照一条）。

### 阶段 7：清理和发布

- 执行第 14 节删除清单。
- 重写 `README.md`、`README.zh-CN.md`、`docs/guide/`、owlgate skill。
- `bin/owlgate.bundle.mjs` 用 `npm run build` 生成，不手改。

**验证点 7：**
- [ ] 下列命令无命中（第 14 节已删除模块无残留引用）：
  `rg -n "agent-cli|WorktreePool|prepareIsolatedWorkerHome|attestation|defense|verify-push|owlgate/attest" src tests tools`
- [ ] 旧命令（第 11 节「删除的命令」）调用时提示对应的新命令，有单元测试覆盖。
- [ ] `npm run verify` 通过。若只有已知环境问题失败，贴出失败原文。
- [ ] 第 16 节验收清单逐条自查，结果贴进 PR 描述。
- [ ] PR 改为 Ready。

## 16. 验收清单（设计方逐条检查）

功能：

- [ ] `owlgate review` 在当前 worktree 派出审查员，没有新建 worktree，Orca 中可以看到审查 tab。
- [ ] `reviewer_family: prefer_cross`（默认）时优先选跨家族；没有跨家族可用时用同家族，`why` 和面板注明「同家族」。
- [ ] `reviewer_family: require_cross` 且无跨家族可用时退出码 4，提示中包含 `--skip`。
- [ ] `owlgate review --skip --reason ...` 直接写 `success`，决策表记 `skipped`；缺 `--reason` 时拒绝。
- [ ] 钩子的拦截提示中包含 `--skip` 放行命令；`enforce: false` 时只提醒不拦截。
- [ ] 审查员加载的是用户自己的配置，代码中不存在隔离 HOME 或环境变量白名单。
- [ ] BLOCK 后修复再审，第 2 轮派回同一会话；超过 `rotate_after_rounds` 后换新会话。
- [ ] 第 `arbitrate_after` 轮仍 BLOCK 时自动调用 Oracle 仲裁，全部撤销后状态变为 `success`。
- [ ] 审查期间修改工作区或 HEAD，本轮作废，退出码 5。
- [ ] `owlgate review` 所有非 0 退出的最后一行都是 `--skip` 放行命令。
- [ ] `policy.yaml` 写错时，`git push` 不被拦截，Orca 弹出修配置提醒。
- [ ] PASS 后 GitHub 上该 commit 出现 `owlgate/review = success`；BLOCK 时为 `failure`。
- [ ] Agent 在未通过的 HEAD 上执行 `git push`，被钩子拦截并给出 `owlgate review` 提示；通过后放行。
- [ ] `owlgate oracle plan` 用 Oracle 候选表第一个可用模型，不排除同家族。
- [ ] `presence online` 时 `oracle decide` 返回 `ask_human`；`resting` 时返回 `DECIDE` 且带 `rollback_plan`。
- [ ] `owlgate policy test` 和 `owlgate why` 能说清命中的规则和选中的模型。
- [ ] 面板点击一条已结束的记录，Orca 恢复并聚焦对应会话；正在运行的记录直接聚焦。
- [ ] 面板的 token 数与 Orca「代理会话历史」中的一致。

结构：

- [ ] `src/adapters/agent-cli/`、`WorktreePool`、`adapters/crypto`、`adapters/sandbox`、`attestation.ts`、`defense.ts`、`merge.ts` 已删除，`rg` 无残留引用。
- [ ] 所有 `orca` 调用只出现在 `adapters/orca-cli` 和插件 worker 中。
- [ ] `kernel/` 不依赖 `adapters/` 和 `apps/`，`arch-check` 通过。
- [ ] 第 11 节以外的旧命令全部移除，调用时提示新命令。
- [ ] ADR 0003 存在，列出废止的不变量和阶段 0 验证记录。
- [ ] `.changeset` 为 `major`。
- [ ] `npm run verify` 通过。

## 17. 风险

| 风险 | 影响 | 处理 |
|---|---|---|
| `orchestration worker-start` 在 owlgate 场景不可用（S1、S2、S4） | 执行层无法复用 Orca | 验证点 0 不通过即停止，回到设计方重新评估 |
| 平台状态可被任何有写权限的 token 写入 | 拦截强度低于原 HMAC 方案 | 写入 ADR；原方案的密钥也在同一台机器上，实际差距有限 |
| 审查员受用户个人规则影响 | 结论风格可能偏向用户习惯 | 用户已接受；由事后核验保证不改代码 |
| 会话复用导致审查员被上一轮结论带偏 | 漏掉新问题或揪住旧问题 | `rotate_after_rounds`、`rotate_after_tokens` 和 Oracle 仲裁 |
| `dispatch → sessionId` 无稳定对应（S5） | 面板跳转不准 | 按时间就近匹配，找不到时打开 worktree 并提示 |
| 纯 git 远端无法硬拦截 | 只能靠 `pre-push` | `doctor` 明确提示 |
| 同家族审查或用户跳过削弱把关 | 部分问题可能漏审 | 定位是辅助；`why`、面板和平台状态描述都标明「同家族」或「用户跳过」，`report` 汇总跳过次数 |
