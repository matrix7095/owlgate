# Time-limited delegation in Orca

Reuse a tested function when it clearly fits best. If two authorized, reversible approaches remain tied after comparing the evidence, [ask Oracle](./agent-workflow.md#3-time-limited-delegation-when-a-choice-comes-up) before asking the owner. The command checks the current route when the choice arises.

Delegation gives a running agent a way to ask for help. It starts no background coding task. The agent submits the options and implements the decision. During authorized delegation, Oracle can choose between close, well-supported options. It prefers less ongoing maintenance, existing patterns and simpler rollback. Missing evidence, high-risk changes and personal preferences still go to the owner. An online owner can grant a bounded repository lease. Without an eligible delegation route, the CLI still returns `ask_human` for an otherwise eligible choice.

## 1. Set the scope and duration

1. **Global / Personal (`~/.config/owlgate/policy.yaml`)**:
   - `delegation.quiet_window`: default quiet hours (`{ start: "23:00", end: "08:30", timezone: "Asia/Shanghai" }`).
   - `delegation.script`: optional custom availability script (e.g. `~/.config/owlgate/probes/holiday-cn.mjs`) that overrides `quiet_window` by printing `online`, `resting`, `default`, or single-line JSON `{"state":"resting","reason":"National holiday"}` within 2 seconds. Non-zero exit, timeout, or invalid output fails safe back to `quiet_window`. OwlGate passes `OWLGATE_NOW_ISO`, `OWLGATE_TIMEZONE`, optional `OWLGATE_REPO`, and — when `quiet_window` is configured — additive advisory variables `OWLGATE_QUIET_START`, `OWLGATE_QUIET_END`, and `OWLGATE_IN_QUIET_WINDOW` (`1` or `0`); route precedence stays unchanged (`online`/`resting` overrides `quiet_window`, `default` defers to `quiet_window`). See `templates/probes/holiday-cn.mjs`.
   - Set `delegation.default_lease_ttl` in YAML to change the default duration of `8h`.
2. **Repository Boundary (`<repo>/.owlgate/policy.yaml`)**:
   - `delegation.enabled`: boolean switch (default `true`). Setting `false` disables all delegation for that repo.
   - `delegation.allowed_paths`: optional YAML-only path allowlist (monotonic tightening only; widening is classified as L2 `gate_relaxation`).
   - Personal keys (`quiet_window`, `script`, `default_lease_ttl`) are rejected in repo overlays.
3. **Runtime Lease (`owlgate.v1.sqlite`)**:
   - A manual grant lasts until expiry or revocation. A sixth eligible decision follows the same rules as the first. Pausing OwlGate stops dispatch without extending the expiry time. Model subscription quotas still apply.
   - Effective priority: `paused` > deterministic PEP > active lease > custom script (`online`/`resting`) > `quiet_window` > default `online`.

## 2. Presence & Lease Commands

Use the status check for diagnostics. The other commands below are alternatives for an authorized operator. In the Orca sidebar, choose **Delegate**, a duration and **Current repo only** for a single project.

```bash
# Check effective presence, route, active lease, and probe status
owlgate presence status

# Delegate until expiry or revocation (default duration 8h)
owlgate presence delegate --for 4h --repo
owlgate presence delegate --until 09:00 --global

# Return online, overriding a scheduled window if needed
owlgate presence online
# Or revoke the repository lease only. A schedule can still apply.
owlgate presence revoke --repo

# Test custom availability script (bypasses 60s cache; optionally override quiet window)
owlgate presence test-script
owlgate presence test-script --quiet-window 20:00-09:00
owlgate presence test-script --global
```

**Test** in personal settings and `owlgate presence test-script --global` leave `OWLGATE_REPO` unset. An older paired CLI can reject `--global` or ignore it and run the script in a repository context. The panel asks you to upgrade that CLI if it cannot confirm the global scope. It does not retry the script.

To test a specific repository, run `owlgate presence test-script` inside it or pass `--repo-root <dir>`. Runtime delegation still passes the repository when known.

### Upgrading from a version with a decision limit

Upgrade the CLI and plugin on both hosts before granting again. Remove `delegation.max_decisions_per_lease` from your personal settings and update any scripts that used `--max-decisions`. The old `presence resting` command fails without changing authority. Only use `presence delegate` if you intend to authorize eligible choices for the whole duration.

If you upgrade the plugin first, you can still read the paired host's history and select **End delegation**. Until the CLI also upgrades, its existing grants follow the old terms. The panel cannot create another grant on that host.

After the CLI upgrades, existing grants need a new decision from the owner. Select **End delegation** to revoke an earlier grant without granting anything. To delegate again, open **Delegate** and confirm the scope and duration. Until you renew, revoke or reach the original expiry, a live legacy grant blocks automatic choices in its scope. `presence status` reports `lease_requires_renewal`. Decision history remains available. After expiry or revocation, your script and quiet window apply again. Use `presence online` to override them.

## 3. Deterministic PEP & Oracle Decide

```bash
owlgate oracle decide options.yaml --json
```

Before dispatching Oracle, OwlGate evaluates a deterministic PEP:
- Rejects any `affected_paths`, `commands`, or `change_types` matching `policy/l2-rules.yaml` (exit `3`, zero Oracle dispatch).
- Rejects when `delegation.enabled` is `false` or when `affected_paths` fall outside `delegation.allowed_paths`.
- When `confidence` is `"low"` or `compensation.command` hits an L2 command pattern, OwlGate overrides the conclusion to `ESCALATE_HUMAN` (exit `3`). An escalation can carry numbered options, a recommendation and trade-offs in `data.askOwner` for the owner ([ADR-0018](../adr/0018-owner-questions.md)).

### Options File Format (`options.yaml`)

```yaml
question: How should the cache key distinguish hosts?
context: Both helpers pass the same tests for two hosts at the same path. Only the local cache key changes.
affected_paths:
  - src/cache.ts
options:
  - id: reuse
    label: Reuse the existing helper
    description: The shared helper keeps the key format consistent across callers. Revert the import and call.
  - id: separate
    label: Use the local helper
    description: The local helper avoids a new dependency on another module. Revert the call.
```

## 4. Review the morning report

Only implement a submitted option on exit `0` with `data.result` equal to `DECIDE` and the matching `data.option_id`. Otherwise leave the affected action pending. Include `OwlGate-Decision: <case_id>` at the end of the commit message after a blank line, separate from unrelated work.

```bash
# Inspect delegated decisions and review outcomes
owlgate report --since 2026-12-07T00:00:00Z
owlgate report --since 2026-12-07T00:00:00Z --json

# Read one choice and its current review status using the case ID from the report
owlgate why <case_id>
owlgate why <case_id> --json

# Accept a delegated decision
owlgate decide-review <case_id> --accept

# Inspect the available actions for a decision
owlgate decide-review --help
```

## 5. Pause & Resume New Dispatches

```bash
owlgate pause
owlgate resume
```

While paused, `owlgate review` and `owlgate oracle` refuse new dispatches (exit code `2`) while `owlgate review --skip --reason <text>` remains available.
