# ADR-0003: Oracle + Reviewer Policy Layer Refactor (owlgate v1.0.0)

- **Status**: Accepted
- **Date**: 2026-12-07
- **Author**: matrix7095
- **Source**: `docs/design/v1-oracle-reviewer.md`

## Context

`owlgate` v0.x implemented its own process launcher (`src/adapters/agent-cli/`), isolated worker `HOME` and environment allowlists, `WorktreePool` checkouts, RFC 8785 / HMAC-SHA256 annotated Git tag attestations (`refs/tags/owlgate/attest/<sha>`), three-tier server defense probing (`server`/`receive`/`detect`), event-sourced SQLite ledger (`ledger.v1.sqlite`), and PR merge takeover.

In practice, Orca (`>= 1.4.292`) already provides worker dispatch (`orca orchestration worker-start` / `worker-read`), inter-agent messaging (`send` / `ask` / `inbox` / `reply`), terminal lifecycle, worktrees, agent/model catalogs, and searchable session history with token accounting (`agent.listSessions`, `agent.resume`, `terminal.focus`). Maintaining a parallel execution, isolation, and signing stack inside `owlgate` duplicated Orca capabilities, prevented reviewers from seeing user-level engineering rules, and added high operational complexity without eliminating same-host key exposure.

## Decision

Refactor `owlgate` to `1.0.0` (breaking major release) as a thin **Orca plugin + policy layer** that decides only three things: **when to review, which role to dispatch, and which agent/model to use**, while writing `owlgate/review` commit statuses so the Git forge enforces merge gating.

### 1. Positioning and Explicit Non-Goals

- **Delegate execution to Orca**: Worker dispatch, messaging, session reuse, session history, token accounting, worktrees, and model discovery all go through Orca via a single `OrcaPort` interface (`src/ports/orca.ts`).
- **Delegate merge blocking to the forge**: `owlgate` writes commit status `owlgate/review` (`pending` / `success` / `failure`) via GitHub/GitLab/Gitea commit status APIs (not GitHub Check Runs, which require a GitHub App) and configures it as a required status check on the default branch. Pure `generic-git` remotes remain soft-gated via `pre-push`, reported explicitly by `owlgate doctor`.
- **Post-hoc verification instead of pre-hoc isolation**: Reviewers run inside the author's current worktree with the user's normal agent configuration (no isolated `HOME`, no environment allowlist, no `WorktreePool`). Before and after each review round, `owlgate` checks `HEAD === head_sha` and `git status --porcelain === ""`; any mismatch voids the round (`tampered`, exit code 5).
- **Auxiliary, never deadlocking**: Every non-zero `owlgate review` exit prints an actionable escape hatch (`owlgate review --skip --reason "<reason>"`), and `enforce: false` in `.owlgate/policy.yaml` downgrades hooks and `check-push` to warn-only.
- **Security trade-off accepted**: Forge commit statuses can be written by any token with repository write permission, which is weaker in theory than an out-of-band server secret. However, in v0 the HMAC signing key lived on the same developer host, so the practical trust boundary difference is limited. Transparency is preserved by marking `同家族` fallback and `用户跳过` explicitly in `why`, commit status descriptions, the plugin panel, and `owlgate report`.
- **Non-goals**: No worker sandboxing or HOME/env isolation; no HMAC signing, attestation tags, or three-tier defense probing; no merge execution; no conversation log storage or rendering; no automated model ranking.

### 2. Two Roles: Oracle and Reviewer

The legacy `arbitrator` role is merged into **Oracle**.

| Dimension | Oracle | Reviewer |
|---|---|---|
| Responsibility | Pre-coding plan review (`plan`), L1 proxy decisions while resting (`decide`), dispute/deadlock arbitration (`arbitrate`) | Inspect commit diffs (`base..head`) for blocking defects |
| Trigger | Pre-coding plan review; L1 forks while resting; repeated Reviewer `BLOCK` (`arbitrate_after`) or author dispute | Push, PR creation, PR merge, manual `owlgate review` |
| Model preference | Strongest available from `roles.oracle` (default effort `xhigh`); no family exclusion | Strictest available from `roles.reviewer`; family governed by `review.reviewer_family` (`prefer_cross` default / `require_cross` / `any`) |
| Output | `APPROVE` / `REVISE` / `DECIDE <option_id>` (non-empty `rollback_plan`) / `ESCALATE_HUMAN` / per-finding `upheld` or `overruled` | `PASS` / `BLOCK` (must include >= 1 `blocker` finding when `BLOCK`) |
| Session model | One session per question/case | One session per branch, reused via `--terminal` until `rotate_after_rounds` or `rotate_after_tokens` |
| Enforcement | Soft (recorded in decision store; approved plan passed to Reviewer; all-`overruled` arbitration sets `owlgate/review = success`) | Hard by default (`owlgate/review` required commit status + `agent.tool.before` + `pre-push`); bypassable via `--skip --reason` or `enforce: false` |

