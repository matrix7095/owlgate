# Changelog

## 0.1.0 (2026-12-06)

Initial public release of **OwlGate** (`matrix7095/owlgate`) with unified repository, CLI (`owlgate`), and Orca Desktop plugin (`matrix7095.owlgate`) naming.

### Highlights

- **Stability Skeleton & Verification Guards**: Single-source JSON Schemas (`contracts/schemas/*.schema.json`) compiled to TypeScript types and standalone zero-import Ajv validators, AST architecture layering checker, 22 tracked invariants (`INV-01`..`INV-22`), rules-enforcer verifier, inline exception ratchet (`owlgate-allow`), schema breaking-change detector, dependency policy (`<= 3` runtime deps, zero install scripts), TLA+ models with negative variants, and meta-tests.
- **Kernel, Gates, Oracle Arbiter & Attestation**: Deterministic L2 guardrails (`policy/l2-rules.yaml`), empirical base-vs-head repro verification in a 2-slot isolated worktree pool (`.owlgate/pool/{a,b}`), delta convergence review loop with isolated worker `HOME`, RFC 8785 HMAC-SHA256 signed annotated Git tags (`refs/tags/owlgate/attest/<head_sha>`), SQLite WAL expand-contract ledger (`~/.local/state/owlgate/ledger.v1.sqlite`), user-wide ordered model chains (`~/.config/owlgate/settings.json`), and built-in `github`, `gitlab`, `gitea`, and `generic-git` forge adapters.
- **Overnight Autopilot & Morning `ketchup`**: Reversible L1 Oracle decision delegation with mandatory `rollback_plan`, deterministic L2 pause, `ketchup` morning briefings, TSV `trail`, and P13 fix-hierarchy `insights`.
- **Orca Trusted-Worker Plugin (`matrix7095.owlgate`)**: Compact right-sidebar cockpit (`总览`, `记录`, `设置`), Orca native host switcher and model catalog integration, zero-SSH remote terminal `--frame` transport, one-click bundled/remote CLI installation, `agent.tool.before` early guard, secret-redacted diagnostics export, and `.owlgate` isolated verdict editor.
