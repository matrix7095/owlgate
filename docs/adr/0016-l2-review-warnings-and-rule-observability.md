# ADR-0016: High-Risk Review Warnings for Business Code Paths and End-to-End L2 Rule Observability

- **Status**: Accepted
- **Date**: 2026-12-15
- **Author**: matrix7095

## Context

In `owlgate` v4.5.x, `owlgate review` short-circuited with `ESCALATE_HUMAN` (exit `3`, `Matched rule #0 (risk=L2)`) before dispatching an AI Reviewer whenever any file in `baseSha..headSha` matched any rule in `policy/l2-rules.yaml`. Production usage revealed five defects:

1. **Perverse safety outcome on high-risk business code**: Branches touching `**/*.sql`, `**/migrations/**`, `auth/**`, or `billing/**` received zero AI code review, leaving humans to eyeball large diffs or run `owlgate review --skip` (which also bypassed Reviewer).
2. **Branch-sticky repeat deadlocks**: Because `owlgate review` evaluates `changedPaths` across the full branch range (`baseSha..headSha`), any earlier `.sql` or `migrations/` commit caused every subsequent pure application-code commit on the same branch to hit exit `3` again.
3. **False positives on non-secret `.env` templates**: `L2-PATH-SECRETS` (`**/{.env,.env.*,*.pem,*.key}`) hard-blocked `.env.example`, `.env.sample`, and `.env.template`.
4. **Dropped rule observability across six layers**: `assessRisk()` used `.find()` instead of `.filter()` (dropping additional matched files), `decide()` discarded matched rule IDs/files, `review-cmd.ts` wrote `rounds.result = null` and `rounds.reason = "Matched rule #0 (risk=L2)"`, `why` and `status` printed generic messages, and local/remote `PolicyTestView` stripped risk details completely.
5. **Misleading panel action**: Instant L2 escalation rounds with no worker session (`sessionId === null && terminalHandle === null`) still rendered `Resume · restarts agent` (`StepJumpControl`) in the Orca panel.

## Decision

### 1. Separate Review-Time High-Risk Warnings from Hard-Blocking Escalations (`review_mode`)

Extend `policy/l2-rules.yaml` `path_globs` entries with two optional fields:

- `review_mode: "block" | "warn"` (defaults to `"block"` when omitted, preserving fail-closed behavior for all custom rules).
- `exclude: string[]` (optional list of glob patterns excluded from a path rule).

Baseline classification in `policy/l2-rules.yaml`:

- **High-risk business code paths (`review_mode: warn`)**:
  - `L2-PATH-MIGRATIONS` (`**/migrations/**`)
  - `L2-PATH-AUTH` (`auth/**`)
  - `L2-PATH-BILLING` (`billing/**`)
  - `L2-PATH-SQL` (`**/*.sql`)
- **Gate-integrity & real secrets (`review_mode: block`)**:
  - `L2-PATH-POLICY-L2` (`policy/l2-rules.yaml`)
  - `L2-PATH-RUBRICS` (`.owlgate/rubrics/**`)
  - `L2-PATH-SECRETS` (`**/{.env,.env.*,*.pem,*.key}`, with `exclude: ["**/.env.example", "**/.env.sample", "**/.env.template"]`)
- **Commands, change types, and gate relaxation**: Always `review_mode: block` (`command_patterns`, `change_types`, `L2-BUILTIN-GATE-RELAXATION`).

Deterministic boundary rules:

1. **`assessRisk()` (`src/kernel/risk.ts`)**: Still classifies every rule hit as `tier: "L2"`, `deterministicTier: "L2"`, and `autoDecisionAllowed: false` (`INV-03` unchanged). Sets `reviewBlocking = true` whenever any matched rule has `reviewMode === "block"` (or if `tier === "L2"` without structured matches, failing closed).
2. **`oracle decide` (`src/kernel/delegation.ts#evaluateDelegationPep`)**: Unchanged. Checks `risk.tier === "L2"` and deterministically hard-blocks (`ESCALATE_HUMAN`, exit `3`, `blockedBy: "l2_risk"`) for **all** L2 categories, including migrations, auth, billing, and `.sql`.
3. **`owlgate review` (`src/kernel/policy.ts#decide`, `src/apps/cli/commands/review-cmd.ts`)**:
   - When `reviewBlocking === true` (or when `risk: "L2"` is passed to `decide()` without a `RiskAssessment`, keeping the pure kernel fail-closed): hard-blocks with `action: "human"` and exit `3`.
   - When warning-only L2 (`tier === "L2" && !reviewBlocking`): bypasses the catch-all `when: { risk: L2 } -> human` rule, **never** matches any `action: "skip"` rule, dispatches AI Reviewer (`action: "review"`), injects a `## High-Risk Focus Areas (L2 Review Warning)` section into Reviewer `spec.md`, allows incremental follow-up review (`!risk.reviewBlocking`) when a prior commit on the branch already passed, and attaches structured high-risk warnings across CLI, SQLite, forge commit status (`[Risk: ...]`), `why`, `status`, and the Orca panel.
