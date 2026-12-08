---
"owlgate": minor
---

Improve review convergence speed and add CLI/prompt telemetry to SQLite:
- Tighten `prompts/reviewer.md` and `prompts/oracle-arbitrate.md` with a 3-question blocker admission gate, a 4-category non-blocker blacklist (adversarial FS/synthetic faults, safe-side conservatism, dead code/preview/micro-races, pre-existing behavior), and a Round 1 scope/speed budget.
- Add optional `acceptance_criteria` to `ReviewerFinding` (enforced non-empty for every `blocker` by the kernel) and persist it in SQLite `findings`.
- Inline filtered Round 1 source diffs up to 16,000 characters, switch Round 2+ to strict checklist re-review mode, deterministically downgrade promoted prior non-blockers and out-of-scope Round 2+ blockers in `enforceRoundConvergenceFreeze`, and separate blockers from non-blocking notes in `formatFindingsForDisplay`.
- Record `cli_version` and `prompt_hash` on every Reviewer and Oracle round in `owlgate.v1.sqlite` (with automatic idempotent column migration for existing databases).
