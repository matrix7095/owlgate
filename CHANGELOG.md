# Changelog

## 0.3.0 (2026-12-07)

### Minor Changes

- 4eefc13: feat(kernel,cli,plugin): coalesce active escalations per branch, add `owlgate dismiss`, and route pending decisions back to the main session

### Patch Changes

- 9137eef: Fix Oracle and arbitration visibility, model role fallback, and extended round enforcement:

  - Emit `run_created` (and failure events on errors) for `decision` and `plan-review` runs, and project `escalated` and top-level `events.decision` into the `runs` table so Oracle decisions, plan reviews, and arbitration verdicts appear accurately in `owlgate status` and the Orca panel.
  - Persist `decision` in arbitration settlement payloads and display `EXTEND` (`延长复审`), `Arbitrator` / `Planner` active roles, and `ARBITRATION` escalation tiers in the cockpit snapshot.
  - Fall back `arbitrator` to the configured `oracle` role and `planner` / `ketchup` to `oracle` -> `reviewer` in detailed model mode.
  - Require a ledger arbitration `EXTEND` verdict for the current round before `owlgate submit --extended` unlocks an extended QA round beyond `maxQaRounds`.

- 9df3ace: Fix remote connection to Windows Orca hosts: set `ELECTRON_RUN_AS_NODE=1` in generated CLI shims so `Orca.exe` runs in Node mode instead of hitting Electron's single-instance lock, report non-zero exit codes in Windows paired-terminal commands, and support Windows OpenSSH shells for paired-server SSH matching and `serve` channels.

## 0.2.1 (2026-12-07)

### Patch Changes

- 0aaabf2: fix(plugin): a paired Orca server also finds its SSH host among the SSH hosts Orca lists (`orca host list`), matches a DNS name against its IP, and works without `~/.ssh/config`; Settings → System says whether the search is still running or found nothing. The model rows drop the oversized agent icons and use Orca's expand icon, and Save/Undo appear only with unsaved changes. Adds `tools/panel-shots.ps1` for visual checks.

## 0.2.0 (2026-12-07)

### Minor Changes

- a730d0e: feat(plugin,cli): faster remote hosts. `owlgate serve` keeps one SSH session open per host, and a paired Orca server whose address matches an `~/.ssh/config` host uses it automatically (about 0.5s instead of 5-7s per refresh). Actions return before the follow-up refresh. Settings → System shows how the host is reached, and the diagnostics log gains a Copy button. Fixes Windows workers that could not find `orca.exe` or start `ssh` (missing `PROGRAMDATA`).
- cf6e8b1: feat(cockpit,agent-cli): unified Bot-style model picker with local agent icons, plus Antigravity (`agy`) and OpenCode gate execution and dynamic Orca agent discovery

## 0.1.2 (2026-12-07)

### Patch Changes

- 44e2a55: Orca plugin: a status bar item shows "Needs You N" while escalations wait for a decision and "OwlGate · N running" during reviews; it and the new `Mod+Alt+G` shortcut toggle the right sidebar. A new escalation now raises a desktop notification (setting "Desktop notification for Needs You", on by default; escalations already pending when Orca starts are not replayed). The panel polls only while a review runs and otherwise follows the worker's pushes. The manifest drops the deprecated `publisher` field and the unused `secrets:own` capability. `npm run plugin:check` runs Orca's validator and renders the panel scenarios in `src/apps/plugin/panel.check.ts`.

## 0.1.1 (2026-12-07)

### Patch Changes

- d039eaa: Cockpit panel refresh: host switching reuses cached host/CLI data instead of a forced full resync; the host picker is a dropdown; footer with plugin and CLI versions stays pinned at the bottom; diagnostics log starts collapsed; settings put agent, model and effort on one line per candidate.

  Run records now show status, branch, model, review token usage, duration and blocking findings. Review workers record agent, model, tokens and duration on every `settled` event, and `config show` returns them per run. From Orca (`agents.list`, `agent.listSessions`, new `history:read` capability) the panel shows the coding agent behind active runs (with a working jump to its terminal) and the coding sessions' token usage per run. "Open in editor" now only appears when the selected workspace is the run's repo, and no longer refuses when several worktrees of the same repo are open.

- Model settings pick step by step: agent, then that agent's models (versioned first, then "latest" aliases, then routing groups), then effort with a new "default" option that leaves effort to the agent CLI. `effort` is now optional in config and model selection (older configs still load). Run records show the short repo name, wrap long evidence paths, and label safety facts as "证据 n/5". The overview uses a one-line stats summary and lists five recent runs. The plugin gets an owl icon, sidebar glyph and a cover image for Orca's plugin page.

## 0.1.0 (2026-12-06)

Initial public release of **OwlGate** (`matrix7095/owlgate`) with unified repository, CLI (`owlgate`), and Orca Desktop plugin (`matrix7095.owlgate`) naming.

### Highlights

- **Stability Skeleton & Verification Guards**: Single-source JSON Schemas (`contracts/schemas/*.schema.json`) compiled to TypeScript types and standalone zero-import Ajv validators, AST architecture layering checker, 22 tracked invariants (`INV-01`..`INV-22`), rules-enforcer verifier, inline exception ratchet (`owlgate-allow`), schema breaking-change detector, dependency policy (`<= 3` runtime deps, zero install scripts), TLA+ models with negative variants, and meta-tests.
- **Kernel, Gates, Oracle Arbiter & Attestation**: Deterministic L2 guardrails (`policy/l2-rules.yaml`), empirical base-vs-head repro verification in a 2-slot isolated worktree pool (`.owlgate/pool/{a,b}`), delta convergence review loop with isolated worker `HOME`, RFC 8785 HMAC-SHA256 signed annotated Git tags (`refs/tags/owlgate/attest/<head_sha>`), SQLite WAL expand-contract ledger (`~/.local/state/owlgate/ledger.v1.sqlite`), user-wide ordered model chains (`~/.config/owlgate/settings.json`), and built-in `github`, `gitlab`, `gitea`, and `generic-git` forge adapters.
- **Overnight Autopilot & Morning `ketchup`**: Reversible L1 Oracle decision delegation with mandatory `rollback_plan`, deterministic L2 pause, `ketchup` morning briefings, TSV `trail`, and P13 fix-hierarchy `insights`.
- **Orca Trusted-Worker Plugin (`matrix7095.owlgate`)**: Compact right-sidebar cockpit (`总览`, `记录`, `设置`), Orca native host switcher and model catalog integration, zero-SSH remote terminal `--frame` transport, one-click bundled/remote CLI installation, `agent.tool.before` early guard, secret-redacted diagnostics export, and `.owlgate` isolated verdict editor.
