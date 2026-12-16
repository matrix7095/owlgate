# ADR-0003: Oracle + Reviewer Policy Layer Refactor (owlgate v1.0.0)

- **Status**: Accepted
- **Date**: 2026-12-07
- **Author**: matrix7095
- **Source**: [Original implementation proposal, preserved in Git history](https://github.com/matrix7095/owlgate/blob/c68e8b58228b21631130b2750f81ecb43fe259b4/docs/design/v1-oracle-reviewer.md)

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

2026-12-07 在 Orca 1.4.292 的无头环境中完成首轮验证。保留影响设计的结论，省略机器路径、会话标识和原始回执。

| 场景 | 当时的验证结论 |
| --- | --- |
| S1、S2、S4 | 通过。可以派发任务、收取结论并在原终端延续会话。关闭终端后仍能读取完成状态。 |
| S3 | 缺少调用方身份时无法派发。项目后续增加了对 Orca 聊天会话的支持。 |
| S5、S6 | 终端标识和会话标识用途不同。无头环境无法验证桌面插件的恢复会话与切换焦点操作。 |
| S7 | 问题通过协调会话传递。协调方可以回复并唤醒等待中的任务。 |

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

## Follow-up: read-only protection diagnostics

The optional ForgePort inspection method lets doctor report actual GitHub requirements without invoking the mutating setup method. Other adapters keep their existing behavior. This is a configuration check only. A token, an installed local hook and a remote requirement are independent facts. A configured requirement alone does not verify the publisher or exclude bypass actors.
