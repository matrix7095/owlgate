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
Evaluate plan quality beyond hard blockers (tag with `rubric_id: "owlgate/oracle-plan-sharpen"`):
1. Minimal scope: challenge speculative abstractions, flags, or deps when existing helpers or stdlib APIs suffice.
2. Primary-source grounding: check that the plan cites real files, contracts, and callers instead of assumed interfaces.
3. Objective verification: require repeatable checks (unit/invariant/eval), not prose-only checks.
4. Normal-path gaps: flag omitted operational or common failure steps in stated scope.
Do NOT flag: explicit `Non-Goals`, wording, or contrived multi-fault cascades.
