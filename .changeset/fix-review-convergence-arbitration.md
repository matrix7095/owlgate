---
"owlgate": patch
---

Fix v1 review convergence and arbitration regressions: restore baseline regression and round-2 freeze guardrails in Reviewer prompts, exclude generated bundles/lockfiles from review effort escalation and incremental diff truncation, pass Oracle upheld and branch-level overruled context into subsequent review rounds (while ignoring re-raised overruled findings), restrict Oracle arbitration gating to `blocker` findings, and pace second auto-arbitration instead of immediately escalating at round 4.
