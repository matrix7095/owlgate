# ADR-0007: Re-Baseline on v2 & Drop Legacy Compatibility Layers

- **Status**: Accepted
- **Date**: 2026-12-09
- **Supersedes**: `ADR-0001` item 7 (`--frame` framing flag), `ADR-0004` legacy `review.reviewer_family` read-alias compatibility

## Context

OwlGate evolved from v0.x through v1.0–v1.11 with multiple transitional compatibility layers:

1. `review.reviewer_family` remained in `contracts/schemas/policy.schema.json` and `contracts/schemas/policy-overlay.schema.json` as a deprecated alias for `cross_family.reviewer`.
2. CLI flags (`--frame`), removed v0 command hint tables (`REMOVED_COMMAND_HINTS`), and legacy `ledger.v1.sqlite` doctor checks remained after v0 was retired.
3. The Orca plugin carried compatibility branches for pre-1.0, pre-1.3, pre-1.5, and pre-1.11 remote CLIs (`toLegacyPolicyPatch`, `buildLegacyPipelinesFromRows`, `legacyPipelines`, duplicate `reviewers`/`oracles` snapshot rows, legacy unmarked shim detection, and legacy storage key cleanup).
4. Unused internal exports and dead snapshot fields (`prompts`, `latestCliVersion`, `deleteSetting`, `replyMessage`, `resolveCaseTokens`, `mergeCodexHooks`, `decideArbitration`, `isActiveWorkerTerminalInDb`, `diagnostics.record`, etc.) accumulated across layers.

We are declaring the current v1.11 feature set as the clean baseline for the next major release (`2.0.0`).

## Decision

1. **Breaking Schema Cleanup (`R-09`, `major` changeset)**:
   - Remove `review.reviewer_family` from `contracts/schemas/policy.schema.json` and `contracts/schemas/policy-overlay.schema.json` and regenerate `src/contracts/`.
   - Use `cross_family.reviewer` and `cross_family.oracle` exclusively in policy loading, merging, risk relaxation detection, policy writing, and plugin RPCs.
2. **Drop CLI & Plugin Legacy Compatibility Branches**:
   - Remove `--frame` CLI flag, `REMOVED_COMMAND_HINTS` v0 command mapping, and `owlgate doctor` check for `ledger.v1.sqlite`.
   - Remove plugin compatibility shims for pre-1.11 remote CLIs (`buildLegacyPipelinesFromRows`, `toLegacyPolicyPatch`, `legacyPipelines`, `reviewers`/`oracles` duplicate panel snapshot rows, unmarked pre-marker shim matching, and legacy storage key migration).
   - When a paired remote CLI omits `pipelines` from `status --json`, surface an explicit `hostError` instructing the user to upgrade the remote CLI instead of silently rendering an empty timeline.
   - Keep `SqliteV1Store.ensureColumn` migrations so existing `owlgate.v1.sqlite` databases created before v1.7 continue to open cleanly without data loss.
   - Keep `owlgate status --json` backward-compatible CLI fields (`reviewers`, `oracles`, `pipelines`), `oracle-conclusion.schema.json` `points`, `cli-output.schema.json` `next_cursor`, `ForgePort.getCommitStatus`, and marker-based shim protection (`# owlgate-plugin-shim` / `rem owlgate-plugin-shim`).
3. **Architectural Simplification**:
   - Consolidate duplicated plugin caches, policy save orchestration, paired-host terminal drivers, and shared git/CLI helpers while preserving all user-facing CLI commands and Orca panel features.

## Consequences

- Repositories or global configs still setting `review.reviewer_family` fail schema validation and must migrate to `cross_family.reviewer`.
- Paired remote hosts running pre-1.11 CLIs must upgrade to the bundled CLI via the plugin System tab or `npm install -g owlgate`.
- Codebase surface area shrinks substantially with no removal of active v1.11 user-facing capabilities.
