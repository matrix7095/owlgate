# Contributing to OwlGate

Start with [AGENTS.md](AGENTS.md) for the plan, review and release workflow. The [architecture map](ARCHITECTURE.md) identifies which layer owns a change.

## Design for the calling agent

Describe the task in terms of the input, the decision, the authorized next action and the point where work must stop. For example, after a review, an agent needs the reviewed commit, any blockers and whether the platform received the result.

| When changing | Preserve | Focused check |
| --- | --- | --- |
| CLI or shared results | Structured output, exit codes, help examples and a recovery action where available. Never require a caller to parse localized prose. | `pnpm run test:contract` and the affected command tests |
| A policy or decision | Keep model judgment inside deterministic policy limits. Cover both an eligible choice and a refusal. | `pnpm run test:policy` and the relevant invariant |
| Plugin behavior | Show the same outcome as the CLI. Make state changes explicit. Keep both locales aligned. | `pnpm run test:plugin` and the desktop checks in AGENTS.md |
| Public examples or assets | Match the [identity guide](docs/design/identity.md) and the shipped behavior. Update both READMEs and the operator skill where applicable. | Stage referenced media and run `pnpm run docs:check` |

Keep settings, databases and Git fixtures isolated in tests. Include evidence for the success path and the most consequential failure in the PR. Use the existing suites and run full verification before publishing.

## What belongs in Git

