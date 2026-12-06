# Extending owlgate (1 Directory + 1 PR)

`owlgate` exposes exactly three stable extension seams (`src/kernel/seams.ts`), each with an integer `apiVersion` and mandatory conformance tests (`tests/conformance/seams.test.ts`):

1. **`GateHandler`** (`src/extensions/gates/`) — defines a gate's prompt context, allowed verdict decisions, and push-blocking behavior.
2. **`ModelProvider`** (`src/extensions/model-providers/`) — lists models and chooses primary + fallback targets honoring cross-family preference.
3. **`ForgeAdapter`** (`src/adapters/forge/<platform>/`) — declares `ForgeCapabilities` and implements PR status read, conditional SHA merge, deduplicated follow-up issue creation, and check re-run.

## Adding a New Preset

1. Add the preset enum value to `contracts/schemas/config.schema.json` (additive enum change is backward-compatible).
2. Run `npm run contracts:generate` to update `src/contracts/`.
3. Add the preset entry in `src/extensions/presets/index.ts`.
4. Run `npm run verify` and attach a changeset via `npx changeset`.

## Adding a Community `ForgeAdapter`

1. Create `src/adapters/forge/<name>/index.ts` implementing `ForgeAdapter` (`apiVersion: 1`).
2. Register it in `src/adapters/forge/index.ts` and `src/adapters/forge/detect.ts`.
3. Add recorded HTTP transcripts under `tests/fixtures/forge-transcripts/` and include your adapter in `tests/conformance/seams.test.ts`.
4. Ensure `npm run verify` passes with zero layering violations (`adapters/` may import `kernel/` and `contracts/`, never `extensions/` or `apps/`).
