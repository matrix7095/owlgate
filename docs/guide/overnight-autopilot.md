# Overnight Autopilot, Presence & Ketchup

## Risk Tiers (Section 3.2)

1. **Deterministic L2 (`policy/l2-rules.yaml` + built-in gate-relaxation detection)**: Always stops and waits for a human (`INV-02`, `INV-18`). Models can never downgrade L2 (`INV-03`).
2. **Reversible L1**:
   - When **online**: `owlgate decision` returns `ask_human`.
   - When **resting**: delegates to Oracle, returning `DECIDE <option_id>` with a mandatory non-empty `rollback_plan` (or `ESCALATE_HUMAN`).
3. **Local L0**: Proceeds without blocking.

## Presence Resolution Order (Section 3.5)

1. Manual override: `owlgate presence set online|resting --for 8h` (stored with TTL in `kv.presence_override`).
2. `afk-autopilot` preset (all-day resting **only** if all 4 prerequisites pass; otherwise automatically falls back to `balanced-overnight`).
3. Configured `overnightWindow` (default `23:00–09:00` in your configured timezone).
4. Default: `online`.

### Unlocking `afk-autopilot` (P10)

All 4 metrics must hold per repository (inspected via `owlgate doctor --json`):
1. At least 1 `preflight` command configured and passing on default branch within 7 days.
2. At least 10 online completed gate runs within 14 days.
3. Human override rate `<= 20%` across those runs.
4. Defense tier is `server` or `receive`.

## Morning Review Commands

```sh
owlgate ketchup --json          # Structured morning brief (< 60 s read, unmerged action items)
owlgate trail --since 2026-12-05T23:00:00Z --json  # Append-only TSV decision trail
owlgate insights --days 7 --json # Recurring rejection clusters ranked by P13 fix hierarchy
```
