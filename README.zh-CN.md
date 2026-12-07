# OwlGate

> [English README](./README.md)

**OwlGate v1** 是面向 **Orca**（`>= 1.4.292`）的 **Oracle + Reviewer 策略层与插件**。

OwlGate 不自建进程管理、worktree 池、隔离 HOME、本地签名标签或 PR 合并器；它把执行、会话历史与 token 统计完全交给 **Orca**，把合入拦截交给代码平台的 **`owlgate/review` 提交状态检查**，自身只负责三件事：

1. **什么时候审**：由 `.owlgate/policy.yaml` 声明式规则与 `policy/l2-rules.yaml` 确定性 L2 红线决定。
2. **派给哪个角色**：**Oracle**（方案评审 / L1 代理决策 / 争议仲裁）或 **Reviewer**（提交 diff 审查）。
3. **选哪个模型**：按候选表顺序挑选当前可用模型，支持 `prefer_cross`（默认跨家族优先，不可用时降级同家族并标明）、`require_cross` 与 `any`。

## 两个角色

| 角色 | 职责 | 选模型策略 | 会话方式 |
|---|---|---|---|
| **Oracle** | 编码前方案评审（`oracle plan`）、离线 L1 决策（`oracle decide`）、争议与连阻仲裁（`oracle arbitrate`） | `roles.oracle` 候选表第一个可用模型（默认 `xhigh`，不排除同家族） | 一问一会话 |
| **Reviewer** | 审查当前 worktree 的 `base..head` 提交 diff（`owlgate review`） | `roles.reviewer` 候选表，按 `review.reviewer_family` 控制跨家族策略 | 同分支通过 `--terminal` 复用，达轮数/token 上限后轮换，`PASS` 后自动关 tab |

## 快速开始

环境要求：**Node.js >= 24.0.0**、**Orca >= 1.4.292**。

```bash
# 1. 生成 .owlgate/policy.yaml、安装本地 pre-push 钩子、设置平台必需检查 owlgate/review
owlgate init

# 2. 检查 Orca 版本、终端句柄、可用模型、候选表、平台凭据与钩子
owlgate doctor

# 3. 用当前改动试跑策略（不派活、不写平台状态）
owlgate policy test

# 4. 在 Orca 终端内对当前 HEAD 发起审查
owlgate review

# 5. 查看某次提交或 case 命中的规则与选型依据
owlgate why HEAD
```

### 永不卡死（安全逃生口）

- `owlgate review` 任何非 0 退出时，最后一行都会直接输出可执行的放行命令：
  ```bash
  owlgate review --skip --reason "<原因>"
  ```
- 需要临时只提醒不拦截时，运行 `owlgate config set enforce false`（或编辑 `.owlgate/policy.yaml`）。
- `.owlgate/policy.yaml` 写错时，钩子与 `check-push` **不会**阻断 `git push`，只发通知提醒修复配置。

## v1 全部 CLI 命令

| 命令 | 说明 |
|---|---|
| `owlgate init` | 生成 `.owlgate/policy.yaml`、安装 `pre-push`、配置平台 `owlgate/review` 必需检查 |
| `owlgate doctor` | 检查 Orca 版本、`ORCA_TERMINAL_HANDLE`、可用模型、候选表、平台权限、钩子与旧台账清理提示 |
| `owlgate review [--pr <n>] [--timeout <min>] [--json]` | 在当前 worktree 派发 Reviewer 审查并写 `owlgate/review` 提交状态 |
| `owlgate review --skip --reason <text>` | 显式放行当前 HEAD（写 `success` 且描述含「用户跳过」，决策表记 `skipped`） |
| `owlgate oracle plan <file>` | 编码前方案评审（`APPROVE` / `REVISE`），记录方案哈希并在审查时附给 Reviewer |
| `owlgate oracle decide <file>` | `resting` 状态下对可逆 L1 选项做代理决策（`DECIDE` 附非空 `rollback_plan` / `ESCALATE_HUMAN`） |
| `owlgate oracle arbitrate <case_id>` | 对 `BLOCK` 逐条裁决 `upheld` / `overruled`，全部撤销后将 `owlgate/review` 改为 `success` |
| `owlgate dispute <case_id> <finding_id> --reason <text>` | 记录申辩；审查会话活着时转发给 Reviewer，达阈值自动进入 Oracle 仲裁 |
| `owlgate policy test [--event <e>] [--json]` | 用当前改动试跑策略，不派活、不写状态 |
| `owlgate why <sha\|case_id>` | 说明命中的规则、选中的模型与是否同家族降级（也可接管道 `policy test --json \| owlgate why`） |
| `owlgate status [--json]` | 列出各分支审查状态与近期 Oracle 记录 |
| `owlgate report [--since <iso>] [--json]` | 周期/晨间简报，供 Orca automation 定时调用 |
| `owlgate presence online\|resting` | 切换在线/休息状态（影响 `oracle decide`） |
| `owlgate pause` / `owlgate resume` | 暂停或恢复新派活 |
| `owlgate check-push --stdin` | 本地 `pre-push` 钩子入口 |
| `owlgate config show\|set\|path` | 查看或修改 `.owlgate/policy.yaml` |
| `owlgate version` | 输出版本与协议范围 |

### 统一退出码

`0` 成功 · `1` BLOCK 或 REVISE · `2` 前置条件不满足 · `3` 需人工处理 · `4` 无可用模型 · `5` 审查期间工作区或 HEAD 被篡改 · `10` 内部错误。

### 已移除的 v0 命令

旧命令（`submit`、`plan-review`、`decision`、`show`、`dismiss`、`verify-push`、`attest`、`merge`、`audit`、`ketchup`、`trail`、`insights`、`key`、`forge`、`self`）均已移除，不再保留别名；调用时直接报「未知命令」并提示对应 v1 新命令。

## Orca 插件面板

侧栏面板仅保留三个只读页签，不渲染对话内容：

- **Reviewer**：分支、结论、轮数、已仲裁/同家族标记、模型、`totalTokens`（直接从 Orca `agent.listSessions` 读取），点击行跳转或恢复原会话。
- **Oracle**：方案/决策/仲裁记录、结论、模型、`totalTokens`，点击跳转。
- **策略**：展示 Oracle/Reviewer 候选表与规则列表，提供「用当前改动试跑」按钮。

## 文档索引

- [快速上手](./docs/guide/getting-started.md)
- [代码平台集成（GitHub / GitLab / Gitea / generic-git）](./docs/guide/forges.md)
- [休息模式与自动化简报](./docs/guide/overnight-autopilot.md)
- [架构分层与策略扩展](./docs/guide/extending.md)
- [协议、Schema 与数据存储](./docs/protocol.md)
- [ADR-0003：Oracle + Reviewer 策略层重构](./docs/adr/0003-oracle-reviewer-policy-layer.md)
