# Prepare a plan for Oracle

Copy the [sample plan](../examples/plan.md) outside the worktree. Replace the examples with the actual constraints, files, commands and verification steps.

1. Keep the shareable original request (mark redactions) or reproducible observation in the plan, along with its source, scope baseline SHA, success criteria and non-goals. Branch edits cannot authorize themselves.
2. Drop unsolicited extras without creating follow-up work. If an explicit request conflicts with scope, pause that part. Explain the new responsibility, offer an in-scope alternative and ask whether to retain scope, grant a bounded exception, revise it permanently or drop the request. Preserve explicit constraints and all safety checks.
3. For external research, test one hypothesis against the same baseline inputs. Prefer simplification, reuse or no change when gains do not cover maintenance. Scheduling, budgets and research stay with the external agent. A one-line change that moves a responsibility still needs `owlgate oracle plan`.
4. Verify local choices directly. For [delegated decisions](delegation.md), follow the separate authorization and evidence requirements.
5. Before committing, compare actual changes with the request. Remove unrelated work of your own. For necessary new callers document the failure path and repeat applicable authorization and plan checks. Verify the scope even on a reused pass. Report results, added maintenance, reversions and any remaining owner decision.

For repositories with `oracle.require_plan_for`, fetch the default branch and inspect the applicable paths before editing. Obtain approval in the implementing worktree. Append the exact `data.commitTrailer` from `oracle plan` to every covered commit after a blank line. Use one approved plan per delivery. A new worktree needs its own approval. Missing or stale evidence requires a correctly attributed delivery. Do not auto-rewrite published history, narrow the base or use a skip in place of evidence. Stop on a scope or policy conflict.

```bash
owlgate oracle plan <plan-file.md> [--note "<trade-off rationale>"]
```

Check `data.result` in JSON output. On `NO_CHANGE`, report `data.summary` and `data.revisitWhen`. Do not reword or resubmit. For `ASK_OWNER` or `CONFIRM` follow [owner decisions](owner.md). An approval covers only the plan.

- On `REVISE`: address ONLY the listed `blocker` items (do not expand the plan for `major`/`minor` notes) and re-run the same file. While the scope and the goal stay the same, OwlGate continues the plan case and checks the open blockers. A changed goal, long-term duty or Project Scope starts a full first review. Pass `--note` if explaining an accepted trade-off.
- At `plan_max_rounds`, a technical blocker that Oracle raised before and that is still open soft-lands as `APPROVE` (`0`, no human wait) and becomes a non-binding watchpoint in later `owlgate review` specs. A new blocker keeps `REVISE`.
- Note: setting `oracle.plan_max_rounds` in a shared `.owlgate/policy.yaml` requires teammates/CI to run a CLI version that supports the optional `oracle` policy key (or keep it in your global `~/.config/owlgate/policy.yaml`).
