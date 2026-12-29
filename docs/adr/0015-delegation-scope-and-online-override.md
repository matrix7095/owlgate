# ADR-0015: Delegation Lease Isolation, Bounded Online Override, and Fail-Closed PEP Guards

- **Status**: Accepted
- **Date**: 2026-12-14
- **Author**: matrix7095

## Context

An end-to-end audit of bounded delegation (`presence`, `oracle decide`, status forwarding, and the Orca panel) identified cross-repo leakage, non-functional online overrides during scheduled/script resting modes, and fail-open PEP/pause edge cases:

1. `SqliteV1Store.getActiveDelegationLease(nowIso, null)` fell back to `rows[0]`, leaking repo-scoped leases into global or unrelated-repo views (including `owlgate status --all` and forwarded status). Conversely, `revokeActiveDelegationLeases(nowIso, repo)` matched `scope_type = 'global' OR repo = ?`, allowing a repo-scoped grant or revoke to destroy an active global lease.
2. `owlgate presence online` and the panel “Return online” action only revoked rows in `delegation_leases`, leaving effective presence stuck at `resting` during `quiet_window` or `script_resting`, while `settleDelegatedDecisionTx` did not guard non-lease decisions against concurrent online return.
3. `evaluateDelegationPep` skipped `delegation.allowed_paths` when `affected_paths` was empty, `grantBoundedDelegationLease` permitted creating leases when `delegation.enabled: false`, and `oracle decide` evaluated PEP before checking `paused` (exiting `3` and writing ledger rows instead of failing closed with exit `2`).

## Decision

1. **Strict `StorePort` lease-scope semantics**:
   - `getActiveDelegationLease(nowIso, repo)`: when `repo` is provided, matches active `scope_type = 'repo' AND repo = ?` first, then falls back strictly to `scope_type = 'global'`. When `repo` is `null`/omitted, returns only `scope_type = 'global'` (never an unrelated repo-scoped lease).
   - `revokeActiveDelegationLeases(nowIso, repo)`: when `repo` is provided, revokes strictly `scope_type = 'repo' AND repo = ?` (preserving active global leases). When `repo` is `null`/omitted (global `presence online`, global `presence revoke`, or global `presence resting --global`), revokes all active leases across the host so host-wide commands cleanly supersede stale repo leases. Passing `--repo` outside a Git repository fails with exit code `2` instead of revoking globally.
   - `owlgate status --all`, forwarded status reads and local panel snapshots resolve the active repository independently of history filtering. For `local/<folder>`, the delegation key is a versioned digest of the canonical Git common directory and its filesystem identity. Linked worktrees share that directory. A network origin in the same `local/` namespace uses its full remote identity instead. Cases and availability scripts keep the original slug.
   - A folder name alone cannot prove who received a lease. Older local grants require a new grant. Legacy online overrides still restrict delegation until expiry or a host-wide reset. A scoped grant clears only its own override.
2. **Time-bounded online override stored in `settings` (zero schema migration, wire-compatible)**:
   - Route precedence becomes `paused > PEP / disabled_in_repo > liveLease > onlineOverride > scriptProbe > quiet_window > default_online`.
   - `owlgate presence online [--repo] [--for <dur> | --until <HH:MM>]` (and the panel “Return online” / “Revoke lease” action) revokes active leases in scope and, when effective presence would still be `resting` (`quiet_window` or `script_resting`) or when an explicit duration/clock is supplied, writes a time-bounded JSON override (`{ scopeType, repo, createdAt, expiresAt }`) under `onlineOverrideSettingKey(repo)` (`delegation:online_override` for global, `delegation:online_override:repo:<normalized_slug>` for repo).
   - Default override duration covers the remaining `quiet_window`, or `max(quietWindowRemainingMs, default_lease_ttl)` when `script_resting`. Granting a new lease clears matching online overrides (`global` grant clears global + all repo overrides; `repo` grant clears that repo's override).
   - `owlgate presence revoke [--repo]` revokes active leases without creating an online override and truthfully reports the resulting effective `presence` and `route`.
   - **Wire & version-skew compatibility**: `DELEGATION_ROUTE_KINDS` is unchanged. Active online overrides emit `presence: "online"`, `route: "default_online"`, `reasonCode: "online_override"`, `reasonParams: { expiresAt }`, and optional `onlineOverrideUntil`. Older Orca plugin versions accept `("online", "default_online", false)` under `isValidDelegationRouteState`; newer plugin versions read `onlineOverrideUntil` / `reasonCode === "online_override"` so the status bar stays `Online` until expiry and schedules a tick at expiry. If an older paired remote CLI ignores the online override and remains `resting` after refresh, the plugin worker surfaces an explicit error instead of reporting success.
   - **Atomic settlement guard**: `settleDelegatedDecisionTx` checks the resolved delegation key, the original case slug and the global key when settling non-lease (`leaseId: null`) decisions, safely escalating to `human` if the user returned online while Oracle was running.
3. **Fail-closed PEP, pause priority, and decision round fidelity**:
   - `evaluateDelegationPep` denies with `blockedBy: "allowed_paths"` when `delegation.allowed_paths` is non-empty and `affected_paths` is empty.
   - `grantBoundedDelegationLease` rejects lease creation when effective scope policy sets `delegation.enabled: false` (global policy checked for `--global`; repo policy checked for `--repo`).
   - `oracle decide` checks `paused` before PEP and before writing any `cases`/`rounds` rows (exit `2`, code `PAUSED`), and persists `effective_result: "ESCALATE_HUMAN"` + `escalated_reason` into `rounds.result` whenever a raw `DECIDE` conclusion is downgraded or fails atomic settlement.

## Accepted Risk & Trade-Offs

- **Host-scope snapshots without a selected repository**: Because `getActiveDelegationLease(nowIso, null)` no longer returns arbitrary repo-scoped leases, callers running completely outside any repository see only global leases; repository-scoped leases are evaluated within their repository context.
- **Fail-closed `allowed_paths` & script timezone alignment**: Existing `oracle decide` options files that omit `affected_paths` will now escalate (`exit 3`) whenever `delegation.allowed_paths` is configured. Unconfigured `delegation.script` timezone defaults align to `Asia/Shanghai` across CLI, shared state, and panel (`--timezone` flag overrides).