Changes matching deterministic L2 rules (`policy/l2-rules.yaml` or gate relaxation) are never auto-decided by either role and escalate directly to the human (`action: human`).

### 3. Clean Layering & Ports

Introduce a dedicated `src/ports/` layer containing pure TypeScript interfaces (`orca.ts`, `forge.ts`, `store.ts`):

- `contracts`: `{contracts}` (zero external imports)
- `ports`: `{contracts, ports}` (zero external or `node:*` imports)
- `kernel`: `{contracts, ports, kernel}` (pure functions only; zero `adapters`, `apps`, `node:*`, external packages, wall clock, randomness, or `process.env`)
- `adapters`: `{contracts, ports, kernel, adapters}`
- `apps`: all layers

`tools/arch-check.ts` and `tests/arch/layering.test.ts` enforce these boundaries mechanically.

### 4. Decision Store & CLI Surface

- Store state in `~/.local/state/owlgate/owlgate.v1.sqlite` (SQLite WAL via `node:sqlite`) with four tables: `cases`, `rounds`, `findings`, `settings`. Legacy `ledger.v1.sqlite` is neither read nor migrated (`owlgate doctor` informs users they may delete it).
- Replace v0 commands with the v1 surface (`init`, `doctor`, `review [--skip]`, `oracle plan|decide|arbitrate`, `dispute`, `policy test`, `why`, `status`, `report`, `presence`, `pause`, `resume`, `check-push`, `config`, `version`). Removed commands exit with an unknown-command error naming their v1 replacement.

## 废止与保留的不变量（`docs/invariants.md`）

为保证阶段 1–6 期间既有 `npm run check:invariants` 门禁持续为绿，`docs/invariants.md` 与 `tests/invariants/` 的实际删改将在阶段 7 随旧模块清理同步完成。下表逐条登记 v1 对 `INV-01`–`INV-22` 的最终处置：

| ID | 阶段 7 处置 | 理由 |
|---|---|---|
| `INV-01` | **v1 已废止** | v1 取消 HMAC 证明与 `owlgate/attest` 标签签发，改用平台 `owlgate/review` 提交状态（§4、§10.3）。 |
| `INV-02` | **保留** | 命中 `policy/l2-rules.yaml` 的改动仍由 `kernel/risk.ts` 确定性判定 L2，策略引擎输出 `action: human`，永不自动决策（§2、§7.1）。 |
| `INV-03` | **保留** | `kernel/risk.ts` 禁止模型输出调低确定性 L2 分级。 |
| `INV-04` | **v1 已废止** | v1 删除 `WAIVE_AND_MERGE` 与独立 `arbitrator` 角色；Oracle 仲裁改用逐条 `upheld`/`overruled` 裁决（§9.3）。 |
| `INV-05` | **v1 已废止** | v1 取消四元组结算模型，改用事后核验 `HEAD === head_sha` 且 `git status --porcelain` 为空（§8.1 第 7 步）。 |
| `INV-06` | **v1 已废止** | v1 删除 `settle.ts` 并发租约结算；防重复派活由重试 UUID（`sha256(case_id + round)`）与 `rounds` 主键保证。 |
| `INV-07` | **保留（双层防递归）** | 保留 `OWLGATE_ACTIVE=1` 防御检查，并结合 `rounds.terminal_handle`（附超时边界）拦截审查员/Oracle 在其派活终端内再次发起 `review`、`oracle` 派活或 `config set\|unset\|promote` 变更。 |
| `INV-08` | **v1 已废止** | v1 新建 `owlgate.v1.sqlite`，不读取也不迁移旧 `ledger.v1.sqlite`（§13）。 |
| `INV-09` | **v1 已废止** | v1 无证明标签与 HMAC-SHA256 `mac` 校验（§4）。 |
| `INV-10` | **v1 已废止** | v1 不再采用 `events`/`runs` 事件溯源表，直接持久化 `cases`/`rounds`/`findings`/`settings`（§13）。 |
| `INV-11` | **v1 已废止** | v1 取消 `server`/`receive`/`detect` 三级防线探测（§4）。 |
| `INV-12` | **v1 已废止** | v1 不接管 PR 合并操作，也取消 `strict-guard` 预设（§4）。 |
| `INV-13` | **v1 已废止** | v1 取消服务端 `pre-receive` 证明校验钩子，改用平台必需状态检查（§4、§10.3）。 |
| `INV-14` | **v1 已废止** | v1 不签发证明，且 `reviewer_family: prefer_cross` 在无跨家族模型时允许降级同家族并注明；Reviewer 仍由 Orca 在独立调度会话中运行（§7.2）。 |
| `INV-15` | **v1 已废止** | v1 删除 `preflight.ts` 与 `WorktreePool` 双副本复现，改由 Reviewer 在自身会话中按 `repro` 执行验证（§14）。 |
| `INV-16` | **v1 已废止** | v1 无基于 `patch-id --stable` 的证明复用机制（§4）。 |
| `INV-17` | **v1 已废止** | v1 不执行合并，合入由代码平台完成（§4）。 |
| `INV-18` | **保留（适配 v1）** | `kernel/risk.ts` 适配 `.owlgate/policy.yaml` 与 `policy/l2-rules.yaml` 变更检测，放宽门禁的配置改动仍判为 L2。 |
| `INV-19` | **v1 已废止** | v1 不做 `HOME` 隔离与环境变量白名单，也不存在证明签名密钥（§3、§4）。 |
| `INV-20` | **v1 调整（或废止）** | 取消人工证明签发；其审计约束由 `owlgate review --skip --reason <text>`（必填 `--reason`）承接（§8.1 第 0 步）。 |
| `INV-21` | **v1 已废止** | v1 取消 `receive`/`detect` 防线与主干证明认定规则（§4）。 |
| `INV-22` | **v1 已废止** | v1 内核不再向工作树物化 `repro.files`；工作区篡改由事后核验（退出码 5）兜底（§8.1 第 7 步）。 |

