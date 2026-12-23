---
id: owlgate/responsibility-ledger
version: 1
description: Count the long-term responsibilities a change adds or removes and check each against the project scope and existing bearers.
roles: [oracle, reviewer]
stages: [plan, decide, review]
paths: ["**/*"]
default_enforcement: advisory
inspired_by: core-vs-context-and-boring-technology
---

### Responsibility Ledger Rubric
Extra lens beyond other checks (tag `rubric_id: "owlgate/responsibility-ledger"`). Responsibilities = own code plus what the project must tend: dependencies, platforms, services, generated assets, agent instructions.
1. List responsibilities the change adds or removes.
2. Added: flag if the request does not need it or the Project Scope does not cover it; only an owner decision, not a request, accepts that. Name a better existing bearer (repo code, stdlib, declared dependency or platform, maintained project) with a citation; in-repo is fine when that bearer costs more to tend.
3. Removed or handed off: cite evidence behavior is preserved; flag costs shifted to users (higher minimum versions, new runtimes) as an owner decision.
4. Improvement claims need a repeatable before/after measurement.
Judge only this change. Capabilities serving a listed responsibility or the delivery surface are in scope. Without a Project Scope, skip the scope question and say so once.
Do NOT flag: test-only helpers, changes adding no responsibility, preferences without a cited alternative.
