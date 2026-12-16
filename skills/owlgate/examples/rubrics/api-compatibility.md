---
id: repo/api-compatibility
version: 1
description: Check whether a public response change breaks existing consumers.
roles: [reviewer]
stages: [review]
paths: ["src/api/**"]
default_enforcement: advisory
---

Identify a caller that uses a changed response field. Compare the same request before and after the change. If the caller breaks, cite the field, caller, and smallest useful regression test. If compatibility is preserved, do not ask for extra files or a redesign. Apply this advisory rule only to gaps in compatibility evidence or test coverage. Evaluate proven defects under the core review rules. Tag only advisory findings with `repo/api-compatibility`.
