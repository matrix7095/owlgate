# ADR-0003: Oracle + Reviewer Policy Layer Refactor (owlgate v1.0.0)

- **Status**: Accepted
- **Date**: 2026-12-07
- **Author**: matrix7095
- **Source**: [Original implementation proposal, preserved in Git history](https://github.com/matrix7095/owlgate/blob/c68e8b58228b21631130b2750f81ecb43fe259b4/docs/design/v1-oracle-reviewer.md)

## Context

`owlgate` v0.x implemented its own process launcher (`src/adapters/agent-cli/`), isolated worker `HOME` and environment allowlists, `WorktreePool` checkouts, RFC 8785 / HMAC-SHA256 annotated Git tag attestations (`refs/tags/owlgate/attest/<sha>`), three-tier server defense probing (`server`/`receive`/`detect`), event-sourced SQLite ledger (`ledger.v1.sqlite`), and PR merge takeover.

In practice, Orca (`>= 1.4.292`) already provides worker dispatch (`orca orchestration worker-start` / `worker-read`), inter-agent messaging (`send` / `ask` / `inbox` / `reply`), terminal lifecycle, worktrees, agent/model catalogs, and searchable session history with token accounting (`agent.listSessions`, `agent.resume`, `terminal.focus`). Maintaining a parallel execution, isolation, and signing stack inside `owlgate` duplicated Orca capabilities, prevented reviewers from seeing user-level engineering rules, and added high operational complexity without eliminating same-host key exposure.

## Decision

Refactor `owlgate` to `1.0.0` (breaking major release) as a thin **Orca plugin + policy layer** that decides only three things: **when to review, which role to dispatch, and which agent/model to use**, while writing `owlgate/review` commit statuses so the Git forge enforces merge gating.

### 1. Positioning and Explicit Non-Goals

- **Delegate execution to Orca**: Worker dispatch, messaging, session reuse, session history, token accounting, worktrees, and model discovery all go through Orca via a single `OrcaPort` interface (`src/ports/orca.ts`).
- **Delegate merge blocking to the forge**: `owlgate` writes commit status `owlgate/review` (`pending` / `success` / `failure`) via GitHub/GitLab/Gitea commit status APIs (not GitHub Check Runs, which require a GitHub App) and configures it as a required status check on the default branch. Pure `generic-git` remotes remain soft-gated via `pre-push`, reported explicitly by `owlgate doctor`.
- **Post-hoc verification instead of pre-hoc isolation**: Reviewers run inside the author's current worktree with the user's normal agent configuration (no isolated `HOME`, no environment allowlist, no `WorktreePool`). Before and after each review round, `owlgate` checks `HEAD === head_sha` and `git status --porcelain === ""`; any mismatch voids the round (`tampered`, exit code 5).
- **Auxiliary, never deadlocking**: Every non-zero `owlgate review` exit prints an actionable escape hatch (`owlgate review --skip --reason "<reason>"`), and `enforce: false` in `.owlgate/policy.yaml` downgrades hooks and `check-push` to warn-only.
- **Security trade-off accepted**: Forge commit statuses can be written by any token with repository write permission, which is weaker in theory than an out-of-band server secret. However, in v0 the HMAC signing key lived on the same developer host, so the practical trust boundary difference is limited. Transparency is preserved by marking `same-family` fallback and `user skip` explicitly in `why`, commit status descriptions, the plugin panel, and `owlgate report`.
- **Non-goals**: No worker sandboxing or HOME/env isolation; no HMAC signing, attestation tags, or three-tier defense probing; no merge execution; no conversation log storage or rendering; no automated model ranking.

### 2. Two Roles: Oracle and Reviewer

The legacy `arbitrator` role is merged into **Oracle**.

| Dimension | Oracle | Reviewer |
|---|---|---|
| Responsibility | Pre-coding plan review (`plan`), L1 proxy decisions while resting (`decide`), dispute/deadlock arbitration (`arbitrate`) | Inspect commit diffs (`base..head`) for blocking defects |
| Trigger | Pre-coding plan review; L1 forks while resting; repeated Reviewer `BLOCK` (`arbitrate_after`) or author dispute | Push, PR creation, PR merge, manual `owlgate review` |
| Model preference | Strongest available from `roles.oracle` (default effort `xhigh`); no family exclusion | Strictest available from `roles.reviewer`; family governed by `review.reviewer_family` (`prefer_cross` default / `require_cross` / `any`) |
| Output | `APPROVE` / `REVISE` / `DECIDE <option_id>` (non-empty `rollback_plan`) / `ESCALATE_HUMAN` / per-finding `upheld` or `overruled` | `PASS` / `BLOCK` (must include >= 1 `blocker` finding when `BLOCK`) |
| Session model | One session per question/case | One session per branch, reused via `--terminal` until `rotate_after_rounds` or `rotate_after_tokens` |
| Enforcement | Soft (recorded in decision store; approved plan passed to Reviewer; all-`overruled` arbitration sets `owlgate/review = success`) | Hard by default (`owlgate/review` required commit status + `agent.tool.before` + `pre-push`); bypassable via `--skip --reason` or `enforce: false` |

Changes matching deterministic L2 rules (`policy/l2-rules.yaml` or gate relaxation) are never auto-decided by either role and escalate directly to the human (`action: human`).

### 3. Clean Layering & Ports

Introduce a dedicated `src/ports/` layer containing pure TypeScript interfaces (`orca.ts`, `forge.ts`, `store.ts`):

- `contracts`: `{contracts}` (zero external imports)
- `ports`: `{contracts, ports}` (zero external or `node:*` imports)
- `kernel`: `{contracts, ports, kernel}` (pure functions only; zero `adapters`, `apps`, `node:*`, external packages, wall clock, randomness, or `process.env`)
- `adapters`: `{contracts, ports, kernel, adapters}`
- `apps`: all layers

`tools/arch-check.ts` and `tests/arch/layering.test.ts` enforce these boundaries mechanically.

### 4. Decision Store & CLI Surface

- Store state in `~/.local/state/owlgate/owlgate.v1.sqlite` (SQLite WAL via `node:sqlite`) with four tables: `cases`, `rounds`, `findings`, `settings`. Legacy `ledger.v1.sqlite` is neither read nor migrated (`owlgate doctor` informs users they may delete it).
- Replace v0 commands with the v1 surface (`init`, `doctor`, `review [--skip]`, `oracle plan|decide|arbitrate`, `dispute`, `policy test`, `why`, `status`, `report`, `presence`, `pause`, `resume`, `check-push`, `config`, `version`). Removed commands exit with an unknown-command error naming their v1 replacement.

## Disposition of the invariants in `docs/invariants.md`

To keep `npm run check:invariants` passing through stages 1–6, the migration scheduled edits and deletions in `docs/invariants.md` and `tests/invariants/` with legacy module removal in stage 7. This table records the original v1 decision for each invariant.

| ID | Stage 7 decision | Rationale |
|---|---|---|
| `INV-01` | **Retired in v1** | Platform `owlgate/review` commit status replaces HMAC attestations and `owlgate/attest` tags. (§4, §10.3) |
| `INV-02` | **Retained** | `kernel/risk.ts` deterministically rates matches in `policy/l2-rules.yaml` as L2. Policy returns `action: human` and never decides automatically. (§2, §7.1) |
| `INV-03` | **Retained** | Models cannot lower the deterministic L2 rating from `kernel/risk.ts`. |
| `INV-04` | **Retired in v1** | Oracle rules `upheld` or `overruled` on each item. This replaces `WAIVE_AND_MERGE` and the separate `arbitrator` role. (§9.3) |
| `INV-05` | **Retired in v1** | Post-run checks require `HEAD === head_sha` and empty `git status --porcelain` output. They replace four-tuple settlement. (§8.1 step 7) |
| `INV-06` | **Retired in v1** | The retry UUID (`sha256(case_id + round)`) and `rounds` primary key prevent duplicate dispatch after removal of lease settlement in `settle.ts`. |
| `INV-07` | **Retained with two recursion guards** | `OWLGATE_ACTIVE=1` and a time-limited check of `rounds.terminal_handle` prevent an assigned Reviewer or Oracle terminal from starting `review` or `oracle` or writing configuration with `config set\|unset\|promote`. |
| `INV-08` | **Retired in v1** | OwlGate creates `owlgate.v1.sqlite` without reading or migrating `ledger.v1.sqlite`. (§13) |
| `INV-09` | **Retired in v1** | OwlGate no longer issues attestation tags or checks the HMAC-SHA256 `mac`. (§4) |
| `INV-10` | **Retired in v1** | OwlGate persists `cases`, `rounds`, `findings` and `settings` directly and retires the event-sourced `events` and `runs` tables. (§13) |
| `INV-11` | **Retired in v1** | OwlGate removes three-level `server`, `receive` and `detect` probing. (§4) |
| `INV-12` | **Retired in v1** | The code host owns PR merges. OwlGate drops the `strict-guard` preset. (§4) |
| `INV-13` | **Retired in v1** | A required platform `owlgate/review` status check replaces the server-side `pre-receive` attestation hook. (§4, §10.3) |
| `INV-14` | **Retired in v1** | OwlGate issues no attestations. With `reviewer_family: prefer_cross` it identifies a same-family fallback when no other family is available. Orca still dispatches the Reviewer independently. (§7.2) |
| `INV-15` | **Retired in v1** | The Reviewer runs `repro` in its own session after removal of `preflight.ts` and dual-copy reproduction in `WorktreePool`. (§14) |
| `INV-16` | **Retired in v1** | There is no attestation reuse based on `patch-id --stable`. (§4) |
| `INV-17` | **Retired in v1** | The code host performs merges. (§4) |
| `INV-18` | **Retained and adapted** | `kernel/risk.ts` classifies policy changes that weaken the gate as L2, including edits to `.owlgate/policy.yaml` and `policy/l2-rules.yaml`. They never qualify for automatic decisions. |
| `INV-19` | **Retired in v1** | OwlGate removes worker `HOME` isolation and the environment allowlist. There is no local signing key. (§3, §4) |
| `INV-20` | **Adjusted or retired** | Manual attestations are retired. `owlgate review --skip --reason <text>` retains the audit requirement with a mandatory reason. (§8.1 step 0) |
| `INV-21` | **Retired in v1** | OwlGate removes `receive` and `detect` defenses and mainline attestation recognition. (§4) |
| `INV-22` | **Retired in v1** | The kernel stops materializing `repro.files` in the worktree. Post-run checks catch tampering (exit 5). (§8.1 step 7) |

## Stage 0 verification

The first headless run used Orca 1.4.292 on 2026-12-07. These design findings omit machine paths, session identifiers and raw receipts.

| Scenario | Observed behavior |
| --- | --- |
| S1, S2, S4 | Dispatch, result collection and continuation in the same terminal worked. Completion remained readable after the terminal closed. |
| S3 | Dispatch failed without caller identity. Support for Orca chat sessions came later. |
| S5, S6 | Terminal and session identifiers serve different purposes. The headless run could not verify desktop resume or focus. |
| S7 | Questions reached the coordinator, which could reply and wake the waiting task. |

### Original implementation constraints from stage 0

1. **Reviewer lifetime.** By default `worker-start` released the terminal about two minutes after `worker_done`. Stage 3 required `owlgate review` to start with `--keep-open`, retain the terminal on `BLOCK` for reuse via `--terminal`, and run `orca terminal close --terminal <handle> --tab` on `PASS`. Reuse omitted `--model`, `--effort` and `--worktree`.
2. **Model selection.** Omitting `--agent <id>` from `orca agent models` returned `invalid_argument: Missing required --agent`.
3. **S7 question routing.** When polling `worker-read` or `worker-show`, look for `"input"` in `attention`. Read `orca orchestration inbox --terminal run:<runId> --full --json` for `type:"question"`. After automatic or human handling, send `orca orchestration reply --id <msgId> --body <answer> --run <runId> --from <callerHandle>`.

## Consequences

- Ship `owlgate` 1.0.0 as a breaking release with one `major` changeset, delivering stages 1–7 sequentially on `feat/v1-oracle-reviewer`.
- Use `src/ports/` as the sole kernel-to-adapter boundary. Route all `orca` CLI calls through `src/adapters/orca-cli/`.
- Complete S5/S6 acceptance for desktop Orca `PluginService` interactions (`agent.resume`, `terminal.focus` and panel screenshots) on desktop Orca in stage 6.

### Amendment — reviewer terminal lifetime

This supersedes the unconditional reviewer retention in follow-up item 1. A coordinator can exit while the reviewer continues. New reviewer dispatches omit `--keep-open`, so Orca runtimes with `orchestration.worker-auto-release.v1` release the tab about two minutes after accepting `worker_done`, even if the CLI exits. A normal PASS still requests immediate release, including the original dispatch on a reused terminal. Oracle behavior is unchanged.

For a non-closing decision, including BLOCK before arbitration or a reviewer question, the CLI requests `worker-keep-open` on the active dispatch. Unsupported or late retention can lose tab reuse on older hosts. Interactive review reports the failure and the next review can start a fresh session. Orca preserves earlier retention on reused tabs, so an interruption on an already retained terminal can still require explicit release. Automatic release neither records a verdict nor recovers an interrupted coordinator.

Opening a live terminal is independent of resuming a transcript. If the handle is stale, an open-only request looks for an exact session and falls back to the workspace when the terminal cannot be identified.

### Amendment — release on every settled round (2026-12-13)

This supersedes the BLOCK retention above. Retained BLOCK tabs stayed open for 14 minutes to 6.6 hours while authors fixed findings, and later rounds leaked the earlier dispatches. A settled round, `PASS` or `BLOCK` (including arbitration), now releases every dispatch of the case through `worker-release`, which archives the transcript and closes the tab. The next round starts a fresh reviewer with the prior blockers and the incremental diff (`re_review`); measured rounds took 41–82 s either way. Only a reviewer question keeps its tab, because the answer goes to the live worker. Session reuse via `--terminal`, `rotate_after_rounds`, and `rotate_after_tokens` therefore apply only to a question-retained reviewer; the keys stay valid for compatibility. `--skip`, policy skip/human, and arbitration also release all earlier rounds of the case; an unsettled question round is stopped first. An interrupted coordinator stops and then releases its active dispatch.

## Follow-up: read-only protection diagnostics

The optional ForgePort inspection method lets doctor report actual GitHub requirements without invoking the mutating setup method. Other adapters keep their existing behavior. This is a configuration check only. A token, an installed local hook and a remote requirement are independent facts. A configured requirement alone does not verify the publisher or exclude bypass actors.
