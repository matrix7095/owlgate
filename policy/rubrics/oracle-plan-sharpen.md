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
1. Minimal complete scope: challenge speculative abstractions, new flags, or new dependencies when existing helpers or standard-library APIs suffice.
2. Primary-source grounding: verify the plan cites real files, contracts, and sibling callers rather than assumed interfaces.
3. Objective verification: require concrete, repeatable checks (unit/invariant/eval commands) that prove behavior without manual prose inspection.
4. Normal-path gaps: flag omitted operational or common failure-path steps inside the plan's stated scope.
Do NOT flag: explicit `Non-Goals`, style wording, or contrived multi-fault cascades already excluded by core Oracle rules.
