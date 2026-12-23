# ADR-0023: A verdict holds only under the scope and plan it judged

- **Date**: 2026-12-22

## Context

An approval was reused while the plan file kept its hash, even after the owner narrowed the Project Scope. In a second round the convergence freeze lowered new blockers in unchanged sections, and the round limit turned every remaining blocker into an approval. A different goal under the same heading therefore inherited the round count of the old one. A plan confirmation ignored the whole `## Owner decision` section, so an edited deadline still counted as confirmed. Local reviews, clean-sync carries, `--sync-only` and arbitration did not look at the scope at all.

## Decision

- A round stores the scope it was judged under (`project_scope`: status, path, commit and a digest of the text) and, for a plan, a digest of the plan rules (`plan_rules`): the round limit, the rubric settings and the repository rubrics of the default branch, and the owner's own plan rubrics when there are any. Without such rubrics the digest stays as it was, so stored approvals keep matching. The same rules judge the plan, so a branch cannot relax them for itself. Every reuse compares them with the current ones: an approved plan, a pending confirmation, a rework, `UNCHANGED_PLAN`, a PASS, an increment, a clean-sync carry, `--sync-only`, plan evidence and arbitration. An unrelated commit on the default branch changes neither digest. Existing checks of ancestry, branch, worktree, snapshot and policy stay in force.
- An older round is compared through the scope in its stored prompt and through its stored round limit. Without that proof the work is judged again. The current text never proves what an old round saw.
- The scope and the plan rules are read again after the worker answers. If they changed, the verdict is not recorded and no status is published.
- An approved plan ends when a later version of the same file gets a verdict in the same worktree, on any branch, also while that version runs again. One check decides whether a stored plan answer can be used again: for an approval, a waiting confirmation, the plan evidence and the plan that a review gets as context. It also needs the judged commit to be the head or an ancestor of it, so an amended or rebased commit needs a new approval, and the round must have recorded this project as its own. A remote on another host is another project, and a round that recorded none proves nothing. A plan that does not hold is not replaced by another one. An interrupted plan round resumes only under the same scope and rules.
- A finding that was overruled under another scope may be raised again.
- A rework keeps its case only if the earlier snapshot is intact, at least half of the words in the edited sections remain, earlier owner decisions are unchanged, line by line with their subheadings, and Oracle answers `same_plan: true`. Otherwise a new case starts with a full first review, and up to three open blockers go along as untrusted context.
- A new blocker stays a blocker in any section. The round limit applies only to a blocker that Oracle itself repeated in that many rounds, linked by `prior_id`; a round that left it out does not count, and one earlier blocker supports one finding, first of all the one that kept its ID, also when that one was lowered. A blocker that continues an open one takes its ID. An open blocker that the last answer neither repeats nor resolves must have reached the limit too. `data.stillOpen` names it while the plan stays in rework, and once the limit applies it is one of the watchpoints. This holds for an `APPROVE` too: Oracle is asked once to answer every open blocker, and an approval that still leaves one out counts as `REVISE`. Only an answer of Oracle resolves a blocker. A link to anything but one blocker that was still open is removed before the round is stored. `oracle.plan_max_rounds: 1` keeps its single-pass meaning. An advisory rubric alone cannot block a plan: Oracle must correct such an answer.
- A confirmation needs the exact pending snapshot followed by one matching record and plain words. A subsection, a code block or any other edit leads to a full review.
- `owlgate pause` is read before every start of a worker, also before a retry and after waiting for a free slot. A running worker finishes.
- An Oracle question or an unusable answer in a later round keeps its own round and stays in `status --attention`.

OwlGate compares text. It cannot tell who wrote an owner decision or whether it is still in force, so it says so each time it approves such a plan, and the agent checks it before acting.

## Consequences

`same_plan` is a new optional field of the Oracle conclusion. The other keys live in the stored round result, so the SQLite tables do not change. A scope edit on the default branch costs one new review for each open plan and unmerged commit. Records without a stored prompt cost one more.

This replaces two rules of [ADR-0018](0018-owner-questions.md): a confirmation no longer binds to the plan body without the owner section, and `confirm_body_hash` is gone. A confirmation that was already waiting is checked against its snapshot.
