# Agent instructions

Use this file when changing OwlGate itself. For an agent using OwlGate in another project, start with the [operator skill](skills/owlgate/SKILL.md). Read [CONTRIBUTING.md](CONTRIBUTING.md) for engineering rules.

## Project Scope

OwlGate is the decision gate between AI coding agents and the project owner. It lets routine work proceed, sends flawed work back with evidence, and brings only owner-level decisions to the owner. Its purpose is to reduce routine human handoffs while protecting delivery quality and keeping changes within each project's scope. Today it runs through Orca and provides a CLI and a sidebar plugin.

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
5. For agent-facing changes, show which human handoff the feature removes and where the owner must still decide. Keep the [workflow examples](docs/guide/agent-workflow.md) executable and label previews, sample data and measured results separately.

## Before coding non-trivial changes

Before editing source code for any non-trivial change (new features, multi-file edits, cross-module refactors, `contracts/schemas/*`, SQLite table schemas, cross-repo protocols, or core review/policy workflows; skip for pure docs, test-only tweaks, typo fixes, or one-line changes):

1. Write a concise design plan outside the repo (or in an ignored path) covering problem, constraints, design, and verification.
2. Run `owlgate oracle plan <plan-file.md>` before implementing. Plan review is bounded assistive review (configurable via `oracle.plan_max_rounds`, default `2`): on `REVISE` (`exit 1`), address ONLY the listed blockers (optionally pass `--note "<rationale>"` for accepted trade-offs) and re-run. Once blockers clear or the round cap is reached, `owlgate oracle plan` returns `APPROVE` (`exit 0`, automatically soft-landing any unresolved items as advisory watchpoints forwarded to `owlgate review`).

## Before merging a branch

1. Merge the latest `origin/main` into the branch (or enqueue the PR once GitHub Merge Queue is enabled).
2. Feature PRs do **not** commit `bin/owlgate.bundle.mjs` or `bin/owlgate-worker.bundle.mjs`: `pnpm run build` writes gitignored `dist/owlgate.mjs` and `dist/owlgate-worker.mjs`, while `pnpm run build:shipped` updates committed `bin/*.bundle.mjs` on the rolling `Version Packages` PR. For local `orca plugin dev load <dir>` or L3 live shots, run `pnpm run build:shipped` without committing `bin/*.bundle.mjs`.
3. Run `pnpm run verify` and fix every failure before you open or update the pull request.
   Commit the scoped changes. In a clean Orca worktree run `owlgate review` before pushing or opening a PR. On `BLOCK`, fix the blockers, verify, commit and repeat. On a human escalation, stop the affected action. An override requires explicit user authorization. Confirm `owlgate/review` on the pushed SHA and check CI before merging.
4. When developing across parallel worktrees, prefer adding a dedicated `tests/unit/<feature>.test.ts` file rather than appending to monolithic suites (`tests/unit/reviewer-flow.test.ts`, `tests/plugin/v1-panel.test.ts`), and merge directly when `owlgate review` returns `PASS` with only non-blocking notes.

## Hand off the result

Report the commit, relevant checks, unverified behavior, review outcome and PR state. Distinguish a preview, a skipped review, a reused pass and a new review. For a pending decision include the case ID and the next safe action. Never report a merge from a local verdict alone.

## After a panel or UI change

For desktop validation, pass `--host user@desktop`, set `OWLGATE_WIN_HOST` or store the target once with `git config --local owlgate.winHost user@desktop`. The script checks those sources in that order. Keep host addresses and credentials out of tracked files.

Every panel view and component must follow `docs/design/panel-design-system.md`; check its acceptance list before you call the change done. Verify changes using the 3-tier UI pyramid so routine UI PRs stay fast while catching real pixel regressions:

