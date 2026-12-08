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

侧栏面板（`src/apps/plugin/panel.tsx`）采用两栏主视图加底部设置入口，不重复渲染对话内容：

- **主视图（2 个页签）**：
  - **Reviewer**：展示分支、结论、轮数、已仲裁/同家族标记、模型与 `totalTokens`（直接从 Orca `agent.listSessions` 读取），点击行聚焦运行中终端、通过 `agent.resume` 恢复已结束会话，或回退打开工作区。
  - **Oracle**：展示方案/决策/仲裁记录、结论、模型与 `totalTokens`，支持点击跳转。
  - **主机与底栏控制**：切换本机与已配对的 Orca 远程环境（`env:<name>`）、切换仓库、刷新状态、暂停/恢复派发、安装或同步插件内置 CLI，以及打开右下角「设置」。
- **设置视图（3 个子页签）**：
  - **模型**：读取 Orca 可用模型目录，交互编辑 Oracle 与 Reviewer 候选链及思考强度。
  - **策略**：查看规则摘要、执行「试跑当前改动」、调整 `enforce`、跨家族策略、轮数/token 上限与 `presence`（在线/休息托管），并将配置保存到本机或配对主机的 `.owlgate/policy.yaml`。
  - **系统**：查看插件与 CLI 版本、在本机或配对主机安装/重装插件内置 CLI、只读检查 GitHub 新版本标签、查看/复制/导出/清空脱敏排查日志，以及查看提示词模板。

### 配对主机执行与插件目录外写入说明

- **配对主机终端执行**：切换到配对环境（`env:<name>`）时，插件会在该主机临时打开 Orca 终端（`orca terminal create` / `read` / `close`）执行 `owlgate ... --json` 以读取状态、试跑策略、保存 `.owlgate/policy.yaml` 或切换 `presence` / `pause`。点击「安装 / 重装 CLI」时，插件直接将当前插件包内已经审核的 CLI、策略与提示词文件经该终端流式同步到远端，并在临时 staging 目录校验 SHA-256 后再原子替换，**不会**在运行时从 GitHub 下载可执行代码。
- **插件目录外写入的 PATH shim 与状态文件**：
  - **本机 Linux / macOS**：
    - `~/.local/bin/owlgate`：带 `# owlgate-plugin-shim` 标记的 PATH shim，指向插件内置 `bin/owlgate.mjs`；若目标路径已存在无该标记的文件或符号链接，绝不覆盖。
    - `~/.local/state/owlgate/`：本机 SQLite 状态库（`owlgate.v1.sqlite`）与导出的排查日志（`logs/owlgate-diag-*.log`）。
  - **本机 Windows**：
    - `%LOCALAPPDATA%\owlgate\owlgate.cmd`：带 `rem owlgate-plugin-shim` 标记的 PATH shim；若已存在无标记的脚本或符号链接，绝不覆盖。
    - `%USERPROFILE%\.local\state\owlgate\`：本机 SQLite 状态库与导出的排查日志。
  - **配对远端 Linux / macOS**（仅在手动触发远端安装/同步 CLI 时写入）：
    - `~/.local/share/owlgate/`：同步的插件内置 CLI（`bin/`）、默认策略（`policy/`）与提示词模板（`prompts/`）。
    - `~/.local/bin/owlgate`：带 `# owlgate-plugin-shim` 标记的 PATH shim（保留已存在的非插件管理文件或符号链接）。
  - **配对远端 Windows**（仅在手动触发远端安装/同步 CLI 时写入）：
    - `%LOCALAPPDATA%\owlgate\`：同步的插件内置 CLI（`bin/`）、默认策略（`policy/`）、提示词模板（`prompts/`）及带标记保护的 `owlgate.cmd`。
  - **仓库级文件**（仅在执行 `owlgate init` 或保存策略时写入）：
    - `.owlgate/policy.yaml`，以及 `.git/hooks/pre-push`（若仓库使用 Lefthook，则在 `lefthook.yml` 的 `pre-push:` 下追加 `owlgate` 条目 `run: owlgate check-push --stdin`）。

### 卸载与清理

1. 在 Orca 中卸载插件（执行 `orca plugin uninstall owlgate` 或在插件管理界面卸载）。
2. 在本机（以及曾通过面板安装过 CLI 的配对远端主机）仅清理校验过归属标记的普通文件 PATH shim、OwlGate 同步子目录与可选状态目录（绝不删除符号链接或非插件管理的文件）：

**Linux / macOS：**

```bash
# 1. 仅当 ~/.local/bin/owlgate 是普通文件（非符号链接）且包含归属标记行时才删除
if [ -f ~/.local/bin/owlgate ] && [ ! -L ~/.local/bin/owlgate ] && grep -Fxq '# owlgate-plugin-shim' ~/.local/bin/owlgate; then
  rm -f ~/.local/bin/owlgate
fi
# 2. 仅删除 OwlGate 同步的清单文件（不跟随符号链接、不删除用户自建文件），目录为空时再删除空目录
for rel in \
  bin/owlgate.mjs bin/owlgate.bundle.mjs \
  policy/default.yaml policy/l2-rules.yaml \
  prompts/reviewer.md prompts/oracle-plan.md prompts/oracle-decide.md prompts/oracle-arbitrate.md; do
  sub="${rel%%/*}"
  p="$HOME/.local/share/owlgate/$rel"
  if [ ! -L "$HOME/.local/share/owlgate" ] && [ ! -L "$HOME/.local/share/owlgate/$sub" ] && [ -f "$p" ] && [ ! -L "$p" ]; then
    rm -f "$p"
  fi
done
rmdir ~/.local/share/owlgate/bin ~/.local/share/owlgate/policy ~/.local/share/owlgate/prompts ~/.local/share/owlgate 2>/dev/null || true
```

**Windows（PowerShell）：**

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
  'prompts\reviewer.md', 'prompts\oracle-plan.md', 'prompts\oracle-decide.md', 'prompts\oracle-arbitrate.md'
)
if ((Test-Path -LiteralPath $ogDir -PathType Container) -and -not ((Get-Item -LiteralPath $ogDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
  foreach ($rel in $manifestFiles) {
    $subDir = Join-Path $ogDir ($rel.Split('\')[0])
    $p = Join-Path $ogDir $rel
    if ((Test-Path -LiteralPath $subDir -PathType Container) -and -not ((Get-Item -LiteralPath $subDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      if (Test-Path -LiteralPath $p -PathType Leaf) {
        $f = Get-Item -LiteralPath $p -Force
        if (-not ($f.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
          Remove-Item -LiteralPath $p -Force
        }
      }
    }
  }
  foreach ($dir in (Join-Path $ogDir 'bin'), (Join-Path $ogDir 'policy'), (Join-Path $ogDir 'prompts'), $ogDir) {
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
   - 若该仓库将彻底停用 OwlGate 且此前由 `owlgate init` 将 `owlgate/review` 设为默认分支的必需状态检查，请在代码平台（GitHub / GitLab / Gitea）的分支保护设置中移除 `owlgate/review`，避免后续 PR 因等待已停用的状态检查而无法合入。

## 文档索引

- [快速上手](./docs/guide/getting-started.md)
- [代码平台集成（GitHub / GitLab / Gitea / generic-git）](./docs/guide/forges.md)
- [休息模式与自动化简报](./docs/guide/overnight-autopilot.md)
- [架构分层与策略扩展](./docs/guide/extending.md)
- [协议、Schema 与数据存储](./docs/protocol.md)
- [ADR-0003：Oracle + Reviewer 策略层重构](./docs/adr/0003-oracle-reviewer-policy-layer.md)
