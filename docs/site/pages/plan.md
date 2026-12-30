<!-- Check an agent’s plan before coding. See when to revise it, ask the owner or stop with a reason and a condition to revisit. -->

# Is the change worth making?

[简体中文](./plan-zh.md) · [Overview](./index.md)

Will this solve the original problem, and is it worth maintaining? Oracle, OwlGate’s plan reviewer, checks both the [project’s purpose](./scope.md) and the existing implementation. It applies the same criteria to your requests and the agent’s proposals.

## What evidence would change the decision?

Show the steps users take today and which one would disappear. Check what you could reuse or retire. Include a working example and one case that might disprove the claim. If the change adds an ongoing responsibility, ask the owner to decide.

## Submit a real plan

Use [plan.md](../../../skills/owlgate/examples/plan.md) as a starting point. Adapt the example to your own task.

In the implementing worktree, replace the file path with your own. This command starts a plan review in Orca and records the result.

```sh
owlgate oracle plan <plan-file.md> --json
```

- `APPROVE` covers the plan. Keep `data.commitTrailer` with the relevant commits. [Review the code](./review.md) separately.
- `REVISE` means the goal is worth pursuing. Address the named blockers in the same file.
- `NO_CHANGE` ends this attempt. Report `data.summary` and `data.revisitWhen`. Only return when that condition holds and cite the case.
- `ASK_OWNER` or `CONFIRM` pauses the affected action. Check which answer is needed for this version. [Read the answer](./agents.md#read-the-answer).

## When to leave things alone

If a build report already links directly to the failed step’s log, another link to the same destination may offer no benefit. Record the reason to stop. Reconsider when a supported workflow can’t reach the relevant log.
