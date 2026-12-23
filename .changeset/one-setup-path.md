---
"owlgate": patch
---

`owlgate doctor --json` now reports the Project Scope of the default branch in `data.scope`, with the commit, path and reason, and writes nothing to the project. `owlgate init` no longer creates a `.owlgate/policy.yaml` that changes no setting, so the first `owlgate review` is not stopped by an uncommitted file. `policyCreated` stays in the output and is always `false`. Sessions in a project without a scope no longer ask the owner to write one. An invalid scope is still named, without quoting text from the repository. The setup steps now live in one place, the agent workflow guide, and work without the skill.
