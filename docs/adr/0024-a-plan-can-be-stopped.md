# ADR-0024: A plan can be stopped

- **Date**: 2026-12-22

## Context

A plan inside the Project Scope had two answers: `APPROVE`, or `REVISE` until it changed shape. Both lead an agent to write code. In one recorded case Oracle advised against the change and still approved it. A rejected idea could also come back under another file name and be judged without the earlier reason.

## Decision

- Plan review can return `NO_CHANGE` with a reason and a condition for looking again. It exits 1 and issues no commit trailer. The priority is owner question, stop, blockers, approval. `decide` and `arbitrate` reject it.
- The round limit, the convergence freeze, the advisory cap and `oracle.confirm_plans` leave a stop as it is.
- The case is stored with the existing status `decided`. A stop is recognized only by its round result, so another decided case is never read as one.
- A stop is reused only for the same worktree, file, text, commit, scope and plan rules, and only while its reason and its condition are stored. It also ends an earlier approval of the same file.
- Oracle sees at most three earlier records of the project: linked stops first, then open blockers of the same file, then stops with similar wording. They are untrusted context. OwlGate selects them, Oracle judges them.
- When a stop is linked, every way to an approval needs a stored `reopen_reason`: a direct one, a lowered finding and the round limit. Each round stores the stops it was linked to, so a later version of the plan stays linked until the file is approved.
- Each judged plan round stores where it was judged: the remote as `host[:port]/path` without credentials, and the shared Git directory. Records of another or an unknown project are not used, and a case of another project never continues or answers a plan here. A case from before this change has no source and continues as before. Approvals, reworks and stops answer only in their own worktree, also between two clones of one remote. Stops from elsewhere in the project stay visible as records.
- A confirmation that was stored as `ASK_OWNER` with a marker before version 4.12 is read as a confirmation wait. No stored row is rewritten.

## Consequences

Exit 1 no longer means "revise" by itself, so callers read `data.result`. An older client finds an unknown result with the status `decided` and no approval.

A reworded idea in a new file can score below the similarity limit and reach Oracle without the earlier reason. Citing the case ID always works. The limits come from 30 stored plans: two versions of one plan shared at least 87% of their words, and 95% of unrelated pairs shared less than 34%.