4. **Monotonic merge (`src/adapters/fs/policy.ts#mergeL2RuleSetsMonotonic`)**: A repository's `policy/l2-rules.yaml` can add new rules or tighten a baseline rule from `review_mode: warn` to `review_mode: block` (same `id` + `pattern` or a new rule ID), but can **never** weaken a baseline `block` rule to `warn` or widen baseline `exclude` globs.
5. **Clean-sync carry-forward (`INV-16`)**: Unchanged. `riskTier === "L2"` never carries forward a prior `PASS` without running review.

### 2. Upgrade Impact & Opt-Out Recipes

On upgrade, existing repositories using the default `policy/default.yaml` move `**/migrations/**`, `auth/**`, `billing/**`, and `**/*.sql` in `owlgate review` from immediate exit-3 hard-blocking to AI Reviewer execution with high-risk focus instructions and visible warnings (writing `owlgate/review = success` with `[Risk: ...]` on `PASS`). Autonomous `oracle decide` remains hard-blocked on all four categories.

Repositories that prefer hard-blocking (`action: human`, exit `3`) in `owlgate review` for any of these paths have two supported opt-out recipes:

1. **Tighten via repository `policy/l2-rules.yaml`** (monotonic `warn -> block` upgrade on matching `id` + `pattern`, or a custom rule ID):
   ```yaml
   version: 1
   path_globs:
     - id: L2-PATH-MIGRATIONS
       pattern: "**/migrations/**"
       review_mode: block
       reason: Database migrations require human sign-off in this repository.
   command_patterns: []
   change_types: []
   ```
2. **Add an explicit path-scoped `human` rule in `.owlgate/policy.yaml`**:
   ```yaml
   rules:
     - when: { risk: L2 }
       then: { action: human }
     - when: { paths: ["billing/**"] }
       then: { action: human }
     - default:
       then: { action: review }
   ```

### 3. End-to-End L2 Rule Observability & Panel Session Guard

- `assessRisk()` uses `.filter()` over normalized, deduplicated `changedPaths` and returns structured `RiskRuleMatch[]` (`{ id, reason, matchedPaths, reviewMode }`). Empty `matchedPaths` (e.g., `L2-BUILTIN-GATE-RELAXATION` triggered by global or primary-repo policy layers) retains `reviewMode: "block"` and renders rule ID + reason directly without falling back to generic copy.
- Structured risk details are persisted in SQLite `rounds.result` JSON (zero DDL/schema migration) and `rounds.reason`, aligned with `oracle decide`. Legacy DB rows and older remote CLIs lacking risk fields degrade cleanly.
- Exact rule IDs, reasons, and all matched files surface consistently across `owlgate review` (text, JSON, `warnings`, forge status), `owlgate why <caseId>`, `owlgate policy test` (text + JSON), `owlgate status` / `--short` / `--attention`, local and remote `PolicyTestView`, and the Orca panel (`TimelineView`, `StepDetailBox`, and empty preview).
- `StepDetailBox` omits `StepJumpControl` (`Resume · restarts agent`) whenever `step.sessionId === null && step.terminalHandle === null`.

### 4. Amendment to `INV-02`

`INV-02` in `docs/invariants.md` is updated to state the exact two-surface boundary:
- Every hit in `policy/l2-rules.yaml` is deterministically `L2` (`autoDecisionAllowed: false`) and never auto-decided in `oracle decide`.
- In `owlgate review`, gate-integrity edits, real secrets, commands, change types, default/`block` rules, and `risk: "L2"` calls without `riskAssessment` deterministically return `action: "human"`; business code paths marked `review_mode: warn` never match `action: "skip"` and always run AI Reviewer with high-risk warnings.

## Accepted Risks & Trade-Offs

- **Broad `.sql` warning scope**: `L2-PATH-SQL` stays deterministic on `**/*.sql` with `review_mode: warn` instead of heuristic SQL DDL-vs-DML regex parsing. Pure DML query files (e.g., `sqlc` `queries/*.sql`) run normal AI review without exit-3 blocking while still getting SQL-focused AI scrutiny and a non-blocking warning.
- **Self-modification of `policy/l2-rules.yaml`**: Pull requests in `owlgate` itself that modify `policy/l2-rules.yaml` continue to trigger `L2-PATH-POLICY-L2` (`block`) and `L2-BUILTIN-GATE-RELAXATION` during `owlgate review`, requiring explicit human sign-off or user-authorized `--skip --reason`.
- **No clean-sync carry-forward on warning-only L2**: Merging `main` into a branch with earlier `.sql`/migration commits still runs an AI review rather than carrying forward silently, preserving `INV-16` fail-closed guarantees.
