# OwlGate

> [中文文档](./README.zh-CN.md)

**OwlGate v1** is a thin **policy layer and Orca plugin** for multi-agent **Oracle + Reviewer** workflows.

OwlGate does not run its own agent sandbox, worktree pool, signing keys, or PR merger. Instead, it delegates execution to **Orca** (`>= 1.4.292`) and delegates merge blocking to your **Git forge** via the `owlgate/review` commit status, focusing solely on three decisions:

1. **When to review** (declarative rules in `.owlgate/policy.yaml` and deterministic L2 guardrails in `policy/l2-rules.yaml`, plus composable role-scoped rubrics attached to dispatched runs across `owlgate/*`, `user/*`, and `repo/*`).
2. **Which role to dispatch** (**Oracle** vs **Reviewer**).
3. **Which agent and model to use** (ordered candidate chains with `prefer_cross` / `require_cross` / `any` family control and per-agent quota floors).

## Two Roles

| Role | Responsibility | Model Selection | Session Lifecycle |
|---|---|---|---|
| **Oracle** | Pre-coding plan review (`oracle plan`), L1 proxy decisions while resting (`oracle decide`), and dispute/deadlock arbitration (`oracle arbitrate`) | First available candidate in `roles.oracle` honoring `cross_family.oracle` (`prefer_cross` default, default effort `xhigh`) and quota floors | One session per question/case |
| **Reviewer** | Commit diff inspection (`base..head`) in the current worktree (`owlgate review`) | First available candidate in `roles.reviewer` honoring `cross_family.reviewer` (`prefer_cross` default) and quota floors | Released when each round settles (`PASS` or `BLOCK`); the next round starts a fresh reviewer with re-review context. Kept open only for a reviewer question |

## Composable Rubrics

Attach role-scoped review and planning rubrics without modifying core prompt templates:

- **Three namespaced tiers**: built-in `owlgate/*` (`policy/rubrics/*.md`), personal global `user/*` (`~/.config/owlgate/rubrics/*.md` or `%APPDATA%\owlgate\rubrics\*.md`), and repository custom `repo/*` (`.owlgate/rubrics/*.md`).
- **Four built-in rubrics** (enabled at `advisory` by default, with deterministic severity capping below `blocker`): `owlgate/reviewer-lean-diff`, `owlgate/reviewer-new-comments`, `owlgate/oracle-plan-sharpen`, and `owlgate/oracle-decide-premortem`.
- **Zero-token prechecks & stage budget**: pure declarative diff prechecks (`diff_new_comments`, `missing_companion_path`, `min_added_lines`) skip irrelevant rubrics before dispatch, and `rubrics.max_tokens_per_stage` (default `800`) deterministically trims overflow `advisory` rubrics while preserving `blocking` ones.
- **Anti-tamper guardrails (`INV-18`)**: during `review` and `oracle` runs, `repo/*` rubrics load strictly from the trusted `base_sha` git ref (`owlgate policy test` previews working-tree rubrics locally), and any change under `.owlgate/rubrics/**` or relaxation of a `blocking` rubric triggers deterministic L2 human escalation.

## Quick Start

Requirements: **Node.js >= 24.0.0** and **Orca >= 1.4.292** (supports `claude`, `codex`, `opencode`, `pi`, and `antigravity` coding agents).

