# OwlGate

> [中文文档](./README.zh-CN.md)

**OwlGate v1** is a thin **policy layer and Orca plugin** for multi-agent **Oracle + Reviewer** workflows.

OwlGate does not run its own agent sandbox, worktree pool, signing keys, or PR merger. Instead, it delegates execution to **Orca** (`>= 1.4.292`) and delegates merge blocking to your **Git forge** via the `owlgate/review` commit status, focusing solely on three decisions:

1. **When to review** (declarative rules in `.owlgate/policy.yaml` + deterministic L2 guardrails in `policy/l2-rules.yaml`).
2. **Which role to dispatch** (**Oracle** vs **Reviewer**).
3. **Which agent and model to use** (ordered candidate chains with `prefer_cross` / `require_cross` / `any` family control).

## Two Roles

| Role | Responsibility | Model Selection | Session Lifecycle |
|---|---|---|---|
| **Oracle** | Pre-coding plan review (`oracle plan`), L1 proxy decisions while resting (`oracle decide`), and dispute/deadlock arbitration (`oracle arbitrate`) | First available candidate in `roles.oracle` (default effort `xhigh`, no family exclusion) | One session per question/case |
| **Reviewer** | Commit diff inspection (`base..head`) in the current worktree (`owlgate review`) | First available candidate in `roles.reviewer` honoring `review.reviewer_family` (`prefer_cross` default) | Reused per branch via `--terminal` until `rotate_after_rounds` / `rotate_after_tokens`, closed on `PASS` |

## Quick Start

Requirements: **Node.js >= 24.0.0** and **Orca >= 1.4.292**.

```bash
# 1. Initialize .owlgate/policy.yaml, install local pre-push hook, and set `owlgate/review` as required status check
owlgate init

# 2. Verify Orca version, available models, candidate chains, forge permissions, and hooks
owlgate doctor

# 3. Dry-run your policy against the current diff (no dispatch, no status write)
owlgate policy test

# 4. Run Reviewer on the current HEAD (inside an Orca terminal)
owlgate review

# 5. Inspect why a rule/model was chosen
owlgate why HEAD
```

### Escape Hatches (Never Deadlocking)

- Every non-zero exit of `owlgate review` prints a ready-to-run skip command on its last line:
  ```bash
  owlgate review --skip --reason "<reason>"
  ```
- Set `enforce: false` in `.owlgate/policy.yaml` (or run `owlgate config set enforce false`) to downgrade hooks and `check-push` to warn-only.
- If `.owlgate/policy.yaml` has a syntax/schema error, `git push` is **not** blocked; Orca notifies you to fix the config.

## CLI Reference (v1)

| Command | Description |
|---|---|
| `owlgate init` | Create `.owlgate/policy.yaml`, install `pre-push` hook, configure `owlgate/review` required status |
| `owlgate doctor` | Verify Orca version, `ORCA_TERMINAL_HANDLE`, models, candidate chains, forge token, and hooks |
| `owlgate review [--pr <n>] [--timeout <min>] [--json]` | Run Reviewer on current HEAD via Orca orchestration |
| `owlgate review --skip --reason <text>` | Explicitly approve current HEAD (`owlgate/review = success`, description prefixed with `用户跳过`) |
| `owlgate oracle plan <file>` | Pre-coding plan review (`APPROVE` / `REVISE`); approved plan hash is attached to Reviewer specs |
| `owlgate oracle decide <file>` | L1 proxy decision while `resting` (`DECIDE` with non-empty `rollback_plan` / `ESCALATE_HUMAN`) |
| `owlgate oracle arbitrate <case_id>` | Per-finding `upheld` / `overruled` arbitration; all `overruled` updates `owlgate/review = success` |
| `owlgate dispute <case_id> <finding_id> --reason <text>` | Record an author dispute; forwards to live Reviewer or triggers Oracle arbitration |
| `owlgate policy test [--event <e>] [--json]` | Dry-run policy rules and model selection on current diff |
| `owlgate why <sha\|case_id>` | Explain matched rule, selected model, and same-family fallback (or pipe from `policy test --json`) |
| `owlgate status [--json]` | List current branch review states and recent Oracle cases |
| `owlgate report [--since <iso>] [--json]` | Period/morning summary for Orca automations |
| `owlgate presence online\|resting` | Set presence state (governs `oracle decide`) |
| `owlgate pause` / `owlgate resume` | Pause or resume new dispatches |
| `owlgate check-push --stdin` | Local `pre-push` hook entrypoint |
| `owlgate config show\|set\|path` | Inspect or edit `.owlgate/policy.yaml` |
| `owlgate version` | Print CLI version and protocol range |