- Commit source, the lockfile, reviewed documentation and media, shared review rubrics, and test data used by an active test. Use fictional accounts, projects and host names. Include a reference to the consuming test when adding a fixture.
- Keep personal policy, SSH targets, credentials, databases, package tarballs, raw captures and investigation notes outside the repository. See [the ignore rules](.gitignore). For the Windows test host, use the [local settings in the maintainer workflow](docs/guide/maintainer-workflow.md#after-a-panel-or-ui-change).
- Regenerate contracts and translations from their sources. The release PR owns both shipped bundles. These files allow the CLI and plugin to start from a release tag.
- Retire completed implementation plans once the maintained guides cover the behavior. Preserve decision records, marking superseded decisions and linking to the replacement. Link historical source files at an immutable commit.

## Local checks and PR CI

Use Node.js 24 or later and the pnpm version pinned in `package.json`. If pnpm is missing, run `npm install --global "$(node -p 'require("./package.json").packageManager')"`.

Install dependencies with `pnpm install --frozen-lockfile`. For the first push and each PR update, run the affected tests and static checks from the table above. Include the [L1 panel check](docs/guide/maintainer-workflow.md#after-a-panel-or-ui-change) on every PR. Follow the remaining panel checks for UI and plugin changes.

The required Ubuntu Node 24 PR job runs `pnpm run verify`. Run it locally to reproduce failures or when CI cannot cover the full suite. Local results cannot replace a required CI check. Keep full verification before publishing a release.

On Linux with `flock`, full verification runs in worktrees of the same clone queue automatically. A waiting run starts when the previous one exits. Other platforms and source archives use per-run limits only. Individual Vitest runs can start while a full run is active.

Verification and Vitest default to half the CPUs available to the process, rounded down with a minimum of one. Windows uses at most two workers by default. When the one-minute load average reaches the number of available CPUs, the default drops to one. To limit just the tests, use `VITEST_MAX_WORKERS=1 pnpm run verify` or `pnpm exec vitest run --maxWorkers=1 <test-file>`.

Pull requests are tested on Linux. Windows and macOS run [before a release](docs/guide/maintainer-workflow.md#windows-and-macos-checks). If your change depends on one of them, start the **CI** workflow on your branch from the Actions tab.

Commit dependency updates with `pnpm-lock.yaml`. Only esbuild can run its build script during installation.

## Compare a rewrite with the release

`tests/parity/` plays the same stories on two builds and lists each difference in exit codes, JSON, text, ledger rows, files, commit statuses, Orca calls and the panel. Use it when code moves or is rewritten and nobody should notice. Orca, GitHub and the paired hosts are fakes, so no account is used.

```sh
pnpm run build && pnpm run parity     # the newest release against dist/
pnpm run parity --self-check          # plants one mistake of each past kind and requires that it is seen
pnpm run parity --new "v$(node -p "require('./package.json').version")" review   # the release against itself, only the scenarios with "review" in the name
```

The HTTPS status channel (`src/apps/cli/status-forward.ts`) and Windows are not covered. Their own tests are.

A full run takes several minutes and uses most cores, so it is not part of `pnpm run verify`. It fails when a command or a plugin request has no scenario. Add the scenario to `tests/parity/scenarios.ts`. When you add a guard, plant its mistake in `tests/parity/defects.ts`.

A difference that you intended is not hidden in the judge. Ship that change on its own first. The next comparison follows the new release by itself. `--self-check` stays on `DEFECT_BASE`, because the texts in `defects.ts` belong to that release.

## Check images and the docs site

The README and guide images (the three GIF walkthroughs, `plan-results`, `review-scope`, `push-check` and `model-routing`) and the catalog cover are drawn in code under `tools/media/`. Edit the copy or layout there, never the image. The panel images come from [panel shots](#panel-shots).

```sh
pnpm run media:check --install   # once per machine: fetches @resvg/resvg-js, gifenc, playwright-core and Chromium into node_modules/.cache
pnpm run media                   # re-render the images in place (README images at 2x, cover at exactly 1600 x 1000)
pnpm run media:check             # render into .media-check/, compare with the committed images and screenshot the docs site
```

Open `.media-check/index.html`. Each image and site page shows before, after and a difference view where black means unchanged. Site screenshots are taken headless at 2x in light and dark themes from a local build, with the live Pages site as the baseline (`--site-baseline <url>` to change it, `--no-site` to skip). Chinese text needs a CJK font with a bold face. The script uses the first one it finds of Noto Sans SC, PingFang SC, Microsoft YaHei, Noto Sans CJK SC and Source Han Sans SC, and stops when there is none. Add font folders with `OWLGATE_FONT_DIRS`.

## Panel shots

Panel changes are checked with pictures, the way logic is checked with unit tests. Every scenario in `src/apps/plugin/panel.check.ts` is drawn from the real panel code by Orca's own renderer and compared with a baseline PNG in `tests/visual/panel/` (dark and light).

```sh
pnpm run panel:install   # once per machine, and after tools/panel-render/orca.json changes
pnpm run panel:check     # draw and compare; writes .panel-check/index.html when something differs
pnpm run panel:update    # accept the new pictures: rewrites the baselines and the README panel images
```

When you change what the panel draws, update the baselines in the same pull request and look at every changed image before you push. CI runs the same check (**Panel shots (Orca renderer)**) and uploads the `panel-shots` report with the committed image, the new one and the difference; reviewers check it like a test diff. Without a local browser, take the report's `actual/` images and copy them over the committed files. Baselines are made on Linux, the CI runner. Fonts and the browser build are pinned, but macOS and Windows can still draw edges slightly differently; when only that differs, trust the CI result. A new view needs a new scenario in `panel.check.ts`.

How it works: Node runs `panel.check.ts` with Orca's test runtime (`orca/testing`) as `orca plugin check` does, esbuild and Tailwind build Orca's declarative view and stylesheet from the release pinned in `tools/panel-render/orca.json` (Orca is MIT licensed; its source is fetched into `node_modules/.cache`, not committed), and headless Chromium takes each shot with a fixed clock. To follow a new Orca release, change the tag and commit there, run `pnpm run panel:install` and `pnpm run panel:update`, and review the differences.

## Key Contributor Rules

1. **Contracts**: Edit `contracts/schemas/*.schema.json` and run `pnpm run contracts:generate`. Never hand-edit `src/contracts/`. Breaking schema changes require a `major` changeset and an ADR.
2. **Kernel Purity & Layering**: Never import `node:*`, external packages, or adapters inside `src/kernel/`. Inject side effects via `src/ports/`. A function has at most 25 branches, a file at most 400 lines at a width of 100, and imports form no cycle ([ADR-0025](docs/adr/0025-layers-hosts-and-state-owners.md)).
3. **Invariants**: `docs/invariants.md` and `tests/invariants/INV-xx.test.ts` must stay in exact 1:1 correspondence. Changing any invariant requires an ADR and 2 maintainer approvals.
4. **Fix Hierarchy (P13/P14)**: Fix recurring bugs at the highest feasible layer (Architecture -> Types -> Lint/CI -> Tests -> Docs), register the enforcer in `docs/rules.md`, and add a failing negative sample in `tests/meta/` or `tests/policy/l2/`.
5. **Inline Exceptions**: Use `// owlgate-allow(<rule-id>): <reason>; expires=YYYY-MM-DD; approved-by=<github-id>`. Expired or unapproved exceptions fail CI.
6. **Conventional Commits & Changesets**: Use Conventional Commits and run `pnpm run changeset` for user-visible changes. Keep PRs under 600 non-generated lines when possible.

## Release installation checks

Run `pnpm run check:install` on a clean commit after installing build dependencies. The check installs a Git archive of HEAD and the npm tarball into separate temporary prefixes. It verifies the bundled CLI, help output, plugin import graph and Skill examples without installing globally. The release PR checks generated bundle freshness separately.

### Unattended public releases

The rolling release PR coordinates both distribution channels. A change with a changeset enters that PR. After CI and the quiet window, the merge triggers `release.yml` on `main`. GitHub publishes the tagged bundle first. The same workflow publishes the matching npm version with provenance.

The maintained setup uses [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for the `owlgate` package, repository `matrix7095/owlgate`, workflow `release.yml`, with direct publish allowed. Use a supported GitHub-hosted runner, npm CLI 11.5.1 or newer, `id-token: write`, `ENABLE_RELEASE_PUBLISH=true` and `OWLGATE_NPM_TRUSTED=true`. Keep `NPM_TOKEN` unset for this route. The GitHub release automation uses `RELEASE_PAT` to trigger downstream workflows. Before removing that secret, separately authorize the fallback publisher `release-auto-merge.yml` or restore the normal trigger first. A publisher is tied to a specific workflow filename.

Check `npm view owlgate version` after the registry processes the upload. If a publish failed, inspect the release job and check the tag and registry before retrying. With the release commit still at the tip of main, rerun the Release workflow. It verifies the remote tag and skips existing versions. Stop if the tag points elsewhere. Do not republish an existing version or run an unattended release from a contributor branch.
