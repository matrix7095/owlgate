# OwlGate architecture

OwlGate selects a review policy and records the outcome. Orca runs the reviewer and Oracle sessions. The local push checks only remind. A Git host enforces the `owlgate/review` commit status only if its owner requires it.

## Where to make a change

| Layer | Responsibility | Start here |
| --- | --- | --- |
| Applications | Coordinate the CLI, plugin and shared review decisions | `src/apps/cli/dispatch.ts`, `src/apps/plugin/worker.ts`, `src/apps/shared/review-gate.ts` |
| Adapters | Run Git, talk to Orca and the hosting platform, read files and persist records | `src/adapters/git/index.ts`, `src/adapters/orca-cli/index.ts`, `src/adapters/forge/status-port.ts` |
| Kernel | Evaluate risk, policy, reviewer transitions and delegation with pure functions | `src/kernel/risk.ts`, `src/kernel/policy.ts`, `src/kernel/review-loop.ts`, `src/kernel/delegation.ts` |
| Ports | Describe the interfaces for external operations | `src/ports/forge.ts`, `src/ports/orca.ts`, `src/ports/store.ts` |
| Contracts | Define and validate data exchanged across boundaries | `contracts/schemas/cli-output.schema.json`, `src/contracts/index.ts` |

Each layer can import from its own row and the rows below it. The kernel cannot import Node APIs or third-party packages. See `tools/arch-check.ts` and `tests/arch/layering.test.ts`. Edit the source schemas and run `pnpm run contracts:generate` to refresh generated types and validators.

## From a plan to a push

1. **Preview**. `owlgate policy test` evaluates the working changes and available candidates. It can read local configuration and query Orca. It does not dispatch a review or publish a commit status.
2. **Plan**. `owlgate oracle plan <file>` records the plan hash and each Oracle response. At the configured round limit, unresolved items can become advisory watchpoints. The stored round distinguishes the original decision from the effective approval. See `src/apps/cli/commands/oracle-cmd.ts`.
3. **Review**. `owlgate review` checks the worktree and selects a base commit. The reviewer uses the committed changes and trusted policy inputs. OwlGate can reuse a previous pass if the checks in `src/apps/shared/clean-sync.ts` succeed. For a new review it prepares a specification, dispatches through Orca and validates the returned conclusion. See `src/apps/cli/commands/review-cmd.ts` and `src/apps/cli/commands/review-helpers.ts`.
4. **Resolve**. A blocking finding can lead to a follow-up review, a dispute or Oracle arbitration. The current case can change after a round ends. Compare `owlgate why HEAD` with `owlgate why <case_id>` when investigating a mismatch.
5. **Push**. Git sends ref updates to `owlgate check-push --stdin`. The local check evaluates each target, prints a reminder for each unreviewed one and lets the push continue. The platform separately checks the status on the pushed commit. Inspect the returned `forgeStatus` when a local pass has no corresponding platform status. See `src/apps/cli/commands/check-push-cmd.ts`.

## State and execution boundaries

`src/adapters/sqlite/store.ts` owns the SQLite database and its schema. By default it opens `~/.local/state/owlgate/owlgate.v1.sqlite`. The `OWLGATE_V1_DB_PATH` override takes precedence over `OWLGATE_STATE_DIR`. Cases hold current state. Commands change a case only through `commitCase` ([ADR-0022](docs/adr/0022-one-entry-for-case-changes.md)). Rounds store per-attempt results. Findings, settings, delegation leases and decisions have separate tables. For a test, use an isolated home, state directory and database.

The CLI starts at `bin/owlgate.mjs`. It prefers the local build when present and falls back to `bin/owlgate.bundle.mjs`. Run `pnpm run build` after changing bundled code. The panel in `src/apps/plugin/panel.tsx` requests snapshots from the worker. The local snapshot service reads SQLite and collects Git changes asynchronously in `src/apps/plugin/v1-panel-service.ts`.

For a paired host, `src/apps/plugin/remote-host-service.ts` requests a compact host summary and the selected repository policy. `src/apps/plugin/orca-env.ts` handles transport and compatibility. Eligible status requests can reuse a scoped CLI process. The process serves framed, compressed status replies and expires after inactivity. Its input accepts refresh requests only. See `src/apps/cli/panel-status.ts` and `src/apps/shared/panel-status.ts`.

## Verification

Use `pnpm run docs:check` for command names and architecture file references. Run `pnpm run verify` for the full local suite. The [contributor guide](CONTRIBUTING.md) covers engineering rules and [active invariants](docs/invariants.md) list the behaviors that require extra review.
