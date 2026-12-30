# OwlGate v1 Protocol, Schemas & Storage

## JSON Schemas (`contracts/schemas/`)

All runtime types and standalone zero-dependency validators in `src/contracts/` are generated from `contracts/schemas/*.schema.json` via `pnpm run contracts:generate` and verified by `pnpm run contracts:check`:

| Schema | Purpose |
|---|---|
| `cli-output.schema.json` | Envelope for all `--json` CLI responses (`schema_version`, `ok`, `command`, `protocol_version`, `data`, `error`, `warnings`) |
| `status-snapshot.schema.json` | Shared part of `status --json` data, marked `snapshotVersion: 2`. Readers accept unknown keys. A new enumerated value or a changed meaning raises the version ([ADR-0021](adr/0021-versioned-status-format.md)) |
| `policy.schema.json` | Validation schema for effective merged policies (`policy/default.yaml`, global + repo overlays) |
| `policy-overlay.schema.json` | Validation schema for partial global and `.owlgate/policy.yaml` overlay files |
| `reviewer-conclusion.schema.json` | Structured Reviewer worker output (`verdict: PASS | BLOCK`, `summary`, `findings[]`, `repro`, `prior_id`) |
| `oracle-conclusion.schema.json` | Structured Oracle worker output for `plan` (`APPROVE | REVISE | NO_CHANGE` + non-empty `summary` and `revisit_when` | `ASK_OWNER`, with optional `same_plan` and `reopen_reason`), `decide` (`DECIDE` + non-empty `rollback_plan` | `ESCALATE_HUMAN`), owner-question fields (`ask_owner_reason`, `recommendation`, `owner_options[]`, `if_no_decision`, `ledger`), and `arbitrate` (`RULED` + per-finding `upheld | overruled`) |

### Global policy reads

`config show --scope global --json` returns the inspected file in `data.layer`. The command succeeds when the layer is readable, even if the host rejects the resulting policy. Invalid YAML still returns `POLICY_CONFIG_ERROR` (exit 2). With `status --include-policy`, read the same global fields under `data.globalPolicy`. The separate `data.policy` can include repository overrides.

Check `effective.ok` inside the global result before using its values. The host evaluates its built-in defaults and the global layer together. A success includes the policy, source, path, layers, field origins and hashes. A failure includes the error. The enclosing global object's `ok` and `error` also report failures for older paired readers. The raw file path and hash still identify the inspected layer.

The paired plugin marks a checked global summary with `validationSource: "host"`. For older CLIs that send only a raw layer, it validates against its own defaults and marks the result with `validationSource: "local"`. An invalid or unverifiable result has `source: "error"` and no rules.

### Policy promotion failures

`config promote` writes the global policy first. If a write or the following policy read fails, the command exits 2 with `ok: false` and keeps the original error code and cause. In `error.details`, `globalPath` and `repoPath` identify the targets. The hashes describe only the bytes this invocation wrote.

| `failedStage` | `written` | Hashes in `error.details` |
|---|---|---|
| `global_write` | `none` | None |
| `global_readback` or `repo_write` | `global` | `globalHash` |
| `repo_readback` | `both` | `globalHash`, `repoHash` |

When only the global file was written, other repositories may already inherit the new defaults. The original repository can still have its overrides. OwlGate does not undo the write or retry the promotion.

1. Fix the cause and run `owlgate config show --json` in the original repository. Confirm the paths in `data.layers`, values in `data.policy` and sources in `data.fieldSources`.
2. Run `owlgate config show --scope global --json` to inspect defaults hidden by overrides. Check `data.effective.ok`, `data.layer` and that `data.hash` matches the first read's `data.hashes.global`. Stop if either read fails, the hashes disagree or the settings differ from your intent.
3. If promotion is still needed, pass the fresh `data.hashes.global`, `data.hashes.repo` and `data.layers.repo` from the first read as `--expect-global-hash`, `--expect-repo-hash` and `--expect-repo-path`. Use `absent` for a confirmed missing global file. A stale hash still returns `POLICY_CONFLICT`.

### Manual delegation

