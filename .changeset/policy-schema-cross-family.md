---
"owlgate": minor
---

Add role-level `cross_family` (`reviewer` and `oracle`, both defaulting to `prefer_cross`), optional `RoleCandidate.enabled` toggle, Oracle cross-family dispatch wiring (`oracle plan`/`decide`/`arbitrate`), session-reuse invalidation when a selected model changes or is disabled, and kernel-level L2 short-circuiting.

**Upgrade note**: `cross_family.oracle` defaults to `prefer_cross` (preferring a model outside the author's family when available). Older CLI/plugin versions (`< 1.2.0`, including all `1.1.x` releases) reject policies containing `cross_family` or `RoleCandidate.enabled`, and on those versions `resolvePolicyForHook` / `evaluateLocalReviewGate` returns `passThrough: true` (`allow`) on invalid policy files — so all enforcing hosts MUST upgrade CLI and plugin together to `>= 1.2.0` before committing a shared policy that uses either key.
