---
"owlgate": patch
---

Improve release-qa review convergence and first/second-pass efficiency:

- Filter trusted base-commit `linguist-generated` artifacts (such as `bin/owlgate.bundle.mjs`) out of inlined review diffs, prioritize `.gitattributes` and source files ahead of tests/docs, and raise inline diff caps to 48 KB while keeping CI verification of generated bundles clean.
- Close the `NOT_ADDRESSED` re-injection bypass in settlement when the kernel has already verified a prior repro fixed on `head`, while escalating inconclusive prior repros on both `APPROVED` and `REJECTED` paths.
- Inject commit intent (or `--intent`) and optional `--fix-report` into review prompts, and return a structured fix brief (`verdictPath`, `blockingFindings`, `downgradedFindings`, `repeatedBlockingIds`) on rejected/escalated `submit` runs.
- Reset branch rejection history after an `APPROVED` or `WAIVE_AND_MERGE` round, record `findingCategories` on settled rejections for `owlgate insights`, and normalize leading PCRE inline regex flags (`(?m)`, `(?i)`, `(?s)`) in sandbox repro verification.