## 阶段 0 验证记录

### 实测环境与停机门禁结论

- **实测日期**：2026-12-07
- **Orca 版本与形态**：`1.4.292`（headless `orca serve` / `orcad-server.js`，`desktopWindowStatus: "blocked"`，`installMode: "unsupported-headless-serve"`；隔离实测在临时创建的 Orca 终端 `term_12bf3c03-b96f-4966-8788-fdf0eed9f4d1` 中执行，探针终端已全部清理）。
- **已安装 Agent（`orca agent installed --json`）**：`claude`、`codex`、`opencode`、`antigravity`（default）。
- **停机门禁结论**：**PASS（放行阶段 1）** — **S1（通过）、S2（通过）、S4（通过）全部实测通过**。

### S1–S7 逐项实测结果

| 编号 | 状态 | 实测命令 | 关键输出摘录与结论 |
|---|---|---|---|
| S1 | **通过** | `orca orchestration worker-start --worktree current --agent codex --model gpt-6.2-sol --effort low --spec-file /tmp/owlgate-phase0/spec-s1.md --json`（在 Orca 终端 `term_12bf3c03-...` 内） | `{"ok":true,"result":{"dispatchId":"ctx_d5fca57c5852","taskId":"task_93a18931364e","runId":"run_43352086091f","runCreated":true,"state":"ready","agent":"codex","model":"gpt-6.2-sol","effort":"low","mode":"terminal","terminal":"term_e49a0b3e-4d88-427e-b4e7-d4d712161d25","workspace":"7a4c37b0-...::/home/Administrator/orca/workspaces/owlgate/trevally"}}` |
| S2 | **通过** | worker 写 `/tmp/owlgate-phase0/s2-conclusion.json` 并执行 `orca orchestration send --type worker_done --outcome succeeded ...`；随后 `orca orchestration worker-read --dispatch ctx_d5fca57c5852 --json` | 结论文件内容：`{"round":1,"verdict":"PASS","secret":"PHASE0-BANANA-42","summary":"Phase 0 S1/S2 probe complete"}`；`worker-read` 返回 `status:{"worker":"succeeded","terminal":"running","liveness":"live"}`、`projection.stage:{"worker":"succeeded","dispatch":"completed","detail":"settled","activity":"done"}`、`projection.outcome:"succeeded"`、`autoReleaseAt:"2026-12-07T13:20:31Z"`（默认约 2 分钟自动释放）。 |
| S3 | **不通过（非 Orca 终端不可行）** | `env -i HOME=... USER=... PATH=... orca orchestration worker-start --worktree current ... --json` 及 `--worktree path:/home/Administrator/orca/workspaces/owlgate/trevally ... --json` | 两者均 `rc=1`：`{"ok":false,"error":{"code":"no_active_sender_terminal","message":"Could not determine the calling terminal for this orchestration command. Pass --from with your own terminal's handle — another pane's handle would act on its mailbox — or run the command inside a live Orca terminal with ORCA_TERMINAL_HANDLE set."}}`。结论：`owlgate review` 必须在 Orca 终端内运行（或显式带 `--from`），`owlgate doctor` 必须检查 `ORCA_TERMINAL_HANDLE`。 |
| S4 | **通过** | `orca orchestration worker-start --terminal term_e49a0b3e-4d88-427e-b4e7-d4d712161d25 --spec-file /tmp/owlgate-phase0/spec-s4.md --keep-open --json`（复用原终端时不传 `--model`/`--effort` 且省略 `--worktree`） | 返回 `dispatchId:"ctx_9021e99830cc"`, `taskId:"task_4e4703606019"`, `runId:"run_43352086091f"`, `state:"ready"`, `terminal:"term_e49a0b3e-4d88-427e-b4e7-d4d712161d25"`, `keptOpen:true`。`worker-read` 确认 `sourceIdentity:"T6-vd9DjEXRDsLZosHDW5eAswdss7t5q"` 与 S1/S2 完全一致，且 worker 未读任何文件直接凭会话记忆写出 `{"round":2,"recalled_secret":"PHASE0-BANANA-42","same_session":true}` 并 `worker_done (succeeded)`。 |
| S5 | **部分可行** | `orca terminal show --terminal term_e49a0b3e-... --json` + `orca agent list --worktree current --json` + 检查 Orca 1.4.292 宿主 API 契约（无头 `orcad` 无插件服务） | **发现两类 ID**：(1) CLI 存活期：`terminal show` 的 `${tabId}:${leafId}`（`950a0dea-...:6032e59b-...`）与 `agent list` 的 `paneKey` 1:1 精确匹配（且 `title:"worker-task_93a18931364e"`），得到 `orcaSessionId:"904664da-057f-4405-b346-99664bb8242f"`；`worker-read` 仅给哈希 `sourceIdentity`。(2) 插件侧 `agent.listSessions`/`agent.resume` 使用 provider `sessionId`（如 Codex rollout `01a250a7-a2c9-77e3-bce9-70d6e5d52c9c`）：桌面插件存活期可通过 `agents.list({workspaceId})` 与 `agent.status.changed` 事件按 `terminalId`/`paneKey` 1:1 拿 `sessionId`；离线/关 tab 后兜底用 `agent.listSessions({workspaceId,limit:200})` 按 `workspaceId + agent + createdAt` 最近匹配（实测 rollout `createdAt` `13:18:13Z` 与 `worker-start` 返回约差 5s）。需在阶段 6 桌面 Orca 复验 `orca plugin dev request`。 |
| S6 | **部分可行（无头环境受限，需桌面端复验）** | `orca plugin dev load /tmp/owlgate-phase0/probe-plugin --json`；`orca terminal switch --terminal term_e49a0b3e-... --json` | 无头 `orca serve`（`orcad-server.js` 1.4.292 未初始化 `PluginService`）执行 `plugin list` / `plugin dev load` 均返回：`{"ok":false,"error":{"code":"runtime_error","message":"Plugin service is not available on this runtime"}}`；CLI `terminal switch`（调用 RPC `terminal.focus`）返回 `{"ok":true,"result":{"focus":{...,"navigated":false}}}`，与宿主契约一致（`terminal.focus` 仅桌面端有效）。`agent.resume` 与 `terminal.focus` 的 `orca plugin dev request` 实测需在阶段 6 桌面 Orca 完成。 |
| S7 | **通过** | worker 执行 `orca orchestration ask --question "Phase0 S7 probe: approve or block?" --options "approve,block" --json`；观测 `inbox` / `worker-show` / `terminal read`；执行 `orca orchestration reply --id msg_c5709fc43c50 --body "approve" --run run_43352086091f --from term_12bf3c03-... --json` | 问题落入 Run 协调员邮箱 `run:run_43352086091f`（任意进程可用 `orca orchestration inbox --terminal run:<runId> --full --json` 读到 `type:"question"`, `id:"msg_c5709fc43c50"`, `payload.options:["approve","block"]`），`worker-show`/`worker-read` 同步出现 `attention:["input"]`；纯 bash 作者终端未被直接注入字符（`delivered_at:null`；若作者终端为活 Agent TUI 则由 Orca 唤醒）。回答须由 Run 绑定终端（或显式 `--from <owner_handle>`，否则报 `consumer_fenced`）调用 `orca orchestration reply` -> 返回 `messageId:"msg_95418d0efd13"`，7s 内唤醒 worker 写出 `approve` 并完成 `worker_done`。 |

