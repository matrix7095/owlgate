---
id: owlgate/oracle-decide-premortem
version: 1
description: Apply intent restatement, minimal-reversible preference, and pre-mortem rollback checks to L1 proxy decisions.
roles: [oracle]
stages: [decide]
paths: ["**/*"]
default_enforcement: advisory
inspired_by: poteto-and-premortem
---

### Decision Pre-Mortem Rubric
Before choosing `DECIDE` on an L1 proxy decision, run three checks:
1. Intent restatement: state in one sentence what problem the options solve; return `ESCALATE_HUMAN` only if intent is genuinely ambiguous or pure product taste.
2. Minimal reversible choice: prefer the smallest change reusing existing patterns over brittle one-off patches.
3. Rollback test: trace `compensation` (`git_revert`/`command`/`manual_steps`) under failure. Return `ESCALATE_HUMAN` only when naming a concrete irreversible side effect or broken rollback step; do NOT escalate ordinary reversible code/config edits.
