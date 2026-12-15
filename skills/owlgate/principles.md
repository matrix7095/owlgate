# OwlGate operating principles

1. **Orca owns execution**: Never bypass Orca or launch ad-hoc headless agent CLIs. `owlgate review` and `owlgate oracle` dispatch workers inside the current Orca worktree using the user's normal agent configuration.
2. **Post-hoc tamper verification**: Never modify files or change `HEAD` while a Reviewer round is running; doing so voids the round with exit code `5`.
3. **Deterministic L2 boundaries**: Changes matching `policy/l2-rules.yaml` or relaxing `.owlgate/policy.yaml` always escalate to a human (`action: human`, exit code `3`).
4. **Recover within policy.** Fix blockers, inspect `owlgate why HEAD` or diagnose an unavailable reviewer with `owlgate doctor`. Only an explicit user authorization permits a manual skip. Report it as a skip.
5. **No recursion**: Never invoke `owlgate review`, `owlgate review --skip`, or `owlgate oracle` from inside an active OwlGate worker (`OWLGATE_ACTIVE=1`).
6. **Forge owns merge**: OwlGate writes the `owlgate/review` commit status; merges happen through GitHub/GitLab/Gitea PR workflows.