### Unified Exit Codes

`0` success · `1` `BLOCK` / `REVISE` · `2` precondition failure · `3` human decision required · `4` no matching model available · `5` post-review worktree tamper detected · `10` internal error.

### Removed v0 Commands

Invoking any removed v0 command (`submit`, `plan-review`, `decision`, `show`, `dismiss`, `verify-push`, `attest`, `merge`, `audit`, `ketchup`, `trail`, `insights`, `key`, `forge`, `self`) exits with code `1` (`未知命令`) and prints the exact v1 replacement command.

## Orca Plugin Panel

The sidebar panel (`src/apps/plugin/panel.tsx`) is an interactive control panel without duplicating conversation logs:

- **Main view (2 tabs)**:
  - **Reviewer**: branch, verdict, round count, arbitration/same-family badges, model, and `totalTokens` (read from Orca `agent.listSessions`). Clicking a row focuses a running terminal, resumes an ended session via `agent.resume`, or opens the worktree if history is gone.
  - **Oracle**: plan/decision/arbitration cases with conclusion, model, `totalTokens`, and session jump.
  - **Host & footer controls**: switch between the local machine and paired Orca environments (`env:<name>`), select repository workspaces, refresh snapshots, toggle dispatch pause/resume, install/sync the bundled CLI, and open **Settings**.
- **Settings view (3 sub-tabs)**:
  - **Models**: inspect available agent models reported by Orca and edit ordered Oracle / Reviewer candidate chains and effort levels.
  - **Policy**: review declarative rules, run a live **"试跑当前改动"** dry-run, toggle `enforce`, cross-family policy, round/token limits, and `presence` (`online` / `resting`), and write changes to `.owlgate/policy.yaml` locally or on a paired remote host.
  - **System**: inspect plugin/CLI versions, install or reinstall the bundled CLI on local or paired hosts, check for newer GitHub releases (read-only metadata lookup), inspect/copy/export/clear redacted diagnostic logs, and view prompt templates.

### Paired-Host Execution & Files Written Outside the Plugin Directory

