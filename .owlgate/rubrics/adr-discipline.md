---
id: repo/adr-discipline
version: 1
description: Remind authors to document port boundary, contract schema, or threat-model changes in docs/adr/ (R-16).
roles: [oracle, reviewer]
stages: [plan, review]
paths: ["src/ports/**", "contracts/schemas/**", "policy/l2-rules.yaml"]
default_enforcement: advisory
precheck:
  kind: missing_companion_path
  globs: ["docs/adr/*.md"]
---

### ADR Discipline Rubric (R-16)
1. When a plan or diff changes a port interface (`src/ports/**`), contract schema (`contracts/schemas/**`), or L2 threat boundary (`policy/l2-rules.yaml`), check whether an ADR under `docs/adr/` documents the trade-off and threat model.
2. Cite the exact modified contract, port, or policy file path in `evidence`.
3. Tag findings raised strictly by this rubric with `rubric_id: "repo/adr-discipline"`.
