# Agent instructions

Read `CONTRIBUTING.md` for the engineering rules. This file adds the release workflow.

## Before merging a branch

1. Merge the latest `origin/main` into the branch.
2. `bin/owlgate.bundle.mjs` is generated. On a conflict, do not edit it by hand: run `npm run build` on the merged source and stage the result.
3. Run `npm run verify` and fix every failure before you open or update the pull request.

## After the pull request is merged

Publish a release by default; the owner asked for this on 2026-12-07. Skip it only when the merge changes nothing users get (docs, tests or CI only) or the owner says not to.

1. Run `npx changeset version` on a branch from the latest `main`. It picks the version from the pending changesets.
2. Set the same version in `orca-plugin.json`, `CLI_VERSION` in `src/apps/cli/dispatch.ts`, `DEFAULT_RELEASE_TAG` in `src/apps/plugin/orca-env.ts`, the golden test and `package-lock.json`; add the date to the CHANGELOG heading; run `npm run build`.
3. Merge that release pull request with the normal checks, then tag the merge commit `v<version>` and create the GitHub release from its CHANGELOG section.
4. Remote hosts install the CLI from the release tag, so check that the tag's `bin/owlgate.bundle.mjs` reports the new version.

Tell the owner what the release changes for users once it is out.
