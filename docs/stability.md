# Stability Levels & Platform Support Matrix

Per Section 6.8, every public CLI command, contract schema, extension seam, and plugin capability declares its stability level (`stable` or `experimental`).
Removing any `stable` item requires at least 2 minor releases of deprecation warnings before removal in the next major release.

## Extension Seams (Section 4.2)

| Seam | `apiVersion` Range | Stability | Status |
|---|---|---|---|
| `GateHandler` | `1..1` | `stable` | Implemented (`plan-review`, `decision`, `release-qa`, `arbitration`) |
| `ModelProvider` | `1..1` | `stable` | Implemented (`orca-catalog`, `external-command`) |
| `ForgeAdapter` | `1..1` | `stable` | Implemented (`github`, `gitlab`, `gitea`, `generic-git`) |

## External Contracts (Section 6.3)

| Contract | Schema Source | Stability |
|---|---|---|
| CLI JSON output | `contracts/schemas/cli-output.schema.json` | `stable` |
| Worker verdict | `contracts/schemas/verdict.schema.json` | `stable` |
| Configuration | `contracts/schemas/config.schema.json` | `stable` |
| Attestation tag payload | `contracts/schemas/attestation.schema.json` | `stable` |
| External model router output | `contracts/schemas/model-selection.schema.json` | `stable` |
| Remote framing metadata | `contracts/schemas/frame.schema.json` | `stable` |
| Morning `ketchup` brief | `contracts/schemas/ketchup.schema.json` | `stable` |

## CLI Commands (Section 4.13)

| Command | Stability | Status |
|---|---|---|
| `init`, `doctor`, `submit`, `plan-review`, `decision`, `status`, `show`, `verify-push`, `attest`, `merge --pr`, `audit`, `ketchup`, `trail`, `presence`, `pause`, `resume`, `key`, `forge`, `self`, `version` | `stable` | Implemented (`0.1.0`) |
| `dispute`, `merge --stack`, `insights` | `experimental` | Implemented (`0.1.0`) |

## Plugin Capabilities (Section 4.6)

`workspace:read`, `workspace:write`, `terminal:send`, `terminal:read`, `agent:read`, `storage:own`, `secrets:own`, `settings:own`, `notifications:show` — `stable` (implemented in M2, validated against Orca `1.4.290`).

## Forge Support Matrix (Section 4.8 & 6.5)

| Forge | Support Status | Supported Versions |
|---|---|---|
| GitHub / GHES | Built-in (`github`) | github.com + currently supported GHES releases (transcript replay) |
| GitLab (SaaS & Self-Managed CE/EE) | Built-in (`gitlab`) | Current major + previous 2 major releases |
| Gitea | Built-in (`gitea`) | Latest 2 minor release lines |
| Forgejo | Built-in (`gitea`) | Latest 2 minor release lines |
| Generic Git (bare / Gitolite / cgit) | Built-in (`generic-git`) | Standard Git `>= 2.30` |
| Bitbucket Data Center / Azure DevOps | Community via `ForgeAdapter` | Must pass `tests/conformance/` |
| Gerrit (`refs/for/*`) | **Unsupported** | Change-ref review model differs fundamentally from PR/branch attestation flow |
