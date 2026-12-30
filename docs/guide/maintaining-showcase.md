# Maintaining Showcase Docs & Orca Plugin Assets

Keep both READMEs, the [documentation site](../site/README.md), the usage guide, the agent index, the Orca manifest and its listing artwork aligned with shipped capabilities.

Follow the [identity guide](../design/identity.md). Lead with why an owner can delegate improvements while keeping the project’s direction. Use an illustrative example and identify the agent, OwlGate and the owner. Keep the entries for [using OwlGate](../../skills/owlgate/SKILL.md) and [changing OwlGate](../../AGENTS.md) distinct.

## Cadence & Precheck

An Orca scheduled automation runs daily at `04:30` (`Asia/Shanghai`) with a zero-token `--precheck` command (`tools/showcase-sync.ts --precheck`):

- **`major` bump (`X.0.0`)**: triggers on the next daily run.
- **`minor` bump (`0.X.0`)**: triggers only on Mondays (`--weekly-day 1`), never on off-days (if a Monday run is missed, it waits for the next Monday).
- **`patch` bump (`0.0.X`) or no change**: skips (`skipped_precheck`, zero agent tokens).
- **Open sync PR dedup**: skips if an open PR with head branch `chore/sync-showcase-*` already exists (or if `gh pr list` fails).

The watermark `<!-- owlgate:showcase-synced X.Y.Z -->` at the bottom of `README.md` records the version last synced. `pnpm run docs:check` checks that this watermark exists and is valid SemVer, and never requires it to equal `package.json` `version` so rolling `Version Packages` PRs stay green.

Keep `orca plugin install matrix7095/owlgate` as the first installation option and `npm install -g owlgate` as the CLI-only option. The release script updates exactly one pinned GitHub tarball fallback per README from `package.json`. Keep each command on its own line. The showcase watermark records the last content review independently. Verify the GitHub tag and npm version separately in temporary prefixes. Allow time for npm indexing before testing the public install.

## Agent Sync Procedure

Run `pnpm run docs:build` to check [both editions](../site/README.md). Edit the Markdown pairs in `docs/site/pages/` and keep [the agent index](../../llms.txt) linked to the existing procedure. Recheck the navigation, language links and existing bookmarks when changing headings.

1. **Inspect capability delta**:
   ```bash
   node tools/showcase-sync.ts --brief --json
   ```
   Review `featCommits`, `cliChanged`, `panelChanged`, and `docsCheck.errors`.

2. **Sync both READMEs, the site, the usage guide and the Orca listing**
   - Match GitHub About, package and catalog descriptions to the lead and the same three tasks. The Skill description says when an agent should load it. Change repository settings only when authorized. Preserve the `orca-plugin` topic for [community catalog discovery](https://github.com/stablyai/orca-community-plugins).
   - Check the [agent workflow](agent-workflow.md) against the packaged inputs in `skills/owlgate/examples/`. Use illustrative examples on the public entry pages. Keep historical issues and pull requests off those pages and out of their screenshots and animations.
   - Check claims about available features against shipped behavior. Keep longer-term goals and illustrative data clearly identified.
   - Maintain `improve.gif` and `improve-zh.gif` in `tools/media/demos.mjs`. Keep the matching branch SVGs in `docs/media/`. Use Inter and Noto Sans SC for the illustrated frames. Run `pnpm run media:check` to inspect the render and only update reviewed assets. See [media checks](../../CONTRIBUTING.md#check-images-and-the-docs-site) and [panel shots](../../CONTRIBUTING.md#panel-shots). Stage new media before `pnpm run docs:check`. Verify each frame and its alt text in the intended language.
   - Keep the README a short landing page ([identity rules](../design/identity.md#visual-sources)); detail goes in the usage guide.
   - Ensure every command in `src/apps/cli/command-table.ts` is documented accurately in the README or its usage guide (the CLI reference lives in the guide).
   - Keep both READMEs and all site topics in English and Simplified Chinese. Match commands and prompts exactly. The usage and operator guides stay in English with links from their former Chinese paths.
   - Readers who only fetch `README.md` need a short Chinese introduction. Keep the linked paragraph above the watermark identical to the description in the first comment of `docs/site/pages/index-zh.md`.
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