Run `owlgate version` to check whether the CLI is already installed. If the command is missing, choose one package manager to install the CLI from a [GitHub release](https://github.com/matrix7095/owlgate/releases/latest). Replace `v4.2.0` with the release tag you want.

| Package manager | Install the CLI globally |
| --- | --- |
| pnpm | `pnpm add -g https://github.com/matrix7095/owlgate/archive/refs/tags/v4.2.0.tar.gz` |
| npm | `npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v4.2.0.tar.gz` |

Confirm the version with `owlgate version`, then open your repository in an Orca terminal or chat session.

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

### Progress, preconditions, and recovery

In an interactive terminal, both `owlgate review` and `owlgate oracle` (`plan`, `decide`, `arbitrate`) stream stage progress to stderr (round/stage, model, dispatch, validation, and publication) and report elapsed and remaining time about every 30 seconds while waiting. Redirecting stdout or stderr, or using `--json`, disables this progress.

Preconditions such as `--timeout`, missing input files, Git repository detection (`NOT_A_GIT_REPO`, with `--repo-root <dir>` guidance), and Orca caller context (`NO_ORCA_TERMINAL`) fail fast before opening SQLite or probing models, while `already_passed` and `carried_forward` `review` status syncs still work outside an Orca terminal. On failure, follow the suggested recovery step; JSON callers can read `error.details.recovery` and the optional `error.next_command`. For a blocked verdict, see `data.recovery` and `data.findings`. A manual override is separate and requires explicit authorization. It appears on the last line of plain-text failures and in `error.details.skipCommand` or `data.skipCommand`.

- Only use the following command when explicitly authorized.
  ```bash
  owlgate review --skip --reason "<reason>"
  ```
- If `.owlgate/policy.yaml` has a syntax/schema error (other than a retired key), `git push` is **not** blocked; Orca notifies you to fix the config.

For `owlgate why HEAD` or a reviewed SHA, `status` and `action` describe the matching round. An earlier commit can show `block` while `caseStatus` is now `pass`. Missing verdicts show `unknown`. For skipped rounds, `policySkip` identifies policy skips. Query by case ID for current status. Check `source` for a policy preview when no record matches.

### Preview a review

Run `owlgate policy test --explain` for the comparison range, risk, matching rule, candidate models, available quota and estimated rubric tokens. With `--json`, see `data.explanation`, `quota` and `oracleQuota`. The decision summary follows `owlgate why`. Explicit paths supply no real line counts. The preview starts no review and cannot predict session reuse.

During review, `data.scope` explains the actual range and prior commit when applicable. A re-review checks prior blockers and the incremental diff. A follow-up after a pass checks new changes. An unchanged commit, a verified clean sync (including pure-additive test/doc conflicts, path-only skippable post-pass deltas, and empty landed diffs), can reuse a pass without dispatching and folds into the existing case. Configure `review.max_concurrent_per_agent` (default `2`) to bound cross-worktree agent concurrency and `review.generated_paths` (L2-guarded) for repo-specific generated directories. `reusedSession` describes the reviewer terminal separately.

## CLI Reference (v1)

Use `owlgate --help`, `owlgate <command> --help`, or `owlgate <command> <subcommand> --help` to inspect structured flags and examples without running commands; mistyped commands, subcommands, and flags show near-miss `"Did you mean ...?"` suggestions. Use `owlgate --version` to check the CLI version.

| Command | Description |
|---|---|
| `owlgate init` | Create `.owlgate/policy.yaml`, install `pre-push` hook, configure `owlgate/review` required status |
| `owlgate doctor` | Verify Orca version, `ORCA_TERMINAL_HANDLE` / `ORCA_AGENT_SESSION_ID`, models, candidate chains, forge token, and hooks |
| `owlgate review [--base <ref>] [--pr <n>] [--force] [--timeout <min>] [--json]` | Run Reviewer on current HEAD via Orca orchestration |
| `owlgate review --skip --reason <text>` | Explicitly approve current HEAD (`owlgate/review = success`, description prefixed with `User skipped:`) |
| `owlgate oracle plan <file> [--note <rationale>] [--force]` | Pre-coding plan review (`APPROVE` / `REVISE`); approved plan hash is attached to Reviewer specs |
| `owlgate oracle decide <file>` | L1 proxy decision while `resting` (`DECIDE` with non-empty `rollback_plan` / `ESCALATE_HUMAN`) |
| `owlgate oracle arbitrate <case_id>` | Per-finding `upheld` / `overruled` arbitration; all `overruled` updates `owlgate/review = success` |
| `owlgate dispute <case_id> <finding_id> --reason <text> [--arbitrate]` | Record an author dispute; forwards to live Reviewer or triggers Oracle arbitration |
| `owlgate policy test [--event <e>] [--stage <review\|plan\|decide>] [--paths <p1,p2>] [--explain] [--json]` | Dry-run policy rules, model selection, and active rubrics/prechecks on current diff |
| `owlgate why <sha\|case_id>` | Explain matched rule, selected model, and same-family fallback (or pipe from `policy test --json`) |
| `owlgate status [--all] [--short] [--attention] [--limit <N\|all>] [--compact] [--include-policy] [--repo-root <dir>] [--json]` | List current branch review states and recent Oracle cases |
| `owlgate report [--since <iso> \| --days <n>] [--project] [--repo-root <dir>] [--usage] [--json]` | Period/morning or 30-day project quality summary (first-pass rate, hotspot files, and disputed rubric overrule counts) |
| `owlgate presence status\|resting\|online\|revoke\|test-script` | Inspect delegation state, grant/revoke TTL-bounded leases, or test a custom availability script |
| `owlgate decide-review <case_id> --accept\|--rollback` | Accept or roll back an Oracle delegated L1 decision |
| `owlgate pause` / `owlgate resume` | Pause or resume new dispatches |
| `owlgate check-push --stdin` | Local `pre-push` hook entrypoint |
| `owlgate config show\|set\|unset\|promote\|path\|rubric-init` | Inspect or edit layered global and repository policy files, or scaffold a repo rubric |
| `owlgate guidance install\|uninstall\|on\|off\|status` | Manage user-level non-blocking agent reminder hooks (`claude`, `antigravity` / `agy`, `codex`, `opencode`, `pi`) |
| `owlgate badge status\|on\|off\|style\|set` | Configure live Orca worktree status badges (`emoji` / `minimal` / `text`) |
| `owlgate quotas [--json]` | Show live per-agent subscription quotas from Orca (`orca account list --json`) |
| `owlgate remind` | Experimental non-blocking hook entrypoint for just-in-time Oracle/Reviewer reminders |
| `owlgate upgrade [--check] [--version]` | Check the latest OwlGate CLI release and print manual upgrade instructions |
| `owlgate version` | Print CLI version and protocol range |

### Unified Exit Codes

`0` success · `1` `BLOCK` / `REVISE` · `2` precondition failure · `3` human decision required · `4` no matching model available · `5` post-review worktree tamper detected · `10` internal error.

`owlgate status --repo-root <path>` rejects an invalid repository. With `--all`, the host summary remains available with a warning. If Git cannot identify a base, the CLI omits the comparison and explains why.

Reports count all cases updated and delegated decisions created since the cutoff. Plan coverage uses recorded approvals available when the review began. `reviews.unconfirmed` is a subset of `withoutApprovedPlan`. See `planCoverage[].unconfirmed` for missing evidence.

### Reading the morning report

`owlgate report` starts with cases needing attention and pending delegated decisions. The cutoff applies to case updates, round starts and decision creation separately. Repeated blocks can belong to a case that has since passed. Dispatched reviewer rounds count each stored round once, including when the worker retried it. The session reuse estimate compares consecutive reviewer session IDs or terminal handles. A carried pass requires no reviewer dispatch. Model times sum measured rounds. The overrule fraction describes recorded rulings and does not establish the true error rate.

Use `owlgate report --usage` to estimate whole-session token totals from local transcripts. The estimate can include activity outside the window. It excludes unmatched IDs and sessions with missing or multiple model names. Missing totals are unknown. The default report reads the ledger only.

### Check what needs attention

Use `owlgate status --short` for one row per worktree in the latest 100 cases. `owlgate status --all --attention` narrows that history to blocked worktrees, errors, tampering and requests for human input. Use `owlgate why <case_id>` to inspect a result. The interactive case view lists unresolved blockers with file locations when available.

The default window is 100 cases. Use `--limit 500` for a larger window or `owlgate status --all --attention --limit all` to scan every case across local repositories. Full scans can take more time and memory. The summary still shows one result per worktree. Among active requests with the same attention verdict, the newest takes priority. JSON includes `limit` (a positive integer or `"all"`) and `hasMore` for omitted older cases.

Both views are read-only. They skip badges, policy scripts, model discovery, transcripts, diff statistics and 30-day reports. Use `--all` outside a checkout. An explicitly invalid `--repo-root` always fails in these views. Add `--json` for structured rows. Use the original status command for `--compact` or `--include-policy`. A recorded verdict describes history. The push gate still evaluates the commit being pushed.

The panel uses the same attention filter on the project and host lists. Its totals still cover the full scope. Open a worktree and use Back to return to the filtered list.

## Orca Plugin Panel

The sidebar panel (`src/apps/plugin/panel.tsx`) acts as a quiet inspector following Orca's active worktree without duplicating conversation logs, and ships with compile-time bilingual UI (`English` / `Simplified Chinese`, following Orca locale or manual override):

- **Timeline view (3 scopes: `Worktree` / `Project` / `Host`)**:
  - **Sync and next steps**. Paired worktrees show when the timeline last synced. Saving settings does not reset that time. When the latest step needs human input, the worktree view suggests what to do. For recorded reviewer questions, Open terminal attempts to focus the existing terminal without restarting the agent. Older records use general guidance.
  - **Worktree**: reverse-chronological pipeline of Oracle plan reviews, Reviewer rounds, findings raised/resolved, disputes/arbitrations, model, duration, and `totalTokens`. Clicking a step expands finding fix criteria, evidence, repro commands, remaining prior blockers, copyable `owlgate why` recovery commands for blocked/human steps, direct session jump (`agent.resume` or terminal focus), and clickable file links (`editor.open`). Empty worktrees show an event-driven policy preview for the current diff.
  - **Project & Host**: roll-up views across worktrees in the current repository or across all repositories on the selected host, plus a collapsible **Last 30 days** project quality summary (reviews, first-pass rate, average rounds, median round time, multi-round blockers, frequent hotspot files, and rubric hit/overruled counts).
  - **Header, status bar & footer controls**: switch between the local machine and paired Orca environments (`env:<name>`), toggle the sidebar from the Orca status bar (`Mod+Alt+G`), grant or revoke time-bounded **delegation leases** (`Delegate` / `Revoke lease`), pause or resume dispatches, and open **Settings**. Persistent status notices (offline, CLI missing/outdated, policy errors) stay distinct from transient action receipts.
- **Settings view (2 sub-tabs)**:
  - **Policy**: edit layered global and repository policy (`cross_family`, ordered Oracle / Reviewer candidate chains with effort levels, cached-model fallback with login-renewal/signed-out hints, round/token limits) with inline field validation and a docked Save/Discard bar, manage composable **Rubrics** (`owlgate/*`, `user/*`, `repo/*` enforcement levels, stage token budget, and local template creation), configure per-agent **Quota Floor** (`quotas`), configure **Delegation** quiet windows (`IANA timezone`) and custom availability scripts, run a live **dry-run** (`policy test`), and write changes locally or on a paired host.
  - **Host & System**: manage **Agent Auto-Guidance** hooks (`guidance`, including `pi`), toggle live **worktree status badges** (`badge`), choose UI language (`Auto` / `English` / `Simplified Chinese`), inspect plugin/CLI versions, install or reinstall the bundled CLI on local or paired hosts (with automatic idle cleanup for helper sync/model/install tabs), check GitHub release tags (read-only), and inspect/copy/export/clear redacted diagnostic logs.

### Paired-Host Execution & Files Written Outside the Plugin Directory

- **Paired-host terminal execution**: When you target a paired Orca environment (`env:<name>`), the plugin worker runs `owlgate ... --json` commands inside a temporary Orca terminal (`orca terminal create` / `read` / `close`) on that paired host to load status, dry-run policies, save `.owlgate/policy.yaml`, and update `presence` / `pause` (paired remote hosts must run a matching CLI protocol; outdated CLIs prompt you to sync). When you click **Install / Reinstall CLI** for a paired host, the plugin streams the reviewed CLI, policy/rubric, and prompt files already bundled inside the installed plugin package over that terminal and verifies their SHA-256 digest in a staging directory before moving them into place — it does **not** download executable code from GitHub at runtime.
- **PATH shims & state written outside the plugin directory**:
  - **Local Linux / macOS**:
    - `~/.local/bin/owlgate`: executable PATH shim marked with `# owlgate-plugin-shim` pointing to the plugin's bundled `bin/owlgate.mjs`. Existing unmanaged files or symlinks without the marker are never overwritten.
    - `~/.local/state/owlgate/`: local SQLite state (`owlgate.v1.sqlite`) and exported diagnostic logs (`logs/owlgate-diag-*.log`).
  - **Local Windows**:
    - `%LOCALAPPDATA%\owlgate\owlgate.cmd`: PATH shim marked with `rem owlgate-plugin-shim`. Existing unmanaged scripts or symlinks without the marker are never overwritten.
    - `%USERPROFILE%\.local\state\owlgate\`: local SQLite state and exported diagnostic logs.
  - **Paired remote Linux / macOS** (created only when you explicitly install/sync the CLI on that paired host):
    - `~/.local/share/owlgate/`: synced bundled CLI (`bin/`), default policies & built-in rubrics (`policy/`, `policy/rubrics/`), and prompt templates (`prompts/`).
    - `~/.local/bin/owlgate`: executable PATH shim marked with `# owlgate-plugin-shim` (existing unmanaged binaries or symlinks are preserved untouched).
  - **Paired remote Windows** (created only when you explicitly install/sync the CLI on that paired host):
    - `%LOCALAPPDATA%\owlgate\`: synced bundled CLI (`bin/`), default policies & built-in rubrics (`policy/`, `policy/rubrics/`), prompt templates (`prompts/`), and marker-guarded `owlgate.cmd`.
  - **Per-repository files** (created only when you run `owlgate init`, create a repo rubric template, or save policy settings):
    - `.owlgate/policy.yaml`, optional custom rubrics under `.owlgate/rubrics/*.md`, and either `.git/hooks/pre-push` or an `owlgate` command entry (`run: owlgate check-push --stdin`) under `pre-push:` in `lefthook.yml` when Lefthook is used.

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
  policy/rubrics/reviewer-lean-diff.md policy/rubrics/reviewer-new-comments.md \
  policy/rubrics/oracle-plan-sharpen.md policy/rubrics/oracle-decide-premortem.md \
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
  'policy\rubrics\reviewer-lean-diff.md', 'policy\rubrics\reviewer-new-comments.md',
  'policy\rubrics\oracle-plan-sharpen.md', 'policy\rubrics\oracle-decide-premortem.md',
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
- [ADR-0010: Composable Rubrics](./docs/adr/0010-composable-rubrics.md)
- [ADR-0012: Drop Legacy Compatibility Shims](./docs/adr/0012-drop-legacy-compat-and-simplify-architecture.md)
- [ADR-0014: Multi-Worktree Re-Review & Concurrency](./docs/adr/0014-multi-worktree-rereview-and-concurrency.md)
- [Maintaining Showcase Docs & Plugin Assets](./docs/guide/maintaining-showcase.md)

<!-- owlgate:showcase-synced 4.2.0 -->
