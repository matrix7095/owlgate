<!-- Find a useful change, compare it with doing nothing, get the plan and commit reviewed, and verify the outcome on the version in use. -->

# Improve a project

[简体中文](./improve-zh.md) · [Overview](./index.md)

Whether the owner asked for a feature or you found a better way, start with what the project is for. Find out whether the last change helped. If a previous decision still holds, leave it alone.

<a id="discover-opportunities-with-an-external-agent"></a>

## Find an opportunity

Start with [a task that already works](./index.md#explore). Follow someone through it. Where do they still have to wait, copy something or repeat a decision? Check which versions your users can actually run.

## Look beyond reported defects

Check recent releases of the packages and tools you use. An upstream API may now cover code you maintain yourself. Study how other open source projects solve similar problems, then check which approaches fit your users and environment.

The right change might be a new feature or a different implementation. Find out who uses the old path and which failures still need handling. Retire it only when you have checked that nobody still depends on it.

Consider leaving things alone. If evidence is missing, say what would settle the question. If the benefit does not justify the upkeep, record what would make it worth revisiting and stop.

Check earlier decisions and work in progress. Keep the homepage research task in the conversation. Posting requires separate authorization. Check for duplicates and make sure the evidence is safe to share.

<a id="compare-independent-findings"></a>

## Compare explanations

Try a working control and a counterexample that could change the decision. If independent research was authorized, compare the findings without author names. Resolve the disagreement that matters most. Only the designated writer may post.

## Take over in the project

1. Recheck the scope, current revision, pause state, permissions and previous results in the implementing worktree. A research note grants no authority.
2. Compare leaving things alone, reuse, simplification, removal and new work. Choose at most one useful outcome you can verify.
3. For a substantial change, get a [plan review](./plan.md) before coding. Implement, test and commit the approved change. Request [independent review](./review.md) and act on the result.
4. Check permissions and destination state before each external write. Stop at the reviewed pull request unless separately authorized to merge. Report blocked actions without claiming delivery.
5. In the original task, leave the evidence, cost, limits and next check. Later, use the version people actually run. A merge alone cannot prove the benefit.

## A round that an agent started

For example, an agent notices that maintainers search logs by hand after every failed build. It checks the continuous integration service and finds a link to the relevant step in the existing response. The report could use that link to take people straight to the failure.

Follow the project’s plan review process. The agent makes the authorized change and a different agent [reviews it](./review.md). Next time, check whether people still have to search the logs on the version they use. Taking responsibility for retries would be a separate decision for the owner.

<a id="a-promise-to-look-again"></a>

## Give the next round a starting point

If you want this to happen regularly, use the scheduler you already trust. Tell it the repository, goal, permissions, budget and where to find the previous work. OwlGate has no timer of its own.

```text
Use the owlgate skill. Read this project's scope and check what changed since the last review. Follow a real user task, even if it works. Look at recent upstream releases and how other projects solve the same problem. Choose a change only if you can show who benefits and what it will cost to maintain. Follow the project's plan and code review process. Stop at a reviewed pull request. If nothing is worth changing, tell me why and what would change your mind.
Check the current authorization, pause state and budget before acting. Check again before posting or pushing. Leave the evidence, cost and next check in this task. Do not merge, release or schedule more work.
```

[Full workflow](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#improve-a-project) · [Measure outcomes](./report.md)

## When the next round is different

<a id="when-a-responsibility-moves"></a>

[Check what happens to the previous implementation](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#when-a-responsibility-moves)

<a id="when-the-scope-changes"></a>

[Revisit responsibilities after a change of direction](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#when-the-scope-changes)

<a id="another-agent-machine-or-client"></a>

[Hand work to a different agent, machine or client](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#another-agent-machine-or-client)
