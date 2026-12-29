# ADR 0013. Use dispatch completion and guard interrupted rounds

## Context

Orca can report a quiet or lost worker while its dispatch is still active.
A retry in that window can replace the first attempt's spec and erase its result.
Polling alone also lets an unread completion trigger a second coordinator turn.

## Decision

The dispatch state takes precedence over activity. For older responses without
a dispatch state, use the outcome or terminal worker state. Only the existing
conclusion validation path can grant a pass.

The optional wait on `OrcaCheckMessagesRequest` in `src/ports/orca.ts` uses
`--peek --full --wait` without a type, so it returns the whole unread batch with
its delivery times. A batch that holds only undelivered completions of our own
is collected at once. On a busy host one `orca` call takes most of a second, and
a second look before collecting lost the race against the reminder. If other mail
ends that wait, a second wait uses `--types worker_done`, and its wakeup triggers
a fresh unfiltered ownership check before collection. Questions and mixed batches remain visible.
`--full` adds the delivery time to each row, so one command answers both
questions. Before collecting, the full inbox history is read only when a row
has no time. Leave a batch unread if delivery is confirmed or unknown, or if
ownership and delivery checks took 1,300 ms or more. This leaves margin for the consuming command
before the observed two-second reminder retry. It is a latency budget,
not an atomic guarantee. Orca cannot atomically consume only specific IDs. Retain the warning for mail
that races the final check. If waiting fails or the consumer is busy, normal
polling and collection continue. The host can still display a reminder.

Use the existing settings table to associate an in-flight round with its local
CLI process. On exit or the next dispatch after an uncatchable kill, close only
a matching running record. Restore the previous block or revision request on
interrupted follow-ups. While polling, a closing CLI also requests a bounded
stop for its exact dispatch. Preserve completed results, never grant approval,
and skip other hosts or uncertain process identities. Reused process IDs can
delay cleanup. Older records without ownership evidence require separate review.

## Revalidating interrupted reviews

A coordinator exiting during the first poll of an ordinary full review can
pin a SHA-256 digest in the interrupted round. Register the store's owner
cleanup listener first so it closes the round before pinning. It binds
the dispatch, rendered instructions, effective policy, selection, for a plan
also its project, and the original result. The case stays in error. A hard kill or missing file leaves no digest.

A subsequent ordinary review in that named branch and checkout may revalidate
the immediately preceding interrupted round. It requires the same inputs,
a clean checkout, the pinned file, and explicit completed and successful
status from Orca for that dispatch. The optional `OrcaPort.workerSucceeded`
checks `worker-show --full` after release without relying on a transcript archive.
Only passive `root_completion` or empty categories with `requiresAction: false`
qualify. Missing support or ambiguous evidence requires a fresh review.
The new case follows normal conclusion validation, findings, gate and publication
logic. Explicit base comparisons, forced runs, retries and follow-ups cannot
supply a checkpoint. No session or terminal ownership transfers.

The SQLite slot transaction checks the worktree and branch for a fresh running
review and checks for a changed case while queued. Neither condition grants
a verdict. Existing slot expiry and interrupted-owner cleanup still apply.

## Accepting live `starting` worker receipts

When Orca's concise `worker-start --json` exits `0` with `ok: true`,
`state: "starting"`, no `failedStage`, and all required IDs (`runId`, `taskId`,
`dispatchId`), Orca has confirmed the worker is live and waiting on agent
readiness (or setup) in the background. `OrcaReceiptStatus` includes
`"starting"` and `OrcaWorkerStartResult` carries any optional `blockedReason` so
`runWorker` records the dispatch, surfaces the wait or blocked reason, polls
until completion/failure/timeout, and stops the worker on timeout or exit rather
than abandoning it as `ORCA_DISPATCH_FAILED` and inviting a duplicate launch.
Unlike `start_unknown` (which keeps its stricter `isRecoverableStartUnknown`
check and excludes `orca_session_id:` handles), a confirmed `starting` receipt
accepts PTY, structured, and `orca_session_id:` chat handles on the same terms
as `ready`. If a `starting` receipt ever provides `dispatchId` without a
`terminal` handle, OwlGate still refuses the start and defensively calls
`workerStop({ dispatchId })` before returning `dispatch_failed`.

## Correcting an invalid reviewer answer

A supervised Orca worker can start a helper but cannot give that helper more
work with `worker-start --terminal`. For the single correction allowed in a
review round, `OrcaWorkerStartRequest.followUpOf` identifies the completed
dispatch and task. The CLI sends the updated specification to
`dispatch:<id>` with `orchestration send --type handoff --body-file`. The
original specification and answer stay in the round directory. The correction
uses a separate directory named for the request, so a late write to the
original path cannot supply the answer.

Orca must confirm `follow_up` on the same handle or `reopened` for the saved
conversation. The receipt must name the original dispatch as its parent, the
same run and a new task and dispatch. Reported agent, model and effort must
agree with the review assignment. Plain mail, a fresh substitute or uncertain
ownership gives no verdict. Inspect the request with
`orca orchestration request-show --request <id> --environment local --json`.
Do not replay a send with uncertain delivery.

OwlGate observes a confirmed continuation, including one still starting,
under the original deadline. The corrected file goes through the usual
review checks on the pinned commit. Only owned dispatches participate in
cleanup. The initial start, reuse across rounds and Oracle are unchanged.

## Finishing a reviewer question

Answer in the original terminal. Run `owlgate review` as soon as the reviewer
finishes. Keep any original `--base` or `--pr` option. Those comparisons
require a fresh review. Status reads the recorded history and leaves the question visible
until a review settles it. An ordinary review that finds the original worker
still asking or working returns `REVIEWER_QUESTION` again.

A retained reviewer can write its conclusion after the CLI returns. At the
first question of an eligible full review, OwlGate records the assignment
fingerprint and the original deadline only if there is no conclusion yet.
The next review checks the same inputs as interrupted recovery. It requires
Orca to confirm success for the exact dispatch before the original deadline
and a new conclusion that passes normal validation. This can also yield a
BLOCK. The new record links to the question through `recovered_from`.
Release targets only the original dispatch. Missing evidence, changed inputs,
an expired deadline or a forced review require a fresh review.
