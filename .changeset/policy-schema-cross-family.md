---
"owlgate": minor
---

Add role-level `cross_family` (`reviewer` and `oracle`, both defaulting to `prefer_cross`), optional `RoleCandidate.enabled` toggle, `policy-overlay.schema.json` contract, and kernel-level L2 short-circuiting.

Note: `cross_family.oracle` defaults to `prefer_cross` (preferring a model outside the author's family when available). Older CLI/plugin versions (`<= 1.1.1`) reject policies using `cross_family` or `enabled`; upgrade CLI and plugin together.
