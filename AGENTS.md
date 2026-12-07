# Agent instructions

Read `CONTRIBUTING.md` for the engineering rules. This file adds the release workflow.

## Before merging a branch

1. Merge the latest `origin/main` into the branch.
2. `bin/owlgate.bundle.mjs` is generated. On a conflict, do not edit it by hand: run `npm run build` on the merged source and stage the result.
3. Run `npm run verify` and fix every failure before you open or update the pull request.

## After a panel or UI change

Look at the panel as Orca draws it before you call the change done:

1. Load the branch as a development plugin in a desktop Orca (`orca plugin dev load <dir>`). A headless `orca serve` cannot draw panels.
2. On Windows, run `tools/panel-shots.ps1` in the desktop session. It shoots each view in the dark and light themes at 360 and 480 px, with Orca's window minimized for the moment, then restores the window. Elsewhere, run `orca plugin shot <key> --panel owlgate --theme <t> --width <w>` with the window hidden.
3. Read every PNG, compare it with the shots from before the change, and show the user the before and after.

Check that each PNG shows the view its name says. On Orca 1.4.29x, `--act` often reports success but the capture still shows the panel's first view, so views behind a press (the Settings tabs, an open model picker) may need a unit test on the rendered tree instead. Say which views you could not capture.

## After the pull request is merged

Publish a release by default; the owner asked for this on 2026-12-07. Skip it only when the merge changes nothing users get (docs, tests or CI only) or the owner says not to.

1. Run `npx changeset version` on a branch from the latest `main`. It picks the version from the pending changesets.
2. Set the same version in `orca-plugin.json`, `CLI_VERSION` in `src/apps/cli/dispatch.ts`, `DEFAULT_RELEASE_TAG` in `src/apps/plugin/orca-env.ts`, the golden test and `package-lock.json`; add the date to the CHANGELOG heading; run `npm run build`.
3. Merge that release pull request with the normal checks, then tag the merge commit `v<version>` and create the GitHub release from its CHANGELOG section.
4. Remote hosts install the CLI from the release tag, so check that the tag's `bin/owlgate.bundle.mjs` reports the new version.

Tell the owner what the release changes for users once it is out.
