# OwlGate architecture

OwlGate selects a review policy and records the outcome. Orca runs the reviewer and Oracle sessions. The local push checks only remind. A Git host enforces the `owlgate/review` commit status only if its owner requires it.

## Where to make a change

| Layer | Responsibility | Start here |
| --- | --- | --- |
| Applications | Read arguments and requests, show results. The CLI has one file for each command. The plugin has a worker and a panel | `src/apps/cli/command-table.ts`, `src/apps/plugin/worker.ts`, `src/apps/plugin/panel.tsx` |
| Use cases | Do one thing for a user: review, plan, decide, arbitrate, check a push, report | `src/usecases/review/review.ts`, `src/usecases/oracle/plan.ts`, `src/usecases/push/gate.ts` |
| Adapters | Run Git, talk to Orca and the hosting platform, read files and persist records | `src/adapters/git/index.ts`, `src/adapters/orca-cli/index.ts`, `src/adapters/forge/status-port.ts` |
| Kernel | Evaluate risk, policy, reviewer transitions and delegation with pure functions | `src/kernel/risk.ts`, `src/kernel/policy.ts`, `src/kernel/review-loop.ts`, `src/kernel/delegation.ts` |
| Ports | Describe the interfaces for external operations | `src/ports/forge.ts`, `src/ports/orca.ts`, `src/ports/store.ts` |
| Contracts | Define and validate data exchanged across boundaries | `contracts/schemas/cli-output.schema.json`, `src/contracts/index.ts` |

Each layer can import from its own row and the rows below it. The kernel cannot import Node APIs or third-party packages. See `tools/arch-check.ts`, `tools/complexity-check.ts` and `tests/arch/limits.test.ts`. The reasons are in [ADR-0025](docs/adr/0025-layers-hosts-and-state-owners.md). Edit the source schemas and run `pnpm run contracts:generate` to refresh generated types and validators.

## From a plan to a push

1. **Preview**. `owlgate policy test` evaluates the working changes and available candidates. It can read local configuration and query Orca. It does not dispatch a review or publish a commit status.
2. **Plan**. `owlgate oracle plan <file>` records the plan hash and each Oracle response. At the configured round limit, unresolved items can become advisory watchpoints. The stored round distinguishes the original decision from the effective approval. See `src/usecases/oracle/plan.ts`.
3. **Review**. `owlgate review` checks the worktree and selects a base commit. The reviewer uses the committed changes and trusted policy inputs. OwlGate can reuse a previous pass if the checks in `src/usecases/evidence/clean-sync.ts` succeed. For a new review it prepares a specification, dispatches through Orca and validates the returned conclusion. See `src/usecases/review/review.ts` for the steps and `src/usecases/worker/run.ts` for the worker.
4. **Resolve**. A blocking finding can lead to a follow-up review, a dispute or Oracle arbitration. The current case can change after a round ends. Compare `owlgate why HEAD` with `owlgate why <case_id>` when investigating a mismatch.
5. **Push**. Git sends ref updates to `owlgate check-push --stdin`. The local check evaluates each target, prints a reminder for each unreviewed one and lets the push continue. For a reviewed commit it starts `src/usecases/push/after-push.ts` in the background, which publishes the status once the remote has the commit. The platform separately checks the status on the pushed commit. Inspect the returned `forgeStatus` when a local pass has no corresponding platform status. See `src/usecases/push/gate.ts`.

## State and execution boundaries

`src/adapters/sqlite/store.ts` owns the SQLite database and its schema. By default it opens `~/.local/state/owlgate/owlgate.v1.sqlite`. The `OWLGATE_V1_DB_PATH` override takes precedence over `OWLGATE_STATE_DIR`. Cases hold current state. Commands change a case only through `commitCase` ([ADR-0022](docs/adr/0022-one-entry-for-case-changes.md)). Rounds store per-attempt results. Findings, settings, delegation leases and decisions have separate tables. For a test, use an isolated home, state directory and database.

The CLI starts at `bin/owlgate.mjs`. It prefers the local build when present and falls back to `bin/owlgate.bundle.mjs`. Run `pnpm run build` after changing bundled code. The panel in `src/apps/plugin/panel.tsx` requests snapshots from the worker. `src/apps/plugin/snapshots/reader.ts` reads them from a host and `src/apps/plugin/snapshots/board.ts` decides what the panel gets.

Everything that the plugin asks of a host goes through one interface, `src/apps/plugin/hosts/client.ts`. For this computer, `src/apps/plugin/hosts/local/client.ts` calls use cases directly. For a paired host, `src/apps/plugin/hosts/paired/client.ts` runs the OwlGate CLI there and checks its reply, and `src/apps/plugin/hosts/paired/legacy-status.ts` understands older CLIs. `src/apps/plugin/hosts/run-cli.ts` chooses the way to the host. Eligible status requests can reuse a scoped CLI process. The process serves framed, compressed status replies and expires after inactivity. Its input accepts refresh requests only. See `src/apps/cli/panel-status.ts` and `src/apps/plugin/hosts/status-session.ts`.

## Find the place of a problem

| What is wrong | Look first in |
| --- | --- |
| A review starts, is reused or is refused wrongly | `src/usecases/review/basis.ts`, `src/usecases/review/reuse.ts` |
| A worker hangs, or its answer is lost | `src/usecases/worker/run.ts`, `src/usecases/worker/recovery.ts` |
| A paired host is not reached, or answers with an error | `src/apps/plugin/hosts/run-cli.ts`, `src/apps/plugin/hosts/scripts/index.ts` |
| The panel shows old or wrong data | `src/apps/plugin/snapshots/reader.ts`, `src/apps/plugin/panel/flow/apply-snapshot.ts` |
| A setting is not saved, or comes back | `src/apps/plugin/policy/editor.ts`, `src/apps/plugin/panel/flow/save-policy.ts` |

## Verification

Use `pnpm run docs:check` for command names and architecture file references. Run `pnpm run verify` for the full local suite. The [contributor guide](CONTRIBUTING.md) covers engineering rules and [active invariants](docs/invariants.md) list the behaviors that require extra review.
