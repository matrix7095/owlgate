# ADR-0001: Architecture, Security Boundary, and Initial Engineering Decisions

- **Status**: Historical. [ADR-0003](0003-oracle-reviewer-policy-layer.md) supersedes the original execution and attestation model.
- **Date**: 2026-12-06
- **Source**: `owlgate` Product & Technical Design v1.2 (Appendix A & B)

## Context

`owlgate` is a greenfield TypeScript implementation for multi-agent evidence-based code gating and overnight autopilot on Orca (`>= 1.4.290`), without inheriting legacy Python `dual-gate` code or state. High-frequency multi-contributor commits require machine-enforced architecture boundaries, security invariants, contract compatibility, and migration safety before business logic lands.

## Decisions

1. **Repository & License**: `matrix7095/owlgate`, private during M0–M2, open-sourced under MIT at M3.
2. **Language & Runtime**: TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), Node.js `>= 24.0` (native `node:sqlite` WAL support verified on Orca's bundled Node `v24.22.3`). Single-file CLI bundle `dist/owlgate.mjs` via `esbuild`, runtime dependency allowlist `<= 3` (`canonicalize`, `picomatch`, `yaml`), zero install scripts.
3. **Platform-Independent Security Boundary**: HMAC-SHA256 signed annotated Git tags `refs/tags/owlgate/attest/<head_sha>` canonicalized via RFC 8785, enforced by a three-tier server defense hierarchy (`server` -> `receive` -> `detect`) selected exclusively by active probing (`INV-11`). Client hooks (`pre-push`, `agent.tool.before`) serve as early feedback only, not a security boundary.
4. **Built-in Forge Adapters**: `github`, `gitlab`, `gitea` (including Forgejo), and `generic-git` behind the `ForgeAdapter` seam; kernel reasons only about capabilities (`ForgeCapabilities`), never forge names.
5. **Deterministic L2 Risk Tiering**: `policy/l2-rules.yaml` plus built-in gate-relaxation detection deterministically assign L2; models may escalate L0->L1->L2 but never downgrade (`INV-02`, `INV-03`, `INV-18`).
6. **Three Stable Extension Seams**: `GateHandler`, `ModelProvider`, `ForgeAdapter` with integer `apiVersion` negotiation and conformance test suites. No premature seams for transport or notifications.
7. **Cross-Host Transport**: Local plugin worker executes CLI via `node:child_process`; remote hosts execute `owlgate ... --json --frame` through Orca's Host API terminal channel (`@@OG-BEGIN` / base64 / SHA-256 / `@@OG-END`), requiring zero SSH configuration or open ports.
8. **Event-Sourced Ledger**: `~/.local/state/owlgate/ledger.v1.sqlite` (SQLite WAL, `busy_timeout=5000`), `events` append-only source of truth, `runs` fully reconstructible (`INV-10`), expand-contract migrations (`min_reader`/`min_writer`) with automatic pre-migration backups (retain last 3).
9. **Single-Source Contracts**: `contracts/schemas/*.schema.json` compiles to `src/contracts/types.generated.ts` and zero-runtime-import standalone Ajv validators (`src/contracts/validators.generated.mjs`).
10. **Milestone Order & M0 Stability Skeleton**: M0 -> M1 -> M2 -> M3 strictly in order. All Chapter 6 CI mechanisms land in M0 before M1 business workflows. Self-hosting `owlgate/attest` required check activates upon the first M1 canary release (Section 6.6).
11. **CI Runner Policy (Public Open-Source)**: `matrix7095/owlgate` is a public MIT repository and runs CI on free GitHub-hosted runners (`ubuntu-latest`, `macos-latest`, `windows-latest` × Node `24` / `26`, plus `verify-tla` with Java 21 + pinned `tla2tools.jar` and OpenSSF Scorecard). No self-hosted runners are attached to this public repository.

## Consequences

- Every contributor PR is guarded by `npm run verify` locally and in CI before merge.
- No business code can introduce impure I/O into `src/kernel/`, break external JSON contracts without a major changeset, or drop invariant coverage without failing CI.
