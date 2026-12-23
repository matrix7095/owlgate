# Maintaining Showcase Docs & Orca Plugin Assets

This playbook guides an agent (scheduled via Orca Automation or invoked manually) to keep `README.md`, `README.zh-CN.md`, the usage guides (`docs/guide/usage.md`, `usage.zh-CN.md`), `orca-plugin.json`, and `assets/cover.png` aligned with OwlGate's shipped capabilities.

Follow the [identity guide](../design/identity.md). Start the first screen with what goes wrong when agents work alone and what is different with OwlGate, then the plugin install command. Then tell one real improvement as a story, say who does what and point agents to their entry. Write for a person who has never heard of the project, as [How we talk](../design/identity.md#how-we-talk) describes. Plan review, code review and overnight delegation are the three tasks behind it. Keep the detailed CLI index and the quick-start commands in both languages. Preserve the distinction between [using OwlGate](../../skills/owlgate/SKILL.md) and [contributing to OwlGate](../../AGENTS.md).

## Cadence & Precheck

An Orca scheduled automation runs daily at `04:30` (`Asia/Shanghai`) with a zero-token `--precheck` command (`tools/showcase-sync.ts --precheck`):

- **`major` bump (`X.0.0`)**: triggers on the next daily run.
- **`minor` bump (`0.X.0`)**: triggers only on Mondays (`--weekly-day 1`), never on off-days (if a Monday run is missed, it waits for the next Monday).
- **`patch` bump (`0.0.X`) or no change**: skips (`skipped_precheck`, zero agent tokens).
- **Open sync PR dedup**: skips if an open PR with head branch `chore/sync-showcase-*` already exists (or if `gh pr list` fails).

The watermark `<!-- owlgate:showcase-synced X.Y.Z -->` at the bottom of `README.md` records the version last synced. `pnpm run docs:check` checks that this watermark exists and is valid SemVer, and never requires it to equal `package.json` `version` so rolling `Version Packages` PRs stay green.

Keep `orca plugin install matrix7095/owlgate` as the first installation option and `npm install -g owlgate` as the CLI-only option. The release script updates exactly one pinned GitHub tarball fallback per README from `package.json`. Keep each command on its own line. The showcase watermark records the last content review independently. Verify the GitHub tag and npm version separately in temporary prefixes. Allow time for npm indexing before testing the public install.

## Agent Sync Procedure

Run `pnpm run docs:build` to check both [site languages](../site/README.md). The Pages build reads the overview, the table of roles and the list of what is proven from the two READMEs, the two usage guides, both workflow guides, and the packaged Skill examples. It also writes `llms.txt` for agents, which points to the workflow guide and holds no procedure of its own. When renaming headings, update the builder in the same PR.

1. **Inspect capability delta**:
   ```bash
   node tools/showcase-sync.ts --brief --json
   ```
   Review `featCommits`, `cliChanged`, `panelChanged`, and `docsCheck.errors`.

2. **Sync `README.md`, `README.zh-CN.md`, and `orca-plugin.json`**:
   - Match GitHub About, package and catalog descriptions to the lead and the same three tasks. The Skill description says when an agent should load it. Change repository settings only when authorized. Preserve the `orca-plugin` topic for [community catalog discovery](https://github.com/stablyai/orca-community-plugins).
   - Check both [English](agent-workflow.md) and [Chinese](agent-workflow.zh-CN.md) workflows against the packaged inputs in `skills/owlgate/examples/`. Distinguish example configurations from real PR data. Link to a merged case and state which claims rely on local records.
   - Check the list of what is proven in both READMEs against public pull requests. Look for a newer round that shows more than PR #357, such as a scheduled one that ended at a reviewed pull request, or a later check that kept or withdrew a change.
   - Keep the English `improve.gif`, `review.gif`, `delegation.gif`, `host.png`, `model-routing.png`, `plan-results.png`, `review-scope.png` and `push-check.png` and their Chinese `-zh` counterparts in `docs/media/`. The scenes and the cover are drawn in code under `tools/media/` (one shared kit in `owl.mjs`, the three GIF walkthroughs in `demos.mjs`): edit the copy there, run `pnpm run media` to re-render them and `pnpm run media:check` to compare them with the committed images and screenshot the docs site (see [Check images and the docs site](../../CONTRIBUTING.md#check-images-and-the-docs-site)). The panel images (`host`, `attention`, `plan`, `fix`, `lease`, `policy`) are drawn from the real panel code by Orca's renderer: `pnpm run panel:update` redraws them with the baselines (see [Panel shots](../../CONTRIBUTING.md#panel-shots)); which scenario and press each one shows is in `tools/panel-render/views.mjs`. Use a standalone Markdown image with localized alt text and a relative `./docs/media/` path. Stage new media before `pnpm run docs:check`. Read each scene at README width and make the surrounding prose useful without motion.
   - Keep each README a short landing page ([identity rules](../design/identity.md#visual-sources)); detail goes in the usage guide of the same language.
   - Ensure every command in `src/apps/cli/dispatch.ts` (`CLI_COMMANDS`) is documented accurately in each README or its usage guide (the CLI reference lives in the guide).
   - Keep `README.md` strictly English (only the top `> [中文文档](./README.zh-CN.md)` link may contain CJK characters).
   - Update the Orca Plugin Panel section and `orca-plugin.json` (`description`, `cover.alt`) if panel views, settings, or host capabilities changed.
   - Update the bottom watermark in `README.md` to match the current `package.json` `version`:
     ```markdown
     <!-- owlgate:showcase-synced X.Y.Z -->
     ```

3. **Refresh `assets/cover.png` when user-visible UI or headline capabilities changed (`panelChanged` or `major` bump)**:
   - Keep `assets/cover.png` at exact **`1600x1000` PNG** and **`<= 1,048,576` bytes (1 MiB, Orca artifact limit)**, English copy, matching `assets/icon.svg` (`#12161E` charcoal + `#E8A33A` amber gold), and **never hardcode version numbers**.
   - **Generate and visually inspect before overwriting**:
     - **Desktop Orca available**: capture a sanitized real panel shot (`orca plugin shot` with scenario fixtures), composite the `1600x1000` PNG, and visually inspect it before replacing `assets/cover.png`.
     - **Headless / cloud host**: synthesize the `1600x1000` conceptual cover anchored to `assets/icon.png` (evolving the existing cover style), visually inspect for accurate English typography and clean framing, then write it directly to `assets/cover.png`.
   - Update `orca-plugin.json` `cover.alt` to match the refreshed cover and add a `patch` changeset in `.changeset/`.
   - `pnpm run media` also redraws the plugin page screenshots in `assets/screenshots/` from the panel images. Run it after `pnpm run panel:update` changes `fix.png`, `attention.png` or `lease.png`, and keep the `screenshots` alt text in `orca-plugin.json` true to the picture.

4. **Verify, review, open PR, and merge**:
   - Run `pnpm run verify` (includes `pnpm run docs:check`) and `orca plugin validate .` if `orca` is available.
   - Run `owlgate review` and ensure `PASS` (re-run after pushing if needed to sync the `owlgate/review` commit status).
   - Push branch `chore/sync-showcase-<version>`, open a PR summarizing updated sections (and refreshed cover changes when `assets/cover.png` changed), and merge into `main` once required checks pass.
   - After the rolling release publishes, compare the [catalog listing](https://api.onorca.dev/plugins/matrix7095/owlgate) with the released tag, description, cover and README commit. Record any indexing delay separately from the merge.