### 终端关闭与清理验证

- `orca terminal close --terminal term_e49a0b3e-4d88-427e-b4e7-d4d712161d25 --tab --json` -> `{"ok":true,"result":{"close":{"handle":"term_e49a0b3e-...","tabId":"950a0dea-...","closeMode":"tab","ptyKilled":false}}}`。
- 关闭 tab 后：`worker-read --dispatch ctx_d5fca57c5852 --json` 仍返回 `ok:true, status.worker:"succeeded", outcome:"succeeded"`；`agent show` 显示 `places:[]`；Codex 会话文件保留在磁盘可供历史恢复。

### 实施阶段关键约束（来自阶段 0 实测）

1. **Reviewer 复审保活**：`worker-start` 默认在 `worker_done` 后约 2 分钟自动释放终端；阶段 3 `owlgate review` 必须带 `--keep-open` 启动（`BLOCK` 时保留供复审 `--terminal` 复用，`PASS` 时显式执行 `orca terminal close --terminal <handle> --tab`）。复用 `--terminal` 时不传 `--model`、`--effort` 和 `--worktree`。
2. **`orca agent models` 必须传 `--agent <id>`**：不带 `--agent` 会返回 `invalid_argument: Missing required --agent`。
3. **S7 问答路由**：轮询 `worker-read`/`worker-show` 时检测 `attention` 含 `"input"`，读取 `orca orchestration inbox --terminal run:<runId> --full --json` 取出 `type:"question"`，自动处理或转人后用 `orca orchestration reply --id <msgId> --body <answer> --run <runId> --from <callerHandle>` 回传。

