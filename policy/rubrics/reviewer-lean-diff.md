---
id: owlgate/reviewer-lean-diff
version: 1
description: Flag unnecessary complexity, dead code, speculative abstractions, and reinvented helpers in changed lines.
roles: [reviewer]
stages: [review]
paths: ["**/*"]
default_enforcement: advisory
precheck:
  kind: min_added_lines
  threshold: 15
inspired_by: ponytail-review
---

### Lean Diff Rubric
Scope strictly to code leanness in `base_sha..head_sha` (leave correctness, security, and data-loss defects to core Reviewer rules with `rubric_id: null`). Report a finding ONLY when YES with a concrete path and smaller alternative:
1. Does the diff introduce an unused config flag, dead branch, or single-caller abstraction that adds indirection without clarifying a boundary?
2. Does a new helper duplicate an existing repository utility or standard-library API (cite the existing path or API)?
3. Does a new or edited function mix unrelated responsibilities that belong in separate units?
Do NOT flag: unused locals/imports already caught by compiler or linter checks, test fixtures/helpers, or thin wrappers required by architectural layering.
Tag findings raised strictly by this rubric with `rubric_id: "owlgate/reviewer-lean-diff"`. Never request workaround comments.
