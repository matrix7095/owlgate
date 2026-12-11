# ADR-0012: Drop Legacy Compatibility Shims & Simplify Codebase Architecture

- **Status**: Accepted
- **Date**: 2026-12-11
- **Supersedes**: `ADR-0007` item 2 retention of `oracle-conclusion.schema.json#points`, `cli-output.schema.json#next_cursor`, and `ForgePort.getCommitStatus`; `ADR-0008` retired-key special-case hints and historical normalization shims

## Context

Even after the v2 baseline cleanup (`ADR-0007`) and v3 feature additions (bounded delegation leases, composable rubrics, quota fallback, bilingual i18n, Orca Host API 1.10), the codebase retained several legacy compatibility layers and duplicated scaffolding:

1. **Contract leftovers**: `contracts/schemas/cli-output.schema.json` still declared an unused `next_cursor` field and `contracts/schemas/oracle-conclusion.schema.json` still declared a legacy `points` array alongside structured `findings` and `summary`.
2. **Retired policy-key shims**: `src/adapters/fs/policy.ts`, `src/apps/shared/review-gate.ts`, `src/apps/plugin/hook.ts`, `src/apps/plugin/policy-scope-store.ts`, and `messages/*.json` carried special-case detection, historical field normalization (`allowHistoricalPolicyFields`), and dedicated i18n notifications for retired v1 keys (`enforce`, `review.reviewer_family`).
3. **Pre-v3 remote CLI & plugin RPC shims**: `worker.ts`, `remote-host-service.ts`, `v1-panel-service.ts`, `host-capabilities.ts`, and `panel.tsx` carried the legacy `v1.presence.set` RPC alias, `ensureRemoteDelegationCapable` / `route: "legacy"` / `delegation.supported: false` fallback branches, `probeRemoteVersion`, and `quotas.unsupported` probing for pre-v3 remote CLIs.
4. **Cross-module duplication**: Plugin (`panel.tsx`, `worker.ts`, `remote-host-service.ts`, `orca-env.ts`, `panel/*`), CLI (`oracle-cmd.ts`, `review-cmd.ts`, `review-helpers.ts`, `worktree-badge-service.ts`), shared services (`delegation-state.ts`), adapters (`session-tokens.ts`, `policy-writer.ts`, `codex-hook-trust.ts`), and kernel (`roles.ts`, `oracle-roles.ts`, `rubrics.ts`) accumulated substantial duplicated boilerplate.

## Decision

1. **Breaking Schema Cleanup (`R-09`, `major` changeset)**:
   - Remove unused `next_cursor` from `contracts/schemas/cli-output.schema.json`.
   - Remove legacy `points` from `contracts/schemas/oracle-conclusion.schema.json` and regenerate `src/contracts/`.
   - Remove every `points` producer and consumer (`src/kernel/oracle-roles.ts` `buildOraclePlanSpec` & `formatPlanFindingsForDisplay`, `src/kernel/rubrics.ts` `enforcePlanRubricSeverityCap`, `src/apps/cli/commands/oracle-cmd.ts`, `src/kernel/case-summary.ts`). Rubric downgrade notes are returned via the existing structured `downgraded` return value and surfaced in CLI output rather than mutating the schema-validated conclusion object.
   - **Stray `points` handling (fail-closed)**: Because `oracle-conclusion.schema.json` enforces `additionalProperties: false`, any stray `points` field emitted by an Oracle agent hard-fails schema validation and triggers the existing single structured retry (`canRetryInvalid`, `retryCount < 1`) with the exact schema error.
2. **Drop Retired Policy-Key Shims & Dead Holdovers**:
   - Remove `RetiredPolicyKey`, `isRetiredReviewerFamilyIssue`, `isRetiredEnforceIssue`, `findRetiredPolicyKeyIssue`, `formatRetiredPolicyKeyHint`, `normalizeHistoricalPolicyFields`, `allowHistoricalPolicyFields`, `stripLegacyRemoteEnforce`, `sanitizePolicySummaryView`, and `gate_notify_retired_*` messages. Unknown policy keys fail standard Draft-07 schema validation (`additionalProperties: false`).
   - Remove unused backward-compat holdover `ForgePort.getCommitStatus` (zero production callers across `src/`) and redundant `DelegationSnapshotView.supported` constant.
3. **Retain SQLite Column Backfill (`store.ts` / `readonly.ts`)**:
   - Keep the compact data-driven `ensureColumn` backfill in `SqliteV1Store` (`src/adapters/sqlite/store.ts`) for `rounds.cli_version`, `rounds.prompt_hash`, `findings.acceptance_criteria`, and `findings.rubric_id` so existing `owlgate.v1.sqlite` ledgers created before `#60`/`#76`/`#123` remain readable and writable by `SqliteV1Store` and `src/adapters/sqlite/readonly.ts` without crashing on upgrade.
4. **Drop Pre-v3 Remote CLI & Plugin RPC Shims**:
   - Remove `v1.presence.set` (callers use `v1.delegation.grantLease` / `v1.delegation.revokeLease`), `ensureRemoteDelegationCapable`, `delegation.supported: false` / `route: "legacy"`, `probeRemoteVersion`, and `quotas.unsupported`.
   - When a paired remote host returns an incompatible payload (missing `pipelines` or `cliVersion`), surface a clear error instructing the user to upgrade the remote `owlgate` CLI.
5. **Architectural Simplification**:
   - Consolidate duplicated plugin caches, host RPC dispatch, remote payload mappers, panel action/UI builders, CLI worker orchestration, transcript token parsers, and kernel/adapter utilities while keeping all active user-facing features, invariants (`INV-02/03/07/16/18/20`), and readability intact.

## Consequences

- Breaking contract removals (`next_cursor`, `points`) require a `major` release (`4.0.0`) and paired remote CLIs must match the current protocol.
- Existing local `owlgate.v1.sqlite` ledgers continue to work seamlessly via `ensureColumn`.
- Codebase surface area and maintenance burden drop significantly with zero loss of active functionality.
