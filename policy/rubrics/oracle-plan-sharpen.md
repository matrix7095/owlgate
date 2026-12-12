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
Beyond hard blockers (tag `rubric_id: "owlgate/oracle-plan-sharpen"`):
1. Minimal scope: challenge speculative abstractions, flags, or deps when repo helpers or stdlib suffice.
2. Primary sources: cite real files, contracts, and callers, not assumed interfaces.
3. Objective checks: require repeatable unit/invariant/eval checks, not prose.
4. Normal-path gaps: flag omitted operational or common failure steps in scope.
5. Key assumption: name the riskiest unverified assumption and smallest check.
Do NOT flag: explicit `Non-Goals`, wording, or contrived multi-fault cascades.
