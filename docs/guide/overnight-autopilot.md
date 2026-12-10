# Bounded Delegation & Automated Briefings (OwlGate v1)

OwlGate v1 supports unattended work through **time-bounded delegation leases**, **default quiet windows / custom availability scripts**, a **deterministic PEP (Policy Enforcement Point)**, and **`owlgate decide-review` / `owlgate report` handovers**.

## 1. Three Orthogonal Dimensions

1. **Global / Personal (`~/.config/owlgate/policy.yaml`)**:
   - `delegation.quiet_window`: default quiet hours (`{ start: "23:00", end: "08:30", timezone: "Asia/Shanghai" }`).
   - `delegation.script`: optional custom availability script (e.g. `~/.config/owlgate/probes/holiday-cn.mjs`) that overrides `quiet_window` by printing `online`, `resting`, `default`, or single-line JSON `{"state":"resting","reason":"National holiday"}` within 2 seconds. Non-zero exit, timeout, or invalid output fails safe back to `quiet_window`. See `templates/probes/holiday-cn.mjs`.
   - Optional YAML-only defaults: `delegation.default_lease_ttl` (default `"8h"`), `delegation.max_decisions_per_lease` (default `5`).
2. **Repository Boundary (`<repo>/.owlgate/policy.yaml`)**:
   - `delegation.enabled`: boolean switch (default `true`). Setting `false` disables all delegation for that repo.
   - `delegation.allowed_paths`: optional YAML-only path allowlist (monotonic tightening only; widening is classified as L2 `gate_relaxation`).
   - Personal keys (`quiet_window`, `script`, `default_lease_ttl`, `max_decisions_per_lease`) are rejected in repo overlays.
3. **Runtime Lease (`owlgate.v1.sqlite`)**:
   - Every manual resting session is a TTL- and quota-bounded lease in `delegation_leases` (`expires_at`, `max_decisions`, `used_decisions`).
   - Effective priority: `paused` > deterministic PEP > active lease > custom script (`online`/`resting`) > `quiet_window` > default `online`.

## 2. Presence & Lease Commands

```bash
# Check effective presence, route, active lease, and probe status
owlgate presence status

# Grant a bounded delegation lease (defaults to 8h, max 5 decisions)
owlgate presence resting --for 4h --repo
owlgate presence resting --until 09:00 --global --max-decisions 3

# Revoke active lease(s) and return to online immediately
owlgate presence online
owlgate presence revoke --repo

# Test custom availability script (bypasses 60s cache)
owlgate presence test-script
```

## 3. Deterministic PEP & Oracle Decide

```bash
owlgate oracle decide <options.yaml>
```

Before dispatching Oracle, OwlGate evaluates a deterministic PEP:
- Rejects any `affected_paths`, `commands`, or `change_types` matching `policy/l2-rules.yaml` (exit `3`, zero Oracle dispatch).
- Rejects when `delegation.enabled` is `false`, when `affected_paths` fall outside `delegation.allowed_paths`, or when the active lease's decision budget is exhausted.
- When `confidence` is `"low"` or `compensation.command` hits an L2 command pattern, OwlGate overrides the conclusion to `ESCALATE_HUMAN` (exit `3`).

### Options File Format (`options.yaml`)

```yaml
question: Which cache eviction policy should we adopt for local index reads?
context: Both options are isolated to src/cache.ts and fully reversible.
affected_paths:
  - src/cache.ts
options:
  - id: lru_256
    label: LRU (256 entries)
    description: Bounded memory with simple eviction.
  - id: ttl_60s
    label: TTL (60 seconds)
    description: Automatic staleness expiry without size tracking.
```

## 4. Handover Review & Rollback (`decide-review` & `report`)

```bash
# Inspect delegated decisions and review outcomes
owlgate report --since 2026-12-07T00:00:00Z
owlgate report --since 2026-12-07T00:00:00Z --json

# Accept a delegated decision
owlgate decide-review <case_id> --accept

# Roll back a git_revert decision on a clean worktree (never executes LLM commands in a shell)
owlgate decide-review <case_id> --rollback
```

## 5. Pause & Resume New Dispatches

```bash
owlgate pause
owlgate resume
```

While paused, `owlgate review` and `owlgate oracle` refuse new dispatches (exit code `2`) while `owlgate review --skip --reason <text>` remains available.
