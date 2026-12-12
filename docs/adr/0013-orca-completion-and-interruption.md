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
`--peek --wait --types worker_done`. A wakeup triggers a fresh unfiltered
ownership check before collection. Questions and mixed batches remain visible.
Full inbox history supplies delivery timestamps that peek omits. Leave a batch
unread if delivery is confirmed or unknown, or if ownership and delivery
checks took 900 ms or more. This leaves margin for the consuming command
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
