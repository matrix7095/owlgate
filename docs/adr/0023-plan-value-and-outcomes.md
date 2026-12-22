# ADR-0023. Stop low-value plans and revisit delivery evidence

## Context

[Project scope](../../AGENTS.md) lets Oracle assess the work's value. The [original rubric](https://github.com/matrix7095/owlgate/blob/ec4d4d3/policy/rubrics/responsibility-ledger.md) deliberately judges one change. [Plan review](https://github.com/matrix7095/owlgate/blob/075d0b3/prompts/oracle-plan.md) used to approve every plan without an open owner question or technical blocker. An agent proposing a second name for an existing JSON field could receive an approval and a recommendation to do nothing in the same response. A blocker would eventually turn into a watchpoint. Neither outcome tells the next agent to stop.

[PR 283](https://github.com/matrix7095/owlgate/pull/283) recorded reminder-only behavior. [PR 331](https://github.com/matrix7095/owlgate/pull/331) removed enforcement 48 first-parent commits later. The history contains no proof that a particular review caused that gap. It does show why someone needs to check the resulting behavior against the original purpose.

## Decision

Keep one plan path. An open owner question takes priority. A plan that does not justify its cost ends with `NO_CHANGE`, a reason and a condition for revisiting it. For worthwhile changes the usual blocker and [confirmation](0018-owner-questions.md) rules apply. Only an approval supplies plan evidence. The existing case store holds the decision locally. No new workflow state, queue or database migration is needed.

Consult a bounded slice of the last fetched default branch. Titles alone cannot distinguish an intended improvement from a missed benefit. Local approvals do not travel with a clone. An optional [Git trailer](https://git-scm.com/docs/pretty-formats) records a shareable observation on the delivered commit. It needs no credentials, network request, background writer or hosted service. Use [the normal task](../guide/agent-workflow.md#one-improvement-cycle) for negative results and later observations without a code change. No backfill is required.

## Limits and retirement

- A topic groups related observations. Counts refer to commits in a window. They do not measure the size or desirability of a responsibility. A renamed topic splits the history. A missing trailer proves nothing. Among the 60 first-parent commits ending at `075d0b3`, 17 contained an OwlGate-Plan line but only nine had one in Git's trailer block. A squash can lose the record. Inspect the merged message and preserve evidence on the original task when needed.
- Scope comes from the fetched default branch. History and model text are untrusted, even when merged. They cannot authorize a change. The agent verifies actual callers and evidence. A local decision may be missing on a different host or after worktree cleanup. The original task and Git remain the handoff. Never copy a confirmation or delegated authority.
- A model can still miss drift or stop useful work. Challenge a stop with evidence, including affected clients a cheaper option misses. A one-time owner decision about value settles only that question. Normal review, owner and safety checks remain.
- The per-plan cost is one bounded Git history read, local case lookups and extra context on full reviews. Compare actual corrections and avoided rework with false stops, interruptions, runtime and tokens. If the history contributes no actionable evidence beyond task records, remove the projection and stop adding trailers. Git can retain the old text. Reverting this change requires no data conversion. Older clients cannot make the new decision.
