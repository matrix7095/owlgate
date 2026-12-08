# Getting Started (OwlGate v1)

## Prerequisites

- **Node.js >= 24.0.0** (uses built-in `node:sqlite`)
- **Orca >= 1.4.292** with at least one installed coding agent (`claude`, `codex`, `opencode`, or `antigravity`)
- Run `owlgate review` and `owlgate oracle` from **inside an Orca terminal** (`ORCA_TERMINAL_HANDLE` set)

## 1. Initialize a Repository

```bash
owlgate init
```

`owlgate init` performs three actions:
1. Generates `.owlgate/policy.yaml` from the bundled `policy/default.yaml` (unless it already exists).
2. Installs a local `pre-push` Git hook invoking `owlgate check-push --stdin`.
3. Attempts to configure `owlgate/review` as a required status check on the default branch (printing manual steps if the current token lacks branch-protection permissions).

## 2. Check Health

```bash
owlgate doctor
```

Verifies:
- Orca CLI version (`>= 1.4.292`) and `ORCA_TERMINAL_HANDLE`
- Policy validity (`.owlgate/policy.yaml` or bundled default)
- Installed agents & available models matching `roles.oracle` and `roles.reviewer`
- Forge type, token availability, and soft-only notice for `generic-git`
- Local `pre-push` hook status
- Legacy `~/.local/state/owlgate/ledger.v1.sqlite` cleanup reminder (if present)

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

- **PASS (exit `0`)**: Publishes `owlgate/review = success`, records the round in `owlgate.v1.sqlite`, and closes the review tab (keeping the session in Orca history).
- **BLOCK (exit `1`)**: Publishes `owlgate/review = failure` and keeps the review tab open. Fix the issues, commit, and re-run `owlgate review` — Round 2 reuses the same Reviewer terminal via `--terminal`.
- **Tampered (exit `5`)**: If files or `HEAD` changed while Reviewer was running, the round is voided.
- **Auto-Arbitration**: When consecutive `BLOCK` rounds reach `review.arbitrate_after`, OwlGate automatically invokes **Oracle** to rule `upheld` or `overruled` on each finding. If all findings are `overruled`, `owlgate/review` flips to `success`.
- **Skip / Escape Hatch**: Every non-zero exit ends with:
  ```bash
  owlgate review --skip --reason "<reason>"
  ```
  Running it records `skipped` in `owlgate.v1.sqlite` and publishes `owlgate/review = success` with description `用户跳过：<reason>`.

## 5. Pre-Coding Plan Review & Config Tweaks

```bash
# Review a design plan before coding
owlgate oracle plan docs/design/my-feature.md

# Temporarily switch to warn-only mode
owlgate config set enforce false

# Enforce strict cross-family reviewers
owlgate config set review.reviewer_family require_cross
```
