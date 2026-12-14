---
"owlgate": patch
---

Fix runtime reliability, author/session detection, and compact status latency observed in live logs:

- Resolve Antigravity active model family from `USER_INPUT` settings changes or `settings.json` (normalizing display names like `Gemini 4 Neon (XHigh)` and `Claude Opus 5.5 (High)`), and honor `ORCA_WORKTREE_ID` when matching cross-worktree callers.
- Keep `cases.updated_at` in sync during interrupted-round recovery (`finishOwner`) and best-effort stop/release orphaned Orca dispatches surfaced by `recoverInterruptedCases()` across review, oracle, and dispute paths.
- Capture `session_id` for pre-warmed Antigravity sessions (matched via exact round needles) and cross-worktree Claude/Codex workers (falling back to the worker terminal's `worktreePath`).
- Speed up `owlgate status --compact` by skipping transcript resolution for discarded pipelines and pre-filtering Claude JSONL lines before `JSON.parse`.
- Fix ASCII pick-note formatting in `oracle-cmd`, ensure paused `oracle decide` skips SQLite recovery writes, and fail closed on malformed policy during `owlgate presence resting`.
