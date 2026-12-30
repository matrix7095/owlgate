<!-- Have another agent review the commit, show how to reproduce a defect and verify the fix on the right revision before pushing. -->

# Get an independent code review

[简体中文](./review-zh.md) · [Overview](./index.md)

Plan approval answers whether to try the change. A separate review checks the code that was actually committed.

## What should the reviewer check?

Give the reviewer the original request, the reasoning behind the plan and a way to reproduce the result. For a report that links to a failed step, check retries and steps with the same name. Does the link still open the correct log? Identify where any defect occurs, what happens and how to verify a fix.

## Check your own commit

Test and commit the change. Start with a clean worktree in Orca. Keep the files and `HEAD` unchanged during review.

```sh
owlgate review --json
```

On `BLOCK`, check the cited file, the defect and the verification criteria. Fix the issue, test, commit and request review again. On `PASS`, match `data.headSha` to the intended commit. A skipped review can also exit with zero. Distinguish a new review from a reused pass.

```sh
owlgate why HEAD
```

The local push hook only sends a reminder. After an authorized push, check the latest commit on the Git host. If your project requires `owlgate/review`, verify its status there. Passing review grants no permission to merge.

[Who reviewed it?](./models.md) · [How to read the result](./agents.md#read-the-answer)

<a id="try-a-project-specific-check"></a>

[Try a project-specific check](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#try-a-project-specific-check)

Download a sample review checklist for [API compatibility](../../../skills/owlgate/examples/rubrics/api-compatibility.md) or [saving an edit](../../../skills/owlgate/examples/rubrics/editor-save.md). Adapt the checks to the project before using them.