## Consequences

- `owlgate` 发布 `1.0.0` 破坏性大版本（单一 `major` changeset），在单一分支 `feat/v1-oracle-reviewer` 上按阶段 1–7 顺序交付。
- `src/ports/` 成为内核与适配器之间的唯一端口边界，所有 `orca` CLI 调用收口在 `src/adapters/orca-cli/`。
- S5/S6 中依赖桌面 Orca `PluginService` 的交互能力（`agent.resume`、`terminal.focus`、面板截图）在阶段 6 桌面 Orca 环境完成最终实测验收。

### Amendment — reviewer terminal lifetime

This supersedes the unconditional reviewer retention in follow-up item 1. A coordinator can exit while the reviewer continues. New reviewer dispatches omit `--keep-open`, so Orca runtimes with `orchestration.worker-auto-release.v1` release the tab about two minutes after accepting `worker_done`, even if the CLI exits. A normal PASS still requests immediate release, including the original dispatch on a reused terminal. Oracle behavior is unchanged.

For a non-closing decision, including BLOCK before arbitration or a reviewer question, the CLI requests `worker-keep-open` on the active dispatch. Unsupported or late retention can lose tab reuse on older hosts. Interactive review reports the failure and the next review can start a fresh session. Orca preserves earlier retention on reused tabs, so an interruption on an already retained terminal can still require explicit release. Automatic release neither records a verdict nor recovers an interrupted coordinator.

Opening a live terminal is independent of resuming a transcript. If the handle is stale, an open-only request looks for an exact session and falls back to the workspace when the terminal cannot be identified.

### Amendment — release on every settled round (2026-12-13)

This supersedes the BLOCK retention above. Retained BLOCK tabs stayed open for 14 minutes to 6.6 hours while authors fixed findings, and later rounds leaked the earlier dispatches. A settled round, `PASS` or `BLOCK` (including arbitration), now releases every dispatch of the case through `worker-release`, which archives the transcript and closes the tab. The next round starts a fresh reviewer with the prior blockers and the incremental diff (`re_review`); measured rounds took 41–82 s either way. Only a reviewer question keeps its tab, because the answer goes to the live worker. Session reuse via `--terminal`, `rotate_after_rounds`, and `rotate_after_tokens` therefore apply only to a question-retained reviewer; the keys stay valid for compatibility. `--skip`, policy skip/human, and arbitration also release all earlier rounds of the case; an unsettled question round is stopped first. An interrupted coordinator stops and then releases its active dispatch.
