# Quality Evals

Seeded-bug diff benchmark following Section 6.5 (P15):
- Pre-register variants, task set, scoring rules, and thresholds in the PR before running.
- Run control + variant with `k >= 2` trials per `(task x model)` cell; report spread.
- Keep prompt/directory names realistic (no eval/test/judge/benchmark markers).
- Prefer deterministic bug-detection scoring; use cross-family blind A/B judges with swapped ordering when subjective.
- Block merge if recall drops `> 5` percentage points or false-positive rate rises `> 5` percentage points.
