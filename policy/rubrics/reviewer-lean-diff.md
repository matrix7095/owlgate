---
id: owlgate/reviewer-lean-diff
version: 1
description: Flag unnecessary complexity, dead code, speculative abstractions, and reinvented helpers in changed lines.
roles: [reviewer]
stages: [review]
paths: ["**/*"]
default_enforcement: advisory
inspired_by: ponytail-review
---

### Lean Diff Rubric
Scope strictly to code leanness in `base_sha..head_sha` (leave correctness, security, and data-loss defects to the core Reviewer rules with `rubric_id: null`):
1. Flag dead code, unused config flags, or speculative abstractions with a single caller.
2. Flag helpers that duplicate an existing repository utility or standard-library feature (cite the existing path or API).
3. Flag functions mixing unrelated jobs that should be split by responsibility (never by arbitrary line count).
4. Require a concrete code path and smaller alternative for every finding; propose deletion or reuse over new layers.
5. Tag findings raised strictly by this rubric with `rubric_id: "owlgate/reviewer-lean-diff"`. Never ask authors to add workaround comments.
