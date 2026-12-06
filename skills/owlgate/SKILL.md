---
name: owlgate
description: Evidence-based multi-agent code gatekeeper, Oracle arbiter, and overnight autopilot CLI for Orca.
---

# owlgate Skill

Agent workflows do not need to memorize commands upfront: `pre-push` and CLI error messages print the exact `next_command` to run (Section 3.4).

Use this skill only for judgment calls:

1. **Before coding risky changes**: run `owlgate plan-review --plan <file>` when modifying cross-repo protocols, persistent schemas, irreversible flows, or L2 paths under `strict-guard`.
2. **When encountering a reversible L1 fork**: run `owlgate decision --question "<q>" --options '<json>'`. Do not bypass L2 deterministic blocks.
3. **Before merging to protected branches**: run `owlgate submit` to execute empirical verification and issue a signed attestation tag.
4. **Manual attestation** (`owlgate attest --manual --sha <sha> --reason <text>`): run only after explicit user approval; forbidden inside `OWLGATE_ACTIVE=1` gate workers (`INV-20`).
