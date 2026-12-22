# ADR-0021: Version the status format and validate it on the other host

- **Date**: 2026-12-21

## Context

The panel reads `owlgate status --json` from paired hosts. `cli-output.schema.json` allows any object as `data`, so nothing checked that both sides agreed. The plugin copied every field by hand and guessed when it did not know a value: an unknown verdict became `block`, an unknown finding status `open`, an unknown severity `major`. A new status field was lost until someone edited that copy.

On a real ledger the copy changed nothing. It only dropped two delegation fields.

## Decision

- `contracts/schemas/status-snapshot.schema.json` describes the status that the CLI and the panel share. `owlgate status --json` carries `snapshotVersion: 1`. Policy payloads stay outside it because they have their own schema.
- Readers accept unknown keys, so adding an optional key keeps the version. A new enumerated value, a new required key or a changed meaning needs the next version.
- The panel uses a valid payload as it is. For any other payload it shows no rows and says which part it cannot read and which side to upgrade. It never guesses, and it discards the rows it cached for that host. A failed connection still keeps them. Rules that a schema cannot express, such as a lease that has spent more than its budget or a finding listed twice, are checked in `readStatusSnapshot`.
- A payload without `snapshotVersion` comes from an older CLI and still goes through the old hand-written copy. That copy is removed in a later release, after which such a host must upgrade, as in [ADR-0012](0012-drop-legacy-compat-and-simplify-architecture.md).

## Consequences

- A new status field needs the producer and the schema. The remote panel gets it without an edit.
- A host that sends a value this plugin does not know loses its rows until one side is upgraded. Before, it showed a wrong state.
