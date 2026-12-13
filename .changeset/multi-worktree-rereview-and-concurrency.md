---
"owlgate": minor
---

Reduce multi-worktree re-reviews and add host-wide cross-worktree concurrency control:

- Extend `INV-16` clean-sync carry-forward (ADR-0014) with fail-closed diff3 pure-additive test/doc merge-conflict verification, empty-diff already-landed short-circuit, and path-only incremental policy-skip carry-forward (shared across `owlgate review` and `owlgate check-push`).
- Add precise codegen filename suffixes to `isGeneratedArtifactPath` and opt-in L2-guarded `review.generated_paths` loaded from the trusted base-ref policy across all callers.
- Run fast-path sync checks before model/author probes and fold carry-forward rounds onto the existing `PASS` case.
- Add `review.max_concurrent_per_agent` (default `2`) with atomic SQLite slot reservation across worktrees and repositories, preferring idle cross-family candidates before waiting.
- Decouple feature PRs from tracked `bin/*.bundle.mjs` via `pnpm run build` (`dist/`) vs `pnpm run build:shipped` (`bin/`) and add `merge_group` CI + release-window Merge Queue fallback.