- **Paired-host terminal execution**: When you target a paired Orca environment (`env:<name>`), the plugin worker runs `owlgate ... --json` commands inside a temporary Orca terminal (`orca terminal create` / `read` / `close`) on that paired host to load status, dry-run policies, save `.owlgate/policy.yaml`, and update `presence` / `pause`. When you click **Install / Reinstall CLI** for a paired host, the plugin streams the reviewed CLI and policy/prompt files already bundled inside the installed plugin package over that terminal and verifies their SHA-256 digest in a staging directory before moving them into place — it does **not** download executable code from GitHub at runtime.
- **PATH shims & state written outside the plugin directory**:
  - **Local Linux / macOS**:
    - `~/.local/bin/owlgate`: executable PATH shim marked with `# owlgate-plugin-shim` pointing to the plugin's bundled `bin/owlgate.mjs`. Existing unmanaged files or symlinks without the marker are never overwritten.
    - `~/.local/state/owlgate/`: local SQLite state (`owlgate.v1.sqlite`) and exported diagnostic logs (`logs/owlgate-diag-*.log`).
  - **Local Windows**:
    - `%LOCALAPPDATA%\owlgate\owlgate.cmd`: PATH shim marked with `rem owlgate-plugin-shim`. Existing unmanaged scripts or symlinks without the marker are never overwritten.
    - `%USERPROFILE%\.local\state\owlgate\`: local SQLite state and exported diagnostic logs.
  - **Paired remote Linux / macOS** (created only when you explicitly install/sync the CLI on that paired host):
    - `~/.local/share/owlgate/`: synced bundled CLI (`bin/`), default policies (`policy/`), and prompt templates (`prompts/`).
    - `~/.local/bin/owlgate`: executable PATH shim marked with `# owlgate-plugin-shim` (existing unmanaged binaries or symlinks are preserved untouched).
  - **Paired remote Windows** (created only when you explicitly install/sync the CLI on that paired host):
    - `%LOCALAPPDATA%\owlgate\`: synced bundled CLI (`bin/`), default policies (`policy/`), prompt templates (`prompts/`), and marker-guarded `owlgate.cmd`.
  - **Per-repository files** (created only when you run `owlgate init` or save policy settings):
    - `.owlgate/policy.yaml`, and either `.git/hooks/pre-push` or an `owlgate` command entry (`run: owlgate check-push --stdin`) under `pre-push:` in `lefthook.yml` when Lefthook is used.

### Uninstalling & Cleaning Up

1. Uninstall the plugin from Orca (`orca plugin uninstall owlgate` or via the Orca Plugins UI).
2. Remove only the plugin-managed PATH shim (after verifying it is a regular file containing the ownership marker, never deleting symlinks or unmanaged binaries), OwlGate's synced subdirectories, and optional state/logs on your local machine (and on any paired remote host where you installed the CLI):

**Linux / macOS:**

```bash
# 1. Remove the PATH shim only if it is a regular file (not a symlink) owned by OwlGate
if [ -f ~/.local/bin/owlgate ] && [ ! -L ~/.local/bin/owlgate ] && grep -Fxq '# owlgate-plugin-shim' ~/.local/bin/owlgate; then
  rm -f ~/.local/bin/owlgate
fi
# 2. Remove only OwlGate's synced manifest files (never following symlinks or deleting user files)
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

**Windows (PowerShell):**

```powershell
$ogDir = Join-Path $env:LOCALAPPDATA "owlgate"
# 1. Remove owlgate.cmd only if it is a regular file (not a symlink) containing the ownership comment
$shim = Join-Path $ogDir "owlgate.cmd"
if (Test-Path -LiteralPath $shim -PathType Leaf) {
  $item = Get-Item -LiteralPath $shim -Force
  if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    if ((Get-Content -LiteralPath $shim) -contains 'rem owlgate-plugin-shim') {
      Remove-Item -LiteralPath $shim -Force
    }
  }
}
# 2. Remove only OwlGate's synced manifest files (never following symlinks or deleting user files)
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

**Optional — erase local review state & exported diagnostic logs** (only run if you do not want to keep review history):

```bash
# Linux / macOS
rm -rf ~/.local/state/owlgate
```

```powershell
# Windows (PowerShell)
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue "$env:USERPROFILE\.local\state\owlgate"
```

3. In repositories where you ran `owlgate init`, optionally remove `.owlgate/policy.yaml` and clean up hooks and branch protection:
   - If the repository uses **Lefthook** (`lefthook.yml`), remove only the `owlgate` (`run: owlgate check-push --stdin`) command entry under `pre-push:` while keeping your other hooks intact (and re-run `lefthook install` if needed).
   - Otherwise, remove `.git/hooks/pre-push` only if it invokes `owlgate check-push` (or remove only the `owlgate` line if you share the hook with other checks).
   - If you are retiring OwlGate completely on the repository and `owlgate init` configured `owlgate/review` as a required branch-protection status check, remove `owlgate/review` from the default branch's required status checks in your Git forge (GitHub / GitLab / Gitea) so pull requests are not blocked waiting for it.

## Documentation

- [Getting Started](./docs/guide/getting-started.md)
- [Forge Integrations (GitHub / GitLab / Gitea / generic-git)](./docs/guide/forges.md)
- [Resting Mode & Automations](./docs/guide/overnight-autopilot.md)
- [Architecture & Extending Policy](./docs/guide/extending.md)
- [Protocol, Schemas & Storage](./docs/protocol.md)
- [ADR-0003: Oracle + Reviewer Policy Layer](./docs/adr/0003-oracle-reviewer-policy-layer.md)
