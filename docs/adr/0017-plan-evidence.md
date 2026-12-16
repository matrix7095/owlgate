# ADR-0017: Require attributable plans on selected project paths

## Context

An unattended author can omit a planning step. A recent plan on the same branch can belong to another task. Reminder hooks alone cannot verify that a commit was reviewed against the intended plan.

## Decision

A repository may set `oracle.require_plan_for` in its committed `.owlgate/policy.yaml`. Require a CLI and plugin release containing this option on every author and review host before enabling it. The earliest compatible release is the minor release containing this changeset. If 4.8.0 ships before this change, require 4.9.0 or later. Confirm support with a policy preview in a disposable checkout. Older clients can reject the unknown key or allow a push on a policy error. Do not count those clients as enforcement.

Use the last fetched origin default branch or an unambiguous main/master tracking branch. Use a local main/master only in a repository without an origin remote or origin tracking refs. If the remote baseline is missing and a local candidate requires plans, stop and fetch the default branch. Use a feature worktree and keep that baseline current. The proposed policy cannot remove the baseline requirement. Removing a required pattern or changing shared project scope in opted-in projects requires owner handling. Exemptions for other paths remain in place.

The author includes the approval's `OwlGate-Plan` trailer in every covered implementation commit. The CLI checks the whole default-branch range with both sides of renames and combined merge diffs. Combined Git diffs with `-z` separate a merge header and its path list with an extra NUL instead of an LF. Clean upstream merges need no trailer. Guarded merge resolutions do. The approval must be in the implementing worktree, have matching repository and branch lineage, a matching snapshot and an earlier ancestor commit. The reviewer verifies scope and any soft-landing watchpoints. A trailer alone never grants permission.

Store the verified plan ID, hash, approval commit, policy commit, base and head in the existing review round result. The local gate verifies that binding before allowing an existing pass. Changed policy or input requires revalidation. For covered changes require an attributable review instead of unbound clean-sync reuse, path skips or a manual skip reason. Uncovered changes retain INV-16 checks. Only a separately authorized change to the governing baseline can remove this requirement.

## Consequences

Reading the trusted policy costs local Git queries even for a cached verdict. Keep the hook offline and avoid walking the commit history on push. No new ledger tables or services. A local ledger cannot prove edit timing or authenticate remote status issuers. A protected branch must independently require the review status. Check automated releases before enabling the platform restriction.
