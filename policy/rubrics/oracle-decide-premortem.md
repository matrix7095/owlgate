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
Before choosing `DECIDE`, check:
1. Intent: which requested outcome does the option satisfy? What must stay unchanged?
2. Cost: can an existing pattern deliver it with fewer ongoing obligations?
3. Rollback: trace the proposed `compensation` under failure. Identify any irreversible effects, missing evidence or broken steps. Follow the core decision criteria.
