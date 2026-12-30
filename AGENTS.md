# Agent instructions

Use this file when changing OwlGate itself. For an agent using OwlGate in another project, start with the [operator skill](skills/owlgate/SKILL.md). Read [CONTRIBUTING.md](CONTRIBUTING.md) for engineering rules.

## Project Scope

OwlGate lets coding agents keep improving a project on their own while the owner keeps its direction. It lets routine work proceed, sends flawed work back with evidence, and brings only owner-level decisions to the owner. Its purpose is to reduce routine human handoffs while protecting delivery quality and keeping changes within each project's scope. Today it runs through Orca and provides a CLI and a sidebar plugin.

### Responsibilities

- Check plans against the original request and project boundaries. Identify unnecessary work and smaller complete alternatives.
- Independently review commits, verify fixes and arbitrate disputes using concrete evidence. Use different model families when configured and available.
- Compare reversible engineering choices within authorized delegation. Record decisions, evidence, review outcomes and rollback instructions where applicable.
- Leave product direction, new responsibilities, permanent scope changes and reserved decisions to the owner. Respect safety and permission limits. A one-time exception sets no precedent.

### Boundaries

OwlGate guides agents through reminders, evidence, review findings and recommendations. It relies on agents to follow the agreed workflow. OwlGate does not impose hard enforcement through Git hooks, tool interception, required CI checks or branch protection. Existing safety, permission and owner-approval boundaries remain authoritative.

Orca runs sessions. External agents research, schedule and implement changes. Existing tools own long-term memory, team and project management, Git hosting, CI, merging and release execution.

### How to improve OwlGate

Apply these same rules to OwlGate. Prefer reuse, simplification, removal or no change when benefits do not justify ongoing maintenance. Keep adoption incremental and preserve multilingual use. Compare real defects caught, false alarms, owner interruptions, total task time, token use and maintenance cost. Never reduce checks just to improve a metric.

## Start here

1. Check the branch and local edits with `git status -sb`. Read the [code map](ARCHITECTURE.md) for the part you intend to change. Use Node.js 24+ and the pnpm version in `package.json`. Install with `pnpm install --frozen-lockfile`.
2. Identify the caller, the decision it needs, the action it may take and the evidence that proves success. State the smallest relevant check before editing. Follow the plan gate below.
3. For CLI changes start at `src/apps/cli/command-spec.ts` and the [JSON protocol](docs/protocol.md). For plugin changes read the [panel system](docs/design/panel-design-system.md). For public copy and assets follow [identity](docs/design/identity.md) and the [showcase playbook](docs/guide/maintaining-showcase.md).
4. Preserve the owner's model, effort and delegation settings. An active OwlGate worker (`OWLGATE_ACTIVE=1`) follows its assigned read-only task and must never recursively start a review or Oracle session.
5. Improvement work, asked for by the owner or found by an agent, follows [Improve a project](docs/guide/agent-workflow.md#improve-a-project).
6. For agent-facing changes, show which human handoff the feature removes and where the owner must still decide. Keep the [workflow examples](docs/guide/agent-workflow.md) executable and label previews, sample data and measured results separately.

## Before coding non-trivial changes

Before editing source code for any non-trivial change (new features, multi-file edits, cross-module refactors, `contracts/schemas/*`, SQLite table schemas, cross-repo protocols, or core review/policy workflows; skip for pure docs, test-only tweaks, typo fixes, or one-line changes that move no responsibility):

1. Write a concise design plan outside the repo (or in an ignored path) covering problem, constraints, design, and verification.
2. Run `owlgate oracle plan <plan-file.md>` before implementing. Plan review is bounded assistive review (configurable via `oracle.plan_max_rounds`, default `2`): on `REVISE` (`exit 1`), address ONLY the listed blockers (optionally pass `--note "<rationale>"` for accepted trade-offs) and re-run. On `NO_CHANGE` (`exit 1`), stop: report `data.summary` and `data.revisitWhen`, and do not implement or reword the plan. `APPROVE` is `exit 0`. At the round cap, only a blocker that Oracle itself raised in that many rounds becomes an advisory watchpoint for `owlgate review`; a new blocker still returns `REVISE`.

## Before merging a branch

1. Start new branches from the latest `origin/main`. Before merging, check for conflicts and changes to shared interfaces or dependencies. If main advances independently, keep the branch and its valid test results. Update it and retest affected paths when integration requires it or branch rules demand it. Use GitHub Merge Queue when enabled.
2. Feature PRs do **not** commit `bin/owlgate.bundle.mjs` or `bin/owlgate-worker.bundle.mjs`: `pnpm run build` writes gitignored `dist/owlgate.mjs` and `dist/owlgate-worker.mjs`, while `pnpm run build:shipped` updates committed `bin/*.bundle.mjs` on the rolling `Version Packages` PR. For local `orca plugin dev load <dir>` or L3 live shots, run `pnpm run build:shipped` without committing `bin/*.bundle.mjs`.
3. Before each commit, run the [focused local checks](CONTRIBUTING.md#local-checks-and-pr-ci) and fix failures. PR CI runs the full `pnpm run verify` suite.
   Commit the scoped changes. In a clean Orca worktree run `owlgate review` before pushing or opening a PR. On `BLOCK`, fix the blockers, verify, commit and repeat. On a human escalation, stop the affected action. An override requires explicit user authorization. Before merging, confirm the PR is mergeable and both `owlgate/review` and required CI checks passed for the current PR head.
4. When developing across parallel worktrees, prefer adding a dedicated `tests/unit/<feature>.test.ts` file rather than appending to monolithic suites (`tests/unit/reviewer-flow.test.ts`, `tests/plugin/v1-panel.test.ts`). Once the checks above pass, non-blocking review notes need no further approval.

## Hand off the result

Report the commit, relevant checks, unverified behavior, review outcome and PR state. Distinguish a preview, a skipped review, a reused pass and a new review. For a pending decision include the case ID and the next safe action. Never report a merge from a local verdict alone.

## Panel changes, changesets and releases

Follow the [maintainer workflow](docs/guide/maintainer-workflow.md) when one of these applies:

- You changed the panel or any UI: run the [panel checks](docs/guide/maintainer-workflow.md#after-a-panel-or-ui-change). A PR that changes what the panel draws needs new, reviewed baselines.
- The change is visible to users: add a changeset with the [smallest honest bump](docs/guide/maintainer-workflow.md#changeset-version-sizing). Use `patch` by default.
- Your PR has merged: do **not** cut a release branch. The [rolling release PR](docs/guide/maintainer-workflow.md#after-the-pull-request-is-merged) publishes it.
