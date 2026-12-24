# ADR-0025: One flow for each operation, one owner for each state

- **Date**: 2026-12-24

## Context

Twenty plugin files imported each other in a circle. One worker object had 77 fields that every file could change. `handleReview` had about 430 branches. Local and paired hosts each had their own copy of most operations inside the request handlers. About a third of the recent changes to `src` were fixes, and they repeated a few causes. The owner chose to write the source again with the same behaviour.

## Decision

**Layers.** `usecases` is a new layer between `apps` and `adapters`. A use case does one thing for a user and returns data. A command file reads the arguments, calls one use case and formats the answer. Imports only point down: `apps`, `usecases`, `adapters`, `kernel`, `ports`, `contracts`.

**Limits.** No import cycle, no function above 25 branches and no file above 400 lines at a width of 100. `tests/arch/limits.test.ts` checks all of `src/`. The sample data of the panel is the only file outside the limits.

**Rounds.** `usecases/worker/run.ts` starts a worker, waits for it and collects its answer for every kind of round. Each command settles its own result. Reviews, plans and arbitration settle through `commitCase` ([ADR-0022](0022-one-entry-for-case-changes.md)), and a delegated decision settles in its own transaction, which checks the lease.

**Hosts.** `apps/plugin/hosts/client.ts` is all that the plugin can ask of a host. The local client calls use cases in the same process. The paired client runs the OwlGate CLI on that host and checks the reply. A request handler does not ask which kind it has. `hosts/paired/legacy-status.ts` is the only file that knows the status of a CLI without `snapshotVersion` ([ADR-0021](0021-versioned-status-format.md)).

**State.** Each part of the worker keeps its own state private: the session, the list of hosts, the snapshots, the saved policies, the updates, the workspaces and the log. `worker.ts` only connects them. The panel has values that it shows (`panel/state`), actions that change them (`panel/flow`) and views that only read (`panel/view`, `panel/timeline`, `panel/settings`).

**Work outside the process.** Only `adapters/process.ts` and the HTTP clients start it, and each call has a deadline. A process that does not stop is killed.

These rules span modules, so they are written here:

- An answer can arrive after a newer question, after a change of host or after the plugin stopped. It is then dropped. This is decided by a number that grows with each question, not by the order of arrival.
- A forced read replaces a running one. A change makes a running read of the same thing worthless, so the next read starts again.
- Switches and policy files of one host are written one after another. The last choice of the owner is written, also when an earlier write failed or its answer was lost.
- The panel shows a choice before the host confirms it. A snapshot that the host made earlier does not undo it. When the last write fails, the panel shows what the host confirmed last.
- After a change of the global policy, the policy of a project in an older snapshot is not trusted.
- A command that has an effect is not sent again to a paired host when nobody knows whether it arrived.
- A terminal in use is never closed by the cleanup of old tabs, whichever way it was opened.

## Consequences

- A change to one operation is made once and holds for local and paired hosts.
- The database, the policy files, the storage keys, the request names and the command output did not change. An older version can read what this one wrote.
- Known defects of the old code were copied and marked `BUG(port)`. Each gets its own change.
- `tests/parity` compares a build with an earlier release. Use it for the next move of this kind.
- A new command needs an entry in `apps/cli/command-table.ts`, a use case and a command file. A new question to a host needs a method in `HostClient` and in both clients.
