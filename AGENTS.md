# Agent instructions

Read `CONTRIBUTING.md` for the engineering rules. This file adds the review and release workflow.

## Before coding non-trivial changes

Before editing source code for any non-trivial change (new features, multi-file edits, cross-module refactors, `contracts/schemas/*`, SQLite table schemas, cross-repo protocols, or core review/policy workflows; skip for pure docs, test-only tweaks, typo fixes, or one-line changes):

1. Write a concise design plan outside the repo (or in an ignored path) covering problem, constraints, design, and verification.
2. Run `owlgate oracle plan <plan-file.md>` before implementing. Plan review is bounded assistive review (configurable via `oracle.plan_max_rounds`, default `2`): on `REVISE` (`exit 1`), address ONLY the listed blockers (optionally pass `--note "<rationale>"` for accepted trade-offs) and re-run. Once blockers clear or the round cap is reached, `owlgate oracle plan` returns `APPROVE` (`exit 0`, automatically soft-landing any unresolved items as advisory watchpoints forwarded to `owlgate review`).

## Before merging a branch

1. Merge the latest `origin/main` into the branch.
2. `bin/owlgate.bundle.mjs` is generated. On a conflict, do not edit it by hand: run `npm run build` on the merged source and stage the result.
3. Run `npm run verify` and fix every failure before you open or update the pull request.

## After a panel or UI change

Every panel view and component must follow `docs/design/panel-design-system.md`; check its acceptance list before you call the change done.

Look at the panel as Orca draws it before you call the change done:

1. Load the branch as a development plugin in a desktop Orca (`orca plugin dev load <dir>`). A headless `orca serve` cannot draw panels.
2. On Windows, run `tools/panel-shots.ps1` in the desktop session. It shoots each view in the dark and light themes at 360 and 480 px, with Orca's window minimized for the moment, then restores the window. Elsewhere, run `orca plugin shot <key> --panel owlgate --theme <t> --width <w>` with the window hidden.
3. Read every PNG, compare it with the shots from before the change, and show the user the before and after.

Check that each PNG shows the view its name says. On Orca 1.4.29x, `--act` often reports success but the capture still shows the panel's first view, so views behind a press (the Settings tabs, an open model picker) may need a unit test on the rendered tree instead. Say which views you could not capture.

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
2. `.github/workflows/release.yml` maintains a **single rolling `Version Packages` PR** (`changeset-release/main`) using `npm run version-packages:ci`, which runs `changeset version`, syncs `orca-plugin.json`, `CLI_VERSION`, `DEFAULT_RELEASE_TAG`, `package-lock.json`, and the golden test, rebuilds `bin/owlgate.bundle.mjs`, and runs `npm run verify`.
3. `.github/workflows/release-auto-merge.yml` checks every 10 minutes on `main`. After a quiet window (default 20 minutes via `RELEASE_QUIET_MINUTES`) with no new commits on `main`, the rolling PR up to date with `main`, no running `Release` workflow, and green CI checks, it automatically squash-merges the rolling PR (pinned to its verified head SHA). Full unattended PR CI and auto-merge require configuring `secrets.RELEASE_PAT` (GitHub intentionally blocks `GITHUB_TOKEN` from triggering downstream `pull_request` / `push` workflows); once merged, `tools/publish-github-release.ts` verifies the committed tag bundle, pushes `v<version>`, attaches `dist/owlgate-<version>.mjs` + `.sha256`, publishes the GitHub Release, and publishes to npm if `NPM_TOKEN` is set.
4. For an urgent release, merge the `Version Packages` PR manually on GitHub instead of waiting for the quiet window. If `ENABLE_RELEASE_PUBLISH` is disabled, run `npm run version-packages` on a release branch from `origin/main` as the manual fallback.