Status format 2 reports the grant ID, repository scope, start and expiry. An earlier grant can carry `requiresRenewal: true` and does not authorize decisions. `remainingLeaseMs` reports time. The count fields and exhaustion reason are retired. The CLI envelope and the script's `resting` response are unchanged.

The paired panel checks format 1 replies against the shared fields and the original grant counters. It can display reviews, pending decisions and the End delegation action. Only a live format 2 reply allows the panel to request a new grant. When the owner selects a duration, the receipt must cover exactly that interval.

To grant, use `owlgate presence delegate` or the panel's `v2.delegation.grantLease` request. Older grant requests fail without changing the current authority. `presence online` and `presence revoke` retain their meanings. See [migration instructions](guide/overnight-autopilot.md#upgrading-from-a-version-with-a-decision-limit) and [ADR-0027](adr/0027-time-limited-delegation.md).

For an exact case ID with a recorded delegated choice, `owlgate why <case_id> --json` adds `data.delegationDecision`. Its `reviewStatus` is `pending`, `accepted` or `rolled_back`. The case's `status` and `action` stay `decided`. The other fields are `optionId`, `rationale`, `confidence` and `compensationSummary`. Missing details are null. Only the summary of structured compensation is included. Commit lookups and cases without a delegation record omit `delegationDecision`.

### Publishing a missing status

Check that `owlgate review --help` lists `--sync-only` before use. Older clients ignore unknown flags. The `pre-push` hook from `owlgate init` publishes the status by itself: when a push brings the checked-out commit and its reviewer PASS to a branch of `origin`, a background process waits up to 40 seconds for the remote branch to be at that commit, then does one `--sync-only`. It asks nothing, prints nothing and leaves the push alone. Lefthook, other remotes and a push URL of another repository are left out, because the target is then not certain. If the status is still missing, use `owlgate review --sync-only --json` with the same comparison base. Supply either `--base <ref>` or a numeric `--pr <n>` if needed. PR sync requires an open PR at HEAD with a verifiable target SHA available locally. A successful sync returns `alreadyPassed: true`, the original case and round, and `forgeStatus.written: true`. It does not start a worker or add a round. `--sync-only` refuses a PASS that was reached by Oracle arbitration or carried forward (`unverified_round`), or that was given under other rules or another OwlGate version (`policy_or_evidence_changed`). `next_command` is then `owlgate review`; run `owlgate review` without `--base` on the same commit instead. When the default base is the one that was reviewed, it publishes the PASS without starting a worker. Arbitration results carry `forgeStatus` too.

A missing or stale PASS, including a legacy round without a matching policy fingerprint, fails with `SYNC_UNAVAILABLE` (exit 2). Check `error.details.reason` and inspect the case. Human decisions still stop publication. A platform write failure returns `SYNC_PUBLISH_FAILED` (exit 10). Check platform access before retrying. A sync cannot force or skip a review.

### Review diagnostics

`why <case-id>` reports `reviewScope` for completed reviews that recorded the request. It identifies forced runs, the source of the base and an earlier matching PASS when available. It does not record command arguments. After three minutes without an update or a confirmed Orca worker check, `status` marks running cases with `unconfirmedSince` and `report` lists them in `unconfirmed`. This is a last-contact timestamp. The underlying verdict stays unchanged. Neither command repairs the ledger or changes badges. Run `owlgate badge status` to reconcile expired badges.

### Performance samples

`report --json` lists recorded owner approvals of unchanged plans in `data.planConfirmations`. Each entry identifies the approval (`caseId`, `round`), the pending round (`confirmedFrom`, for example `plan-12345678/r1`) and the time OwlGate recorded the approval (`startedAt`). The array length counts events in the selected project scope since the cutoff, including the cutoff itself. A later case update does not move the event. Pending requests and ordinary Oracle approvals add no entries.

Only the original Oracle dispatch counts toward model activity, performance and `--usage`, in the window when it started.

`report --json` groups `activity.performance` by agent/model, CLI version, task kind and reviewed file count (0–5, 6–20, 21+, unknown). Review timing uses completed PASS/BLOCK rounds. Oracle timing uses completed decisions. The median averages the middle pair and P90 uses nearest rank. Skips, carried results and recovered conclusions do not add timing samples. Recovery counts refer to the receiving case. Interruption counts refer to the original round. Repeated snapshots include intentional full reviews, so the count alone does not measure waste. Arbitration rulings describe the arbitrator's sample only.

