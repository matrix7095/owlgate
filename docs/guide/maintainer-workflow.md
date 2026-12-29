# Maintainer workflow

Read this when a change touches the panel, needs a changeset or has just merged. [AGENTS.md](../../AGENTS.md) covers everything before that.

## After a panel or UI change

Check localized controls in both locales. For the same input, copied agent replies and probe code must remain in English and retain the original identifiers and option text.

For desktop validation, pass `--host user@desktop`, set `OWLGATE_WIN_HOST` or store the target once with `git config --local owlgate.winHost user@desktop`. The script checks those sources in that order. Keep host addresses and credentials out of tracked files.

Every panel view and component must follow `docs/design/panel-design-system.md`; check its acceptance list before you call the change done. Verify changes using the 3-tier UI pyramid so routine UI PRs stay fast while catching real pixel regressions:

1. **L1 — Local tree contracts & design-system fitness (< 3 s, mandatory on every PR)**: Run `pnpm exec vitest run tests/plugin/panel-layout-regression.test.ts` locally. The same test runs in the full PR suite. It enforces Orca declarative layout (`R-21`), design-system fitness invariants (`R-22`: contrast pairings, status color semantics, English CJK purity, interpolation integrity, non-duplicate headers), deterministic structural tree snapshots, 40%-expansion pseudolocalization, and `fast-check` property invariants.
2. **Panel shots — like unit tests (mandatory on every PR that changes what the panel draws)**: `pnpm run panel:check` draws every `panel.check.ts` scenario with Orca's own renderer (pinned in `tools/panel-render/orca.json`) in dark and light, and compares each PNG with the baseline in `tests/visual/panel/`. CI runs it as **Panel shots (Orca renderer)** and uploads the `panel-shots` report (committed, this change, difference). When the change is intended, run `pnpm run panel:update` (first time: `pnpm run panel:install`) and commit the new baselines and README panel images in the same PR, just as you update unit tests with the code. Without a local browser, copy the report's `actual/` images over the committed ones. Reviewers open the report and check every changed image; a PR that changes the panel without changed baselines, or with baselines nobody looked at, is not done. Add a scenario to `panel.check.ts` for a new view so it gets a baseline.
3. **L2 — Real Orca runtime check without screenshots (~20 s, mandatory on plugin PRs)**: Run `bash tools/win-panel-check.sh` (or `orca plugin validate . && orca plugin check . --json && orca plugin test`) to verify against desktop Orca without capturing PNGs.
4. **L3 — Desktop Orca pixel capture** (host upgrades and pre-release; routine views are covered by the panel shots):
   - **Routine UI PRs**: Run `bash tools/win-panel-check.sh --shots --changed` for dark and light shots at 360 and 480 px. Check `flake_rate` in `run.log`. The selector in `tools/resolve-changed-panel-views.mjs` skips documentation-only changes. Countdown formatting changes select `delegation_active` and `delegation_active_en` by default. Changes to step and rubric renderers include their expanded states.
     For shared panel changes, `fullRebuild` adds a representative set of desktop views to the targeted scenarios. Git discovery failures fall back to the same set. The separate **Panel shots (Orca renderer)** CI job checks every registered scenario.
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
3. `.github/workflows/release-auto-merge.yml` reacts to release CI and checks every 15 minutes as a fallback. The default quiet window is 20 minutes. The release head must be current and checks must pass, [Windows and macOS](#windows-and-macos-checks) included. The workflow pins the merge to its verified SHA. Keep `ENABLE_RELEASE_PUBLISH` and token settings under maintainer control.
4. After merge, `tools/publish-github-release.ts` verifies the committed bundle, pushes the version tag and attaches the CLI and checksum to the GitHub release. npm publication requires separate configuration. If automated publishing is disabled, maintainers can prepare the rolling PR with `pnpm run version-packages`. After merging, an authorized maintainer must publish from the verified release commit and confirm the tag before announcing the install URL.

## Windows and macOS checks

Pull requests wait only for Linux. Windows and macOS run on the rolling release pull request, so a bug that shows on only one of them is found before the release and not before the merge.

- **Windows** must pass before a release goes out.
- **macOS** holds a release only when its tests fail. GitHub often has no macOS machine free and cancels the job after about 15 minutes. The release then goes ahead, and the next release tries again.
- **After a macOS failure**, the release waits until macOS passes, also when a newer release head gets no machine. The workflow then asks for a machine up to five times. After that, re-run the failed job by hand.

A macOS job without a machine still turns the CI run on the release pull request red.
