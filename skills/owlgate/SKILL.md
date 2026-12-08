---
name: owlgate
description: Policy layer CLI and Orca plugin for Oracle + Reviewer workflows (`owlgate review`, `owlgate oracle plan|decide|arbitrate`, `owlgate policy test`, `owlgate why`, `owlgate report`).
---

# OwlGate v1 Skill

Use OwlGate to run **Oracle** (plan review, resting L1 decision, dispute arbitration) and **Reviewer** (commit diff review + `owlgate/review` commit status) inside Orca.

Read [principles.md](./principles.md) for the exact boundaries and escape hatches.

## Core Workflow

1. **Before coding risky, schema, or protocol changes — Plan Review (Oracle)**:
   - MUST run BEFORE editing code when changing cross-repo protocols, JSON schemas, SQLite table schemas, or core review/policy workflows.
   ```bash
   owlgate oracle plan <plan-file.md>
   ```
   - Returns `APPROVE` (`0`) or `REVISE` (`1`). Approved plan path and SHA-256 hash are stored in `owlgate.v1.sqlite` and attached automatically to subsequent Reviewer specs.

2. **Preview Policy & Model Selection**:
   ```bash
   owlgate policy test
   owlgate policy test --json | owlgate why
   ```

3. **Before Push / PR — Code Review (Reviewer)**:
   - Run inside a clean Orca terminal (`git status --porcelain` empty, `ORCA_TERMINAL_HANDLE` set):
     ```bash
     owlgate review
     ```
   - On `BLOCK` (exit `1`): fix the blocking findings, commit, and re-run `owlgate review` (reuses the same Reviewer terminal via `--terminal`).
   - On `PASS` (exit `0`): writes `owlgate/review = success` on GitHub/GitLab/Gitea and closes the review tab (preserving Orca session history).
   - If you disagree with a finding:
     ```bash
     owlgate dispute <case_id> <finding_id> --reason "<technical explanation>"
     ```
     Or escalate directly to Oracle arbitration:
     ```bash
     owlgate oracle arbitrate <case_id>
     ```
   - **Actionable escape hatch** (printed on the last line of every non-zero `review` exit):
     ```bash
     owlgate review --skip --reason "<reason>"
     ```

4. **L1 Fork While Resting (Oracle Decide)**:
   ```bash
   owlgate presence resting
   owlgate oracle decide <options.yaml>
   ```
   - When `presence` is `online`, `oracle decide` never dispatches and returns exit `3` (`ask_human`).
   - When `resting`, Oracle chooses among `>= 2` reversible options and MUST supply a non-empty `rollback_plan` (or `ESCALATE_HUMAN`).

5. **Status, Explain, Report & Health**:
   ```bash
   owlgate status
   owlgate why <sha|case_id>
   owlgate report --since <iso-timestamp>
   owlgate doctor
   ```

## Exit Codes

- `0`: PASS / APPROVE / DECIDE / SKIPPED
- `1`: BLOCK / REVISE
- `2`: Precondition failed (dirty worktree, missing `--reason`, invalid policy, paused, `OWLGATE_ACTIVE=1`)
- `3`: Human decision required (`L2` / `ask_human` / `ESCALATE_HUMAN`)
- `4`: No available model matched candidate chain (`require_cross` or empty catalog)
- `5`: Post-review worktree or HEAD tamper detected (round voided)
- `10`: Internal / Orca dispatch error
