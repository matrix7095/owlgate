# Stability Levels & Platform Support Matrix

Every public CLI command, contract schema, and plugin capability declares its stability level (`stable` or `experimental`).
Removing any `stable` item requires a `major` release and an ADR (`docs/adr/`).

## External Contracts (`contracts/schemas/`)

| Contract | Schema Source | Stability |
|---|---|---|
| CLI JSON output | `contracts/schemas/cli-output.schema.json` | `stable` |
| Effective policy | `contracts/schemas/policy.schema.json` | `stable` |
| Layered policy overlay | `contracts/schemas/policy-overlay.schema.json` | `stable` |
| Reviewer verdict | `contracts/schemas/reviewer-conclusion.schema.json` | `stable` |
| Oracle conclusion | `contracts/schemas/oracle-conclusion.schema.json` | `stable` |

## CLI Commands

| Command | Stability |
|---|---|
| `init`, `doctor`, `review`, `oracle`, `dispute`, `policy`, `why`, `status`, `report`, `presence`, `decide-review`, `pause`, `resume`, `check-push`, `config`, `guidance`, `badge`, `quotas`, `upgrade`, `version` | `stable` |
| `remind` | `experimental` |

See the [command registry](../src/apps/cli/command-table.ts) for stability and the [CLI reference](./guide/usage.md#cli-reference) for individual subcommands.

## Plugin Capabilities

Orca plugin capabilities declared in `orca-plugin.json` are `stable` (validated against Orca `>= 1.4.292`).

## Forge Support Matrix

| Forge | Support Status | Supported Versions |
|---|---|---|
| GitHub / GHES | Built-in (`github`) | github.com + currently supported GHES releases |
| GitLab (SaaS & Self-Managed CE/EE) | Built-in (`gitlab`) | Current major + previous 2 major releases |
| Gitea | Built-in (`gitea`) | Latest 2 minor release lines |
| Forgejo | Built-in (`gitea`) | Latest 2 minor release lines |
| Generic Git (bare / Gitolite / cgit) | Built-in (`generic-git`) | Standard Git `>= 2.30` (soft-only via local `pre-push`) |