1. **L1 — Local tree contracts & design-system fitness (< 3 s, mandatory on every PR)**: Run `pnpm run verify`. `tests/plugin/panel-layout-regression.test.ts` enforces Orca declarative layout (`R-21`), design-system fitness invariants (`R-22`: contrast pairings, status color semantics, English CJK purity, interpolation integrity, non-duplicate headers), deterministic structural tree snapshots, 40%-expansion pseudolocalization, and `fast-check` property invariants.
2. **Panel shots — like unit tests (mandatory on every PR that changes what the panel draws)**: `pnpm run panel:check` draws every `panel.check.ts` scenario with Orca's own renderer (pinned in `tools/panel-render/orca.json`) in dark and light, and compares each PNG with the baseline in `tests/visual/panel/`. CI runs it as **Panel shots (Orca renderer)** and uploads the `panel-shots` report (committed, this change, difference). When the change is intended, run `pnpm run panel:update` (first time: `pnpm run panel:install`) and commit the new baselines and README panel images in the same PR, just as you update unit tests with the code. Without a local browser, copy the report's `actual/` images over the committed ones. Reviewers open the report and check every changed image; a PR that changes the panel without changed baselines, or with baselines nobody looked at, is not done. Add a scenario to `panel.check.ts` for a new view so it gets a baseline.
3. **L2 — Real Orca runtime check without screenshots (~20 s, mandatory on plugin PRs)**: Run `bash tools/win-panel-check.sh` (or `orca plugin validate . && orca plugin check . --json && orca plugin test`) to verify against desktop Orca without capturing PNGs.
4. **L3 — Desktop Orca pixel capture** (host upgrades and pre-release; routine views are covered by the panel shots):
   - **Routine UI PRs**: Run `bash tools/win-panel-check.sh --shots --changed` (uses `tools/resolve-changed-panel-views.mjs` to shoot only impacted scenarios in dark and light themes at 360 and 480 px, and logs `flake_rate` in `run.log`).
   - **Pre-release or Orca host upgrades**: Run full bilingual capture (`--shots --locale zh-CN` and `--shots --locale en`, 48 PNGs) plus a live-mode shot (`orca plugin dev load <dir>` + `tools/panel-shots.ps1 -Mode live`) to confirm live `<BrandIcon>` asset rendering and host theme token stability.
   - Read every captured PNG, compare before/after when modifying existing views, and report any view that could not be captured (on Orca 1.4.29x+, `--act` views behind a press may require rendered-tree unit tests instead).

## Changeset version sizing

Pick the smallest semver bump that honestly describes the user-visible change:

- **No changeset**: docs, tests, CI, or internal tooling only.
- **`patch`** (`0.x.Y`, default): bug fixes, UI/UX polish, reliability or performance improvements, and small incremental tweaks.
- **`minor`** (`0.X.0`): meaningful new user-facing capabilities, new CLI commands, or substantial new plugin workflows.
- **`major`** (`X.0.0`): breaking CLI, contract, or schema changes (requires an ADR).

Do not bump `minor` for routine fixes or small adjustments.

## After the pull request is merged

Do **not** cut a separate manual release branch after every merged feature PR; parallel PRs collide when each branch tries to release on its own.

1. Feature PRs only merge code and their `.changeset/*.md` entry into `main`.
2. `.github/workflows/release.yml` maintains a **single rolling `Version Packages` PR** (`changeset-release/main`). `pnpm run version-packages:ci` applies changesets, synchronizes both README install examples, the plugin manifest, CLI version, release tag and golden test, then rebuilds both shipped bundles and runs `pnpm run verify`.
3. `.github/workflows/release-auto-merge.yml` reacts to release CI and checks every 15 minutes as a fallback. The default quiet window is 20 minutes. The release head must be current and checks must pass. The workflow pins the merge to its verified SHA. Keep `ENABLE_RELEASE_PUBLISH` and token settings under maintainer control.
4. After merge, `tools/publish-github-release.ts` verifies the committed bundle, pushes the version tag and attaches the CLI and checksum to the GitHub release. npm publication requires separate configuration. If automated publishing is disabled, maintainers can prepare the rolling PR with `pnpm run version-packages`. After merging, an authorized maintainer must publish from the verified release commit and confirm the tag before announcing the install URL.
