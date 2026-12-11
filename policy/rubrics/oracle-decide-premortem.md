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
Before selecting `DECIDE` on an L1 proxy decision, run three internal checks:
1. Intent restatement: restate in one sentence what problem the options actually solve; if the underlying intent is ambiguous or options reflect personal product taste, return `ESCALATE_HUMAN`.
2. Minimal reversible preference: among viable options, prefer the smallest change that reuses existing patterns and avoids brittle one-off patches.
3. Pre-mortem rollback test: assume the chosen option fails in production and trace the exact step where `compensation` (`git_revert` / `command` / `manual_steps`) could break; if clean rollback cannot be guaranteed, return `ESCALATE_HUMAN`.
