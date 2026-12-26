# First review in Orca

This page takes a person from an installed CLI to the first reviewed commit. Start with the [installation instructions](../../README.md#quick-start). The simplest way is to ask your agent to set up OwlGate: it follows [Set up a project](./agent-workflow.md#set-up-a-project) and drafts the project scope with you. Agents start with [How agents work with OwlGate](./agent-workflow.md). To inspect an existing project, run `owlgate policy test --explain` first.

## Prerequisites

- **Node.js >= 24.0.0** (uses built-in `node:sqlite`)
- **Orca >= 1.4.292** with at least one installed coding agent (`claude`, `codex`, `opencode`, `pi`, or `antigravity`)
- Run `owlgate review` and `owlgate oracle` from **inside an Orca terminal or chat session** (`ORCA_TERMINAL_HANDLE` or `ORCA_AGENT_SESSION_ID` set)

## 1. Initialize a repository with the owner's authorization

```bash
owlgate init
```

`owlgate init` installs a local `pre-push` Git hook invoking `owlgate check-push --stdin`. It reminds about unreviewed commits and never stops a push. When you push a reviewed commit that is checked out to a branch of `origin`, the hook also publishes `owlgate/review` within a minute. With Lefthook, it adds one command to your Lefthook file for you to commit. It creates no policy file: settings come from the global and built-in defaults until you save a repository setting.

It does not change branch rules. To make reviews mandatory, [require `owlgate/review` on your Git host](./forges.md#reminders-and-optional-enforcement).

It also reports whether the default branch has a `## Project Scope` (`data.scope`); `owlgate doctor` reports the same without writing. Scope edits are locked; the agent releases one with an `OwlGate-Scope-Approved: <your words>` commit trailer.

## 2. Check Health

```bash
owlgate doctor
```

Verifies:
- Orca CLI version (`>= 1.4.290` for the CLI check, `>= 1.4.292` for the plugin) and `ORCA_TERMINAL_HANDLE` / `ORCA_AGENT_SESSION_ID`
- Policy validity (`.owlgate/policy.yaml` or bundled default)
- Installed agents & available models matching `roles.oracle` and `roles.reviewer`
- Forge type, token availability, and no-commit-status notice for `generic-git`
- Local `pre-push` hook status
- Project Scope on the default branch (`data.scope`)

## 3. Preview Policy Without Dispatching

```bash
owlgate policy test
owlgate policy test --json | owlgate why
```

Shows which rule matched, whether L2 escalated to `human`, and which agent/model/family would be picked — without launching any Orca worker or writing any commit status.

## 4. Run a Code Review

Commit your changes so `git status --porcelain` is empty, then run:

```bash
owlgate review
```

- **PASS** (exit `0`) records the outcome and attempts to publish success. A Git host takes no status for a commit it does not have yet, so push the commit: the `pre-push` hook publishes the status after the push. Check `forgeStatus` in the JSON output if it is still missing, and run `owlgate review --sync-only` on the same commit. The hook does not do this with Lefthook.
- **BLOCK** (exit `1`) lists findings. Fix the blockers, commit and run `owlgate review` again. The next round checks prior blockers and the incremental diff.
- **Worktree change** (exit `5`) voids the round. Inspect `git status` and confirm the intended commit before restarting.
- **Arbitration** can resolve disputes or repeated blocks. Oracle rules on each finding. If all blocking findings are overturned, OwlGate can publish success for the reviewed commit.

Inspect the recorded decision with `owlgate why HEAD`. Check the returned `source` field. A policy preview describes current conditions and does not establish a historical verdict.

A manual override requires explicit authorization and a nonempty reason. It records `skipped` and attempts to publish success with a description starting with `User skipped:`. A worker cannot grant its own override.

## 5. Pre-Coding Plan Review & Layered Policy Config

Policy settings merge across three layers (lowest to highest):
1. Built-in default (`policy/default.yaml`)
2. Global user overlay (`$XDG_CONFIG_HOME/owlgate/policy.yaml` / `~/.config/owlgate/policy.yaml` on Linux/macOS; `%APPDATA%\owlgate\policy.yaml` on Windows)
3. Repository overlay (`.owlgate/policy.yaml` — optional; unset fields inherit the layers below)

```bash
# In an OwlGate checkout, adapt the sample plan before dispatch
owlgate oracle plan skills/owlgate/examples/plan.md

# Inspect effective merged policy, field sources, and layer hashes
owlgate config show

# Configure global cross-family preference per role (reviewer / oracle)
owlgate config set --scope global --patch '{"cross_family":{"reviewer":"prefer_cross","oracle":"prefer_cross"}}'

# Override a setting for one repo (with optimistic concurrency check)
owlgate config set --scope repo --expect-hash "<sha256-or-absent>" review.max_rounds 4

# Remove a repo override to inherit from global/default again
owlgate config unset --scope repo review.max_rounds

# Promote a repo override into the global layer
owlgate config promote review.max_rounds

# Print the resolved repo or global policy file path
owlgate config path --scope repo

# Scaffold a custom repository rubric under .owlgate/rubrics/<slug>.md
owlgate config rubric-init my-rubric
```
