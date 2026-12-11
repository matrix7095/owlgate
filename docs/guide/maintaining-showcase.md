# Maintaining Showcase Docs & Orca Plugin Assets

This playbook guides an agent (scheduled via Orca Automation or invoked manually) to keep `README.md`, `README.zh-CN.md`, `orca-plugin.json`, and `assets/cover.png` aligned with OwlGate's shipped capabilities.

## Cadence & Precheck

An Orca scheduled automation runs daily at `04:30` (`Asia/Shanghai`) with a zero-token `--precheck` command (`tools/showcase-sync.ts --precheck`):

- **`major` bump (`X.0.0`)**: triggers on the next daily run.
- **`minor` bump (`0.X.0`)**: triggers on Mondays (`--weekly-day 1`), or immediately on any day if the minor bump has waited 7+ days due to a missed run.
- **`patch` bump (`0.0.X`) or no change**: skips (`skipped_precheck`, zero agent tokens).
- **Open sync PR dedup**: skips if an open PR with head branch `chore/sync-showcase-*` already exists (or if `gh pr list` fails).

The watermark `<!-- owlgate:showcase-synced X.Y.Z -->` at the bottom of `README.md` records the version last synced. `npm run docs:check` checks that this watermark exists and is valid SemVer, and never requires it to equal `package.json` `version` so rolling `Version Packages` PRs stay green.

## Agent Sync Procedure

1. **Inspect capability delta**:
   ```bash
   node tools/showcase-sync.ts --brief --json
   ```
   Review `featCommits`, `cliChanged`, `panelChanged`, and `docsCheck.errors`.

2. **Sync `README.md`, `README.zh-CN.md`, and `orca-plugin.json`**:
   - Ensure every command in `src/apps/cli/dispatch.ts` (`CLI_COMMANDS`) is documented accurately in both `README.md` and `README.zh-CN.md`.
   - Keep `README.md` strictly English (only the top `> [中文文档](./README.zh-CN.md)` link may contain CJK characters).
   - Update the Orca Plugin Panel section and `orca-plugin.json` (`description`, `cover.alt`) if panel views, settings, or host capabilities changed.
   - Update the bottom watermark in `README.md` to match the current `package.json` `version`:
     ```markdown
     <!-- owlgate:showcase-synced X.Y.Z -->
     ```

3. **Refresh `assets/cover.png` only when user-visible UI or headline capabilities changed (`panelChanged` or `major` bump)**:
   - Keep `assets/cover.png` at exact **`1600x1000` PNG** and **`<= 1,048,576` bytes (1 MiB, Orca artifact limit)**, English copy, matching `assets/icon.svg` (`#12161E` charcoal + `#E8A33A` amber gold), and **never hardcode version numbers**.
   - **Desktop Orca available**: capture a sanitized real panel shot (`orca plugin shot` with scenario fixtures) and composite it into the right frame of the `1600x1000` cover.
   - **Headless / cloud host**: synthesize a clean conceptual `1600x1000` cover anchored to `assets/icon.png` without dense unreadable micro-text, and visually inspect the rendered PNG before committing.
   - If `orca-plugin.json` or `assets/cover.png` changed, add a `patch` changeset in `.changeset/`.

4. **Verify, review, and open PR**:
   - Run `npm run verify` (includes `npm run docs:check`) and `orca plugin validate .` if `orca` is available.
   - Run `owlgate review` and ensure `PASS`.
   - Push branch `chore/sync-showcase-<version>` and open a PR summarizing updated sections (attach before/after cover images whenever `assets/cover.png` changed).
