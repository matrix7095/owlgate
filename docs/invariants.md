# Security & Correctness Invariants

Every active (non-retired) invariant below maps 1:1 to `tests/invariants/INV-xx.test.ts` (enforced by `pnpm run check:invariants`).
Rows marked `Retired in v1` were formally retired in [ADR-0003](./adr/0003-oracle-reviewer-policy-layer.md) and are skipped by `check:invariants`.
Adding, removing, or modifying any invariant requires an ADR under `docs/adr/` and maintainer review.

| ID | Invariant |
|---|---|
| `INV-01` | **Retired in v1** (ADR-0003). Platform `owlgate/review` commit status replaces HMAC attestations and `owlgate/attest` tags. |
| `INV-02` | Matches in `policy/l2-rules.yaml` never qualify for automatic decisions. `kernel/risk.ts` returns L2 and `autoDecisionAllowed: false`. `oracle decide` blocks every L2 category. In `owlgate review`, gate integrity, real credentials, high-risk commands or change types and `review_mode: block` rules deterministically yield `action: human`. High-risk business paths with `review_mode: warn` never match `action: skip`. They always receive AI review and a structured risk warning (ADR-0016). |
| `INV-03` | Models cannot lower the deterministic L2 rating from `kernel/risk.ts`. |
| `INV-04` | **Retired in v1** (ADR-0003). Oracle rules `upheld` or `overruled` on each item. This replaces `WAIVE_AND_MERGE` and the separate `arbitrator` role. |
| `INV-05` | **Retired in v1** (ADR-0003). Post-run checks require `HEAD === head_sha` and empty `git status --porcelain` output. They replace four-tuple settlement. A failed check exits 5. |
| `INV-06` | **Retired in v1** (ADR-0003). The retry UUID (`sha256(case_id + round)`) and `rounds` primary key prevent duplicate dispatch after removal of lease settlement in `settle.ts`. |
| `INV-07` | Block new `review` and `oracle` dispatches and `config set\|unset\|promote` changes when `OWLGATE_ACTIVE=1` or `ORCA_TERMINAL_HANDLE` matches a fresh `running` round in `owlgate.v1.sqlite` (`rounds.terminal_handle` and `isRunningCaseFresh`). See `kernel/review-loop.ts#canInitiateGate` and `usecases/start-guard.ts#checkGateInitiationWithDb`. |
| `INV-08` | **Retired in v1** (ADR-0003). OwlGate creates `owlgate.v1.sqlite` without reading or migrating `ledger.v1.sqlite`. |
| `INV-09` | **Retired in v1** (ADR-0003). OwlGate no longer issues attestation tags or checks the HMAC-SHA256 `mac`. |
| `INV-10` | **Retired in v1** (ADR-0003). OwlGate persists `cases`, `rounds`, `findings` and `settings` directly and retires the event-sourced `events` and `runs` tables. |
| `INV-11` | **Retired in v1** (ADR-0003). OwlGate removes three-level `server`, `receive` and `detect` probing. |
| `INV-12` | **Retired in v1** (ADR-0003). The code host owns PR merges. OwlGate drops the `strict-guard` preset. |
| `INV-13` | **Retired in v1** (ADR-0003). A required platform `owlgate/review` status check replaces the server-side `pre-receive` attestation hook. |
| `INV-14` | **Retired in v1** (ADR-0003). OwlGate issues no attestations. With `reviewer_family: prefer_cross` it identifies a same-family fallback when no other family is available. Orca still dispatches the Reviewer independently. |
| `INV-15` | **Retired in v1** (ADR-0003). The Reviewer runs `repro` in its own session after removal of `preflight.ts` and dual-copy reproduction in `WorktreePool`. |
| `INV-16` | Reusing `PASS` after a clean mainline sync must fail closed. Reject L2, baseline regression, errors and missing objects. Non-generated source patches must match byte for byte including whitespace or exactly match a conflict-free `git merge-tree --write-tree` result. Binary blob hashes must match. Only tests and docs allow additive conflicts, with an empty `diff3` base and both additions preserved verbatim. Allow deltas covered solely by `paths` plus `only` skip rules or an empty diff already merged upstream. Only trusted baseline `review.generated_paths` can designate generated files. Allow `worktreePath` fallback only if a rename removed the original branch ref and ancestry holds. See `kernel/roles.ts#canCarryForwardCleanSync`, `kernel/roles.ts#evaluateMergeTreeCleanSync`, `kernel/roles.ts#isPureAdditiveDiff3Resolution` and `usecases/evidence/clean-sync.ts` (ADR-0005, ADR-0006, ADR-0014). |
| `INV-17` | **Retired in v1** (ADR-0003). The code host performs merges. |
| `INV-18` | `kernel/risk.ts` classifies policy changes that weaken the gate as L2, including edits to `.owlgate/policy.yaml` and `policy/l2-rules.yaml`. They never qualify for automatic decisions. |
| `INV-19` | **Retired in v1** (ADR-0003). OwlGate removes worker `HOME` isolation and the environment allowlist. There is no local signing key. |
| `INV-20` | Reject manual `owlgate review --skip` with exit 2 when `OWLGATE_ACTIVE=1` or `--reason` lacks nonempty text. |
| `INV-21` | **Retired in v1** (ADR-0003). OwlGate removes `receive` and `detect` defenses and mainline attestation recognition. |
| `INV-22` | **Retired in v1** (ADR-0003). The kernel stops materializing `repro.files` in the worktree. Post-run checks catch tampering (exit 5). |
