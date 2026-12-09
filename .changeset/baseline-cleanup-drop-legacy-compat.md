---
"owlgate": major
---

Re-baseline OwlGate and drop deprecated legacy compatibility code:

- **Breaking**: Remove deprecated `review.reviewer_family` from `policy.schema.json` and `policy-overlay.schema.json`; use `cross_family.reviewer` instead.
- **Breaking**: Remove deprecated `--frame` CLI flag, removed v0 command hint table, and pre-1.11 remote CLI fallback layers in the Orca plugin (`legacyPipelines`, `toLegacyPolicyPatch`, unmarked pre-marker shim matching). Remote hosts on outdated CLIs now receive an explicit upgrade prompt.
- Remove dead internal helpers and unused snapshot fields (`prompts`, `latestCliVersion`, duplicate `reviewers`/`oracles` panel snapshot arrays) and simplify plugin/CLI/adapter internals with zero loss of active features.
