---
"owlgate": patch
---

Preserve previously cached per-agent models across transient partial catalog failures (while still dropping uninstalled or CLI-missing agents), pass through Orca's `usageMetadata.failureKind` on quota snapshots, and surface actionable login-renewal / signed-out / cached-catalog hints in the OwlGate panel candidate list, inline model picker, and quota section.
