# ADR-0008: Remove Policy `enforce` Toggle and Warn-Only Local Gate Mode

- **Status**: Accepted
- **Date**: 2026-12-09
- **Supersedes**: `ADR-0003` (`enforce: false` advisory escape hatch), `ADR-0004` (`enforce` layered merge and global `enforce: false` advisory notification rules)

## Context

`policy.schema.json` and `policy-overlay.schema.json` exposed a top-level boolean `enforce` field (default `true`), surfaced as the top-level “Block unreviewed pushes”switch in the Orca plugin's Settings → Policy tab.

In practice:

1. `enforce: false` only downgraded local hooks (`owlgate check-push --stdin` / `pre-push` and the plugin's `agent.tool.before` hook) to warn-only. It did not disable remote forge branch protection (`owlgate/review`) or `owlgate review` itself.
2. One-off bypasses are already handled cleanly with an audit trail via `owlgate review --skip --reason "<reason>"`, and path-scoped skips are handled via declarative `rules` (`then: { action: skip }`).
3. Keeping `enforce` occupied the top visual slot of the Policy tab above `Reviewer` and `Oracle` model chains and added special-case relaxation/warning-suppression branches in `src/apps/shared/review-gate.ts`, `src/kernel/risk.ts`, plugin draft state, and worker RPCs.

## Decision

1. **Breaking Schema & Runtime Removal (`major` changeset)**:
   - Delete `enforce` from `contracts/schemas/policy.schema.json`, `contracts/schemas/policy-overlay.schema.json`, and `policy/default.yaml`, and regenerate `src/contracts/`.
   - Remove the `enforce === false` warn-only branch (`enforce_disabled`) and warning-suppression special cases from `src/apps/shared/review-gate.ts`, and remove the `enforce` relaxation check from `src/kernel/risk.ts#detectPolicyRelaxation`.
   - Remove `enforce` from CLI `doctor` / `policy test` payloads, policy loader/writer overlays, plugin worker/RPC patches, and the “Block unreviewed pushes”switch in `src/apps/plugin/panel.tsx`.
2. **Fail-Closed Active Migration & Historical Base-Ref Diff Safety**:
   - Active global or repository policy files still containing `enforce` fail schema validation with an explicit hint instructing the user to manually delete the `enforce` line (neither `owlgate config unset enforce` nor the panel can load an invalid overlay).
   - `evaluateLocalReviewGate` fails closed (`decision: "deny"`, `reason: "policy_config_error"`) on both target-SHA and working-tree paths when a repository `.owlgate/policy.yaml` still contains the retired `enforce` key, preventing repositories that previously declared `enforce: true` from silently failing open. Global policy files containing `enforce` continue to fail closed via `resolvePolicyForHook` (global layer ignored with warning while default + repo policy enforces).
   - `resolvePolicyDiffForRange` strips legacy `enforce` (alongside `review.reviewer_family`) strictly when loading historical `baseSha` refs (`allowHistoricalPolicyFields: true`), avoiding false-positive `l2RulesRemovedOrWeakened` classifications when diffing against pre-v3 commits.

## Consequences

- Local review gating (`pre-push` and `agent.tool.before`) always blocks unreviewed commits unless covered by `head_reviewed`, `clean_sync_carry_forward`, `policy_skip`, or an explicit `owlgate review --skip --reason "<reason>"`.
- Existing global (`~/.config/owlgate/policy.yaml`) or repository (`.owlgate/policy.yaml`) configs that still declare `enforce` must manually delete that line before reloading or pushing.
- The Settings → Policy panel flows directly from scope selection into `Reviewer` and `Oracle` model configuration.
