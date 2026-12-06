# owlgate

Evidence-based multi-agent code gatekeeper, Oracle arbiter, and overnight autopilot for [Orca](https://orca.dev).

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node >= 24](https://img.shields.io/badge/node-%3E%3D24.0.0-brightgreen.svg)](package.json)

> **Release status**: `0.1.0` (Public MIT Open Source) — M0 (Stability Skeleton), M1 (Kernel, 4 Gates, 4 Forge Adapters, Worktree Pool, Empirical Sandbox, Full CLI), M2 (Orca Trusted-Worker Plugin, Cockpit Panel, `.owlgate` Verdict Editor), and M3 (Documentation & G1–G5 Verification) are implemented with cross-platform GitHub Actions CI (`Linux` / `macOS` / `Windows` × Node `24` / `26`) and TLA+ TLC verification.

## Quick Start (< 60 s, Zero Required Config)

Requires Node.js `>= 24.0.0` (uses built-in `node:sqlite` WAL).

```sh
npm ci
npm run build
node bin/owlgate.mjs init --json
node bin/owlgate.mjs doctor --json
node bin/owlgate.mjs submit --json
```

See [Getting Started Guide](docs/guide/getting-started.md) for single-vendor and multi-vendor setups.

## Key Capabilities

- **Platform-Independent Cryptographic Attestations**: RFC 8785 canonicalized HMAC-SHA256 signed annotated Git tags (`refs/tags/owlgate/attest/<head_sha>`) verified server-side across three defense tiers (`server` / `receive` / `detect`).
- **Four Built-In Forge Adapters**: `github` (github.com & GHES), `gitlab` (SaaS & self-managed CE/EE), `gitea` (Gitea & Forgejo), and `generic-git` (bare repos / `pre-receive`).
- **Empirical Verification (`INV-15`)**: Every blocking P0/P1 finding with a `repro` command is re-executed twice on `head` and once on `base` inside a 2-slot isolated worktree pool (`.owlgate/pool/{a,b}`). Pre-existing `base` failures downgrade to follow-ups instead of blocking unrelated PRs.
- **Deterministic L2 Guardrails (`INV-02`, `INV-03`, `INV-18`)**: Sensitive paths (`policy/l2-rules.yaml`), destructive commands, and gate-relaxation config diffs are deterministically L2. Models can only escalate risk, never downgrade.
- **Overnight Autopilot & Morning `ketchup`**: Delegates reversible L1 forks with mandatory `rollback_plan` when resting; pauses on L2; produces schema-validated `ketchup` morning briefings, TSV decision trails, and P13 fix-hierarchy `insights`.
- **Orca Cockpit Plugin (M2)**: `trusted-worker` plugin with 360 px right-sidebar cockpit (`总览` / `运行` / `记录` / `设置`), remote host synchronization over Orca's terminal channel (`--frame` base64 + SHA-256, zero SSH setup), `agent.tool.before` early guard, and `.owlgate` split-pane verdict editor.

## Guides & Reference

- [中文说明 (README.zh-CN.md)](README.zh-CN.md)
- [Getting Started](docs/guide/getting-started.md)
- [Forge & Server-Side Enforcement](docs/guide/forges.md)
- [Overnight Autopilot & Ketchup](docs/guide/overnight-autopilot.md)
- [Extending owlgate (1 Dir + 1 PR)](docs/guide/extending.md)
- [Architecture](ARCHITECTURE.md)
- [Security Invariants (`INV-01`..`INV-22`)](docs/invariants.md)
- [Rules & Enforcers](docs/rules.md)
- [Stability & Forge Support Matrix](docs/stability.md)
- [Wire Protocol & Framing](docs/protocol.md)
- [Dependencies Policy](docs/dependencies.md)
- [ADR-0001](docs/adr/0001-architecture-and-decisions.md)
- [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security Policy](SECURITY.md)

## Local Verification (Equals PR CI)

```sh
npm run verify
```

## License

MIT — see [LICENSE](LICENSE).
