---
"owlgate": minor
---

Run AI code review with high-risk focus instructions and structured risk warnings on business code paths (`migrations/`, `auth/`, `billing/`, `*.sql`) while keeping gate-integrity edits, real secrets, and `oracle decide` hard-blocked; exclude `.env.example`, `.env.sample`, and `.env.template` from `L2-PATH-SECRETS`; propagate exact matched L2 rule IDs, reasons, and all matched files end-to-end across `review`, `why`, `policy test`, `status`, and the Orca panel; and omit `Resume session` on instant escalation rounds without a worker session.
