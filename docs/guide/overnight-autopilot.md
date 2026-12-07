# Resting Mode & Automated Briefings (OwlGate v1)

OwlGate v1 supports unattended work through two lightweight mechanisms: **Presence-gated Oracle L1 decisions** and **`owlgate report` morning summaries**.

## 1. Presence (`online` vs `resting`)

```bash
# Check current state
owlgate presence

# Enable resting mode (allows Oracle L1 proxy decisions)
owlgate presence resting

# Return to online mode (all L1 forks ask the human directly)
owlgate presence online
```

- When `presence` is **`online`** (default): `owlgate oracle decide <options.yaml>` does **not** dispatch an Orca worker and exits with code `3` (`ask_human`).
- When `presence` is **`resting`**: `owlgate oracle decide <options.yaml>` dispatches Oracle (first available model in `roles.oracle`) to choose among `>= 2` reversible options.
  - Every `DECIDE` response **must** include a non-empty `rollback_plan` (validated against `oracle-conclusion.schema.json`).
  - L2 changes (`policy/l2-rules.yaml`) are **never** auto-decided regardless of presence state.

### Options File Format (`options.yaml`)

```yaml
question: Which cache eviction policy should we adopt for local index reads?
context: Both options are isolated to src/cache.ts and fully reversible.
options:
  - id: lru_256
    label: LRU (256 entries)
    description: Bounded memory with simple eviction.
  - id: ttl_60s
    label: TTL (60 seconds)
    description: Automatic staleness expiry without size tracking.
```

## 2. Pause & Resume New Dispatches

```bash
owlgate pause
owlgate resume
```

While paused, `owlgate review` and `owlgate oracle` refuse new dispatches (exit code `2`) while `owlgate review --skip --reason <text>` remains available.

## 3. Morning / Periodic Report (Orca Automation)

```bash
owlgate report --since 2026-12-07T00:00:00Z
owlgate report --since 2026-12-07T00:00:00Z --json
```

Summarizes all cases in `owlgate.v1.sqlite` updated since `--since` (defaults to last 24 hours):
- Reviewer totals (`PASS`, `BLOCK`, `skipped`, `tampered`, same-family fallbacks)
- Explicit skip list with reasons
- Oracle totals (`plan`, `decide`, `arbitrate`)
- Items awaiting human attention (`status = human`)
