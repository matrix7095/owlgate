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
Before selecting `DECIDE` on an L1 proxy decision, run three checks:
1. Intent restatement: restate in one sentence what problem the options solve; return `ESCALATE_HUMAN` only if the underlying intent is genuinely ambiguous or the choice is pure personal product taste.
2. Minimal reversible preference: among viable options, prefer the smallest change that reuses existing patterns over one-off patches.
3. Pre-mortem rollback test: assume the chosen option fails and trace `compensation` (`git_revert` / `command` / `manual_steps`). Return `ESCALATE_HUMAN` only if you can name a concrete irreversible side effect or uncompensated rollback failure step; do NOT escalate ordinary reversible code or config edits.
