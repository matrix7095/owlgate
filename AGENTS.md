# Agent instructions

Read `CONTRIBUTING.md` for the engineering rules. This file adds the release workflow.

## Before merging a branch

1. Merge the latest `origin/main` into the branch.
2. `bin/owlgate.bundle.mjs` is generated. On a conflict, do not edit it by hand: run `npm run build` on the merged source and stage the result.
3. Run `npm run verify` and fix every failure before you open or update the pull request.

## After the pull request is merged

Stop and ask the owner whether to publish a release. Do not bump the version, push a tag or create a GitHub release without that confirmation.

When you ask, say what the release changes for users and why it matters. For example, remote hosts install the CLI from the release tag, so CLI features such as `owlgate serve` reach them only after a release.
