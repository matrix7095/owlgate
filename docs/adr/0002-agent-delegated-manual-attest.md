# ADR-0002: Simplify Manual Attestation for User-Authorized Agent Execution

- **Status**: Superseded by [ADR-0003](0003-oracle-reviewer-policy-layer.md). The commands below are historical.
- **Date**: 2026-12-06
- **Author**: matrix7095

## Context

`INV-20` originally required an interactive controlling terminal (`/dev/tty` or `CONIN$`) and manual typing of the repository slug to issue `owlgate attest --manual`. In practice, when a user reviews an escalated run in an agent chat session and explicitly authorizes manual attestation, forcing the user to open a separate terminal and manually type the repository name adds friction without improving worker isolation.

## Decision

Simplify `owlgate attest --manual [--sha <sha>] --reason <text>` to work non-interactively so both humans and explicitly user-authorized host agents can execute it directly, while preserving the worker-isolation boundary:

1. Remove the interactive TTY, `/dev/tty`, and repository-name prompt requirements from `issueAttestation` (`source: "manual"`) and `handleAttest`.
2. Keep `OWLGATE_ACTIVE=1` strictly rejected (`MANUAL_FORBIDDEN_IN_WORKER`) so spawned reviewer, planner, arbitrator, and oracle workers can never issue manual attestations (paired with `INV-19`, which keeps attestation keys out of worker environments).
3. Keep non-empty `--reason` mandatory (`MANUAL_REASON_REQUIRED`) so every manual attestation carries an explicit audit reason in both the signed HMAC tag (`source: "manual"`, `manual: true`, `manual_reason`) and the SQLite ledger.

## Consequences

- `owlgate attest --manual --sha <sha> --reason "<text>"` succeeds in one non-interactive command when run outside a gate worker.
- Gate workers (`OWLGATE_ACTIVE=1`) remain blocked from manual attestation and still lack signing keys (`INV-19`, `INV-20`).
- Update `docs/invariants.md` (`INV-20`), `tests/invariants/INV-20.test.ts`, `tests/integration/gate-bypass.test.ts`, `docs/guide/getting-started.md`, and `skills/owlgate/SKILL.md`.
