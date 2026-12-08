---
"owlgate": minor
---

Make `owlgate oracle plan` a configurable, bounded, zero-human assistive review:

- Add optional `oracle.plan_max_rounds` policy setting (default `2`, configurable `>= 1` across global/repo policy layers and `owlgate config set|unset|promote`; `1` enables single-pass advisory mode). Note: `oracle` is omitted from `policy/default.yaml` for mixed-version safety; setting `oracle.plan_max_rounds` in a shared `.owlgate/policy.yaml` requires teammates/CI on this CLI version or newer (keep it in `~/.config/owlgate/policy.yaml` for personal overrides).
- Add optional structured `findings` (`blocker` / `major` / `minor`, `section`, `acceptance_criteria`, `prior_id`) and `resolved_prior_ids` to `oracle-conclusion.schema.json`, calibrate `prompts/oracle-plan.md` with a 3-question Blocker Admission Gate and Non-Blocker Blacklist, and enforce verdict/criteria consistency in the kernel.
- Reuse active `revise` plan cases across rounds with per-round snapshots, pure Markdown section diffs, `--note` author rationale support, unchanged-plan guards, and deterministic Round 2+ convergence freeze (`enforcePlanConvergenceFreeze`).
- Automatically soft-land unresolved blockers at `plan_max_rounds` as `APPROVE` (`exit 0`, zero human wait), expose `softLanded`/`round`/`planMaxRounds`/`advisoryWatchpointIds` in CLI JSON and `owlgate report`, and forward unresolved items as non-binding advisory watchpoints to `owlgate review`.
