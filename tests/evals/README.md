# Quality Evals

Run `pnpm run test:evals` to verify the seeded diffs and threshold scoring in `baseline.json`. A live comparison also requires separate agent trials.
- Pre-register variants, task set, scoring rules, and thresholds in the PR before running.
- Run control + variant with `k >= 2` trials per `(task x model)` cell; report spread.
- Keep prompt/directory names realistic (no eval/test/judge/benchmark markers).
- Prefer deterministic bug-detection scoring; use cross-family blind A/B judges with swapped ordering when subjective.
- Block merge if recall drops by more than 5 percentage points or the false-positive rate rises by more than 5 percentage points.
