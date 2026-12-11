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
Scope strictly to leanness in `base_sha..head_sha` (core defects use `rubric_id: null`). Report ONLY when YES with a concrete path and smaller alternative:
1. Unused flag, dead branch, or single-caller abstraction adding indirection without clarifying a boundary?
2. Helper duplicating a repo utility or stdlib API (cite existing path/API)?
3. Function mixing unrelated responsibilities?
Do NOT flag: compiler/linter-caught unused locals/imports, test helpers, or thin layering wrappers.
Tag with `rubric_id: "owlgate/reviewer-lean-diff"`. Never request workaround comments.
