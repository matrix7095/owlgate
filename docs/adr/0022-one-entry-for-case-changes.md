# ADR-0022: Change a case through one guarded entry

- **Date**: 2026-12-22

## Context

A review, a skip, an arbitration and a plan review each changed a case by writing back the whole row they had read earlier, then its round and its findings in separate statements. Starting a round was guarded ([ADR-0014](0014-multi-worktree-rereview-and-concurrency.md)), finishing one was not. A command that finished late could erase a newer skip or PASS, and a crash between two writes could leave a case and its round disagreeing.

## Decision

- Commands change a case only through `SqliteV1Store.commitCase({ expected, next, round, findings })`. It writes everything in one transaction, and only while the stored case still has the round, status and update time of `expected`. Otherwise it writes nothing and returns `false`. It belongs to the store, not to one command, so any OwlGate process can call it. Repeating a call that was already saved changes nothing and returns `true`.
- A command that lost its case publishes nothing, closes its own round and stops only its own worker. An owner's skip is the exception: it reads the case again and always wins.
- `closeRound` ends a round without a result. `recordDispute` changes only the dispute text of a finding. The worker loop may still open a round, because an open round is not a result.
- Settling a delegated decision keeps its own transaction, because it must check the lease in the same step. Its case ID is new and no other command changes it.

A test keeps direct row writes out of `src/apps`.

## Consequences

- A new command that changes a case has to say which row it started from.
- The commit status, the worktree badge and the worker tab are still updated after the transaction, on a best-effort basis as before. `owlgate review --sync-only` publishes a commit status that was missed.
- The SQLite tables, the stored JSON and the command output do not change.
