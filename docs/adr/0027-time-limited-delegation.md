# ADR-0027: Manual delegation ends on time or revocation

- **Date**: 2026-12-29

## Context

An owner may delegate routine engineering choices for an afternoon. The sixth eligible decision used to interrupt that period. [Issue #521](https://github.com/matrix7095/owlgate/issues/521) also identified the risk of extending a grant that the owner approved under the old terms. An older panel could describe a count without sending it to the CLI.

## Decision

Use the duration and scope the owner selects. Keep the existing pause, repository policy, risk checks, evidence and rollback requirements. Recheck the active grant inside the transaction that records each decision. A concurrent decision cannot consume another decision's authority.

A new grant requires an explicit operation, `presence delegate` or `v2.delegation.grantLease`. The old operation fails before a write. This holds when a cached status predates a host upgrade. A paired grant also needs a live, compatible status and a receipt with a valid scope and duration. Status format 2 removes the counters under [ADR-0021](0021-versioned-status-format.md). The paired reader validates format 1 separately so the owner can inspect decisions and return online during an upgrade. It never uses this format to grant authority. Scripts still return the same presence states.

Keep the historical SQLite columns private to the adapter. New records use the previously invalid pair `0/0`. Older clients see an exhausted grant. New clients treat every other pair as requiring renewal. Until revocation, renewal or expiry, that grant also prevents fallback to a script in its scope. A larger numeric limit would eventually interrupt work again. Dropping the columns would erase historical values and make mixed-version access unsafe.

## Consequences

Owners must [upgrade both ends](../guide/overnight-autopilot.md#upgrading-from-a-version-with-a-decision-limit) and choose again. Existing decisions remain reviewable. A rollback requires revoking new grants and explicitly granting under the previous version. No provider quota, dispatch frequency or privilege for protected actions changes.