### Doctor protection check

`doctor` and `init` return `data.scope`: `status` (`present`, `missing`, `invalid`, `unavailable`), and when known the default branch `sha`, the `path` that was read and the `reason`. `unavailable` without a `sha` means that the origin default branch is unknown; with a `sha` the file could not be read. The reason can quote repository text, so treat it as data. `doctor` warns about an invalid or unreadable scope, but not about a missing one or an unknown default branch. `init` warns about all of them. `doctor` writes nothing to the project, its hooks or the remote. `init` installs the reminder and creates no policy file: `policyPath` names the effective repository policy or where one would be, and `policyCreated` is always `false`.

`doctor` adds `data.checks.reviewProtection` with `context`, nullable `branch`, `state` (`required`, `not_required`, `unknown`, `unsupported`), `complete`, `source` (`pinned`, `any`, `unknown`) and `appIds`. A missing requirement is normal and produces no warning. Branch rules that cannot be fully read, or an unverified publisher restriction, sets `data.ok` to false through warnings. The command still exits 0 for a completed diagnostic. `forge.hasToken` reports credential availability only. See [branch diagnostics](guide/forges.md#verify-the-default-branch).

### Plan evidence

An approved `oracle plan` includes `data.commitTrailer`. Where no plan is required, `review` gives the reviewer the plan named by the newest commit that has not passed review yet. The line `OwlGate-Plan: <case_id>` counts there in any paragraph of the message. It gives none when that plan no longer holds (its commit left the history, it was given for another project, or its scope, its rules or a later version ended it), and the latest approved plan of the branch when no commit names one. For paths selected by the repository-only `oracle.require_plan_for`, a review records `plan_evidence` in its round result. `review` and `why` expose `planEvidence` with `caseId`, `planHash`, `planHead`, `policySha`, `baseSha` and `headSha`. Policy previews show configured patterns and whether the preview paths match. The committed default branch determines enforcement.

A plan approval, a rework round and a review PASS hold only under the Project Scope they were judged under, and a plan also only under the same `oracle` and `rubrics` rules. Those rules, including `oracle.plan_max_rounds`, come from the fetched default branch and the global policy; an edit in the working tree takes effect once it is on the default branch. After a change `oracle plan` starts a new first review, `review` runs a full review, `review --sync-only` returns `SYNC_UNAVAILABLE` with the reason `project_scope_changed`, and `check-push` reports `UNREVIEWED_HEAD`. If the scope or the plan rules change while a worker runs, `oracle plan` returns `PLAN_BASIS_CHANGED` and `review` returns `SCOPE_CHANGED` or `PLAN_EVIDENCE_CHANGED` (all exit 2); no verdict or success status is recorded, and the same command can run again. `oracle plan` returns the same code when the remote, the branch or the judged commit changed meanwhile, and when it would approve a plan file that was edited meanwhile: Oracle reads the stored copy of the submitted text, never the file itself. `UNCHANGED_PLAN` (exit 2) applies only while the scope and the plan rules are the same. An invalid or unreadable scope is named in `warnings`. See [ADR-0023](adr/0023-verdicts-hold-under-one-scope.md).

A missing plan, invalid base or unavailable evidence is a review precondition failure (exit 2). A scope or policy conflict requires owner handling (exit 3). Every repository with a trusted baseline locks its effective scope; a commit with `OwlGate-Scope-Approved: <owner's words>` that already had the scope now at head releases it. `owlgate init` reports `data.scope.status` (`present`, `missing`, `invalid`, `unavailable`). `check-push` never rejects a push for a review outcome: it exits 0 with `data.allowed: true` and lists each finding in `data.reminders` (`code`, `message`, `ref`, `headSha`, `nextCommand`; codes `UNREVIEWED_HEAD`, `PLAN_REVIEW_REQUIRED`, `SCOPE_OWNER_REQUIRED`, `POLICY_CONFIG_ERROR`). Automation that needs a verdict reads `data.reminders`. See [the implementation decision](adr/0017-plan-evidence.md).

### Stopped plans

A `REVISE` can carry `data.stillOpen`: earlier blockers (`id`, `section`, `claim`, `acceptanceCriteria`) that Oracle neither repeated nor resolved in this round. They keep the plan in rework, so address them too. A finding that only shares the ID of an open blocker is no answer and gets a fresh ID. An `APPROVE` that leaves one out is returned as such a `REVISE`; `data.rawResult` keeps Oracle's own verdict.

`oracle plan` returns `NO_CHANGE` (exit 1) for a plan that is in scope but not worth doing: no net benefit, an earlier stop whose condition has not changed, or a smaller complete approach. It carries `data.summary` with the reason and `data.revisitWhen` with the condition for looking again, and no `commitTrailer`. Do not implement or resubmit the plan. Read `data.result`: exit 1 alone does not mean "revise". The round limit, `oracle.confirm_plans` and advisory rubrics never change it.

The same file with the same text, commit, scope and plan rules returns the stored stop with `reused: true`. Any other input, `--note` or `--force` gets a new judgement. Up to three earlier stops of the same project go to Oracle as untrusted context. When a stop is linked (the same plan file, a cited case ID or a nearly identical text), the link holds for later versions of the file, and an approval needs a stored `reopen_reason`; without one the answer is `INVALID_ORACLE_CONCLUSION` (exit 3). A project is recognized by its remote without credentials, or by its shared Git directory when it has no remote.

`status --short` shows `no_change`, `why` adds `stopReason` and `revisitWhen`, and `report` items carry `result`, `summary` and `revisitWhen`. The case is stored as `decided`. A client that does not know the result finds no approval in it. See [ADR-0024](adr/0024-a-plan-can-be-stopped.md).

### Owner questions

`oracle plan` returns `ASK_OWNER` (exit 3) for an owner-level question; a decide `ESCALATE_HUMAN` may carry the same fields. Both expose `data.askOwner` with `reason`, `recommendation`, `confidence`, `options[]` (`id`, `label`, `tradeoffs`, `reversible`), `ifNoDecision` and `ledger`. While the question is open, `owlgate why <case>` repeats it as `data.question` and `data.askOwner`, and the waiting step in `owlgate status` carries `ownerQuestion` (`reason`, `recommendation`, `options[]`, `ifNoDecision`), which the panel shows. The panel copies an English answer template in either locale, preserving the original case, label and option ID. Copying records nothing. Only the owner's answer in the conversation can authorize a choice.

When `oracle.confirm_plans` is on and Oracle approves (or soft-lands at the round cap), `oracle plan` returns `CONFIRM` (exit 3) instead: `data.rawResult` is Oracle's verdict, and `data.recommendation`, `data.options[]` (`approve`, `revise`, `drop`) and `data.confirmLine` describe the owner's answer. The answer must be appended to the exact plan that is waiting, in the same project and with the judged commit still in the history; otherwise the plan is judged again. While the switch is on, only a confirmed approval counts: `review` returns `PLAN_REQUIRED` for a path that needs a plan, also after an earlier PASS, and attaches no unconfirmed plan. When an approved plan contains a `## Owner decision` section, `warnings` reminds the caller to confirm that the decision is still in force and covers the action; OwlGate checks only its text. `owlgate why` reports such a case with `status: "confirm"` and `oracleResult`. Plain-text results name the cause on the first line (`Oracle APPROVE`, `owner question`, or the blocker count per source, `core` or a rubric id), and each finding shows `(severity, source)`. An Orca worker message is not the result; only `owlgate` output is. See [ADR-0018](adr/0018-owner-questions.md).

## Unified CLI Exit Codes

| Exit Code | Meaning |
|---|---|
| `0` | Success (`PASS`, `APPROVE`, `DECIDE`, `skipped`, clean check) |
| `1` | `BLOCK`, `REVISE` or `NO_CHANGE`, or unknown top-level command (`UNKNOWN_COMMAND`) |
| `2` | Precondition, subcommand, or flag validation failure (`INVALID_ARGUMENT`, `INVALID_SUBCOMMAND`, `INVALID_PRESENCE`, `INVALID_TIMEOUT`, `NOT_A_GIT_REPO`, `NO_ORCA_TERMINAL`, dirty worktree, invalid policy, missing `--reason`, paused, `OWLGATE_ACTIVE=1`) |
| `3` | Human decision required (`L2` / `ask_human` / `ESCALATE_HUMAN` / `ASK_OWNER` / `CONFIRM` / `SCOPE_OWNER_REQUIRED`) |
| `4` | No available model matched candidate chain |
| `5` | Post-review worktree or `HEAD` tamper detected (round voided) |
| `10` | Internal / Orca dispatch failure |

stdout formatting rules:
- `--json` always emits a single-line JSON envelope conforming to `cli-output.schema.json`.
- `owlgate help` and `--help` / `-h` render grouped or per-command/subcommand text by default, and emit the JSON help envelope when `--json` is passed.
- Non-TTY invocations without `--json` preserve existing JSON envelopes for structured error responses so piped callers (`| jq`, `| cat`) stay compatible, while interactive TTY sessions render scannable `owlgate <command> [<CODE>]: ...` + `Next:` guidance.
- Interactive TTY `review` and `oracle` dispatches stream `[owlgate] ...` stage and 30 s heartbeat lines to `stderr` only (suppressed when `--json` or non-TTY).

## SQLite Store (`~/.local/state/owlgate/owlgate.v1.sqlite`)

Opened in WAL mode via Node's built-in `node:sqlite`.

Tables:
- **`cases`**: `(case_id PK, role, kind, repo, branch, worktree_path, status, round, base_sha, last_reviewed_sha, plan_path, plan_hash, created_at, updated_at)`
- **`rounds`**: `(case_id, round) PK`, head SHA, trigger, matched `rule_index`, `reason`, `agent/model/effort/family`, Orca IDs (`orca_run_id`, `orca_task_id`, `orca_dispatch_id`, `terminal_handle`, `session_id`), raw conclusion JSON, timestamps
- **`findings`**: `(case_id, finding_id) PK`, `first_round`, `last_round`, `severity`, `file`, `line`, `claim`, `status` (`open|resolved|overruled|upheld`), `dispute`, `ruling_reason`
- **`settings`**: `(key PK, value)` for `presence` and `paused`

Conversation transcripts and token counts are **not** stored in SQLite; the plugin panel reads `totalTokens` on demand from Orca's `agent.listSessions`.

## Plugin Panel RPCs (`src/apps/plugin/worker.ts`)

- `v1.snapshot`: returns `{ repoRoot, pipelines, policy, globalPolicy, worktreeDiff, refreshedAt, ... }`
- `v1.jump`: jumps to running terminal (`terminal.focus`), resumes ended session (`agent.resume({ workspaceId, agent, sessionId })` + `terminal.focus`), or opens worktree (`workspace.open({ workspaceId })` + notification `"Session no longer in Orca history" in the selected UI locale`)
- `v1.policyTest`: runs `decide()` against the active workspace diff
- Push event `v1.snapshot.updated`: emitted on `agent.status.changed` and `workspace.changed`

## Review timing and recovery

A competing review returns exit 2 with `REVIEW_IN_PROGRESS` or `REVIEW_CHANGED`
and the case to inspect. `REVIEW_CHANGED` also ends a review whose case was
skipped or replaced while its reviewer was running. Its result is neither
recorded nor published. After a successful recovery, `review` identifies the
source case in `data.recoveredFrom` for ordinary PASS and BLOCK responses.
See [interrupted rounds](adr/0013-orca-completion-and-interruption.md).

`report` adds `activity.recoveredReviews`, recorded extra attempts in
`activity.retries`, and `activity.timings` entries with `phase`, `samples`
and `totalMs`. Queue measures slot acquisition. Start includes dispatch setup.
Worker measures the wait for completion, including Orca overhead. Validation
includes response collection and retry preparation. Publish measures the final
status request separately from round duration. Samples include only recorded
phases. Missing phases and legacy rounds contribute no zero-duration samples.
A failed publication timing write preserves the verdict. These intervals omit other setup and cleanup. Revalidation adds no dispatch.
With `--usage`, `usage.matchedPercent` covers identified sessions, including
ambiguous sessions in the denominator. It is null without identified sessions.
