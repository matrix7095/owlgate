---
id: owlgate/reviewer-behavior
version: 1
description: Trace changed behavior at the boundary with its direct consumers.
roles: [reviewer]
stages: [review]
paths: ["**/*"]
default_enforcement: advisory
precheck:
  kind: review_behavior
---

- Delivery: lost ACK, retry, recovery alert.
- State: stale keys, restart, rollback.
- Inputs: units, IDs, defaults, errors.
- UI: late replies after navigation or failed save.
