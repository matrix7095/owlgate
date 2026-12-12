---
"owlgate": patch
---

Split `status-report-cmd.ts` compute from plain-text rendering (`status-report-format.ts`, `< 380` LOC), replace untyped status rows and `as` casts with `StatusReviewerRow`/`StatusOracleRow`, open `SqliteV1Store` once in `handleV1StatusAsync`, dedupe `readRegisteredLinkedWorktreePaths`, reuse `runGitRaw`, and fix `report` plain-text section grouping and 120-char line wrapping.
