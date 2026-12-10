---
"owlgate": minor
---

Add bounded Oracle delegation with TTL/quota leases, global quiet window and custom availability script probes, deterministic PEP enforcement, structured compensation and safe `decide-review` handover, and Orca panel UI (`托管` collapsible between `Oracle` and `额度保底`, inline lease drawer, and handover controls).

Upgrade note: running mixed OwlGate CLI versions concurrently against the same host `owlgate.v1.sqlite` is unsupported; upgrade remote hosts before syncing delegation leases across paired environments (older remote CLIs without `delegation.supported` are safely skipped with a visible warning rather than receiving bare `presence resting`).
