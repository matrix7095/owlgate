---
id: owlgate/oracle-plan-sharpen
version: 1
description: Check pre-coding plans for minimal complete scope, primary-source grounding, and concrete verification.
roles: [oracle]
stages: [plan]
paths: ["**/*"]
default_enforcement: advisory
inspired_by: ponytail-and-pstack-sharpen
---

### Plan Sharpening Rubric
Evaluate plan quality beyond hard architectural blockers (tag findings raised strictly by this rubric with `rubric_id: "owlgate/oracle-plan-sharpen"`):
1. Minimal complete scope: challenge speculative abstractions, new flags, or new third-party dependencies when existing repository helpers or standard-library APIs suffice.
2. Primary-source grounding: verify the plan cites real files, contracts, and sibling callers rather than assumed interfaces.
3. Objective verification: require concrete, repeatable checks (unit/invariant/eval commands) that prove correctness without relying on manual prose inspection.
4. Domain blind spots: surface non-obvious operational or failure-path considerations the plan omitted within its stated scope.
