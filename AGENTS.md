# Agent instructions

Use this file when changing OwlGate itself. For an agent using OwlGate in another project, start with the [operator skill](skills/owlgate/SKILL.md). Read [CONTRIBUTING.md](CONTRIBUTING.md) for engineering rules.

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

Every panel view and component must follow `docs/design/panel-design-system.md`; check its acceptance list before you call the change done. Verify changes using the 3-tier UI pyramid so routine UI PRs stay fast while catching real pixel regressions:

1. **L1 — Local tree contracts & design-system fitness (< 3 s, mandatory on every PR)**: Run `pnpm run verify`. `tests/plugin/panel-layout-regression.test.ts` enforces Orca declarative layout (`R-21`), design-system fitness invariants (`R-22`: contrast pairings, status color semantics, English CJK purity, interpolation integrity, non-duplicate headers), deterministic structural tree snapshots, 40%-expansion pseudolocalization, and `fast-check` property invariants.
2. **L2 — Real Orca runtime check without screenshots (~20 s, mandatory on plugin PRs)**: Run `bash tools/win-panel-check.sh` (or `orca plugin validate . && orca plugin check . --json && orca plugin test`) to verify against desktop Orca without capturing PNGs.
3. **L3 — Desktop Orca pixel capture**:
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
2. `.github/workflows/release.yml` maintains a **single rolling `Version Packages` PR** (`changeset-release/main`) using `pnpm run version-packages:ci`, which runs `changeset version`, syncs `orca-plugin.json`, `CLI_VERSION`, `DEFAULT_RELEASE_TAG`, and the golden test, rebuilds `bin/owlgate.bundle.mjs`, and runs `pnpm run verify`.
3. `.github/workflows/release-auto-merge.yml` checks every 10 minutes on `main`. After a quiet window (default 20 minutes via `RELEASE_QUIET_MINUTES`) with no new commits on `main`, the rolling PR up to date with `main`, no running `Release` workflow, and green CI checks, it automatically squash-merges the rolling PR (pinned to its verified head SHA). Full unattended PR CI and auto-merge require configuring `secrets.RELEASE_PAT` (GitHub intentionally blocks `GITHUB_TOKEN` from triggering downstream `pull_request` / `push` workflows); once merged, `tools/publish-github-release.ts` verifies the committed tag bundle, pushes `v<version>`, attaches `dist/owlgate-<version>.mjs` + `.sha256`, publishes the GitHub Release, and publishes to npm if `NPM_TOKEN` is set.
4. For an urgent release, merge the `Version Packages` PR manually on GitHub instead of waiting for the quiet window. If `ENABLE_RELEASE_PUBLISH` is disabled, run `pnpm run version-packages` on a release branch from `origin/main` as the manual fallback.
