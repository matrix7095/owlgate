import assert from "node:assert/strict";

/**
 * Assert that a mounted Orca test panel has zero errors, warnings, and host refusals.
 *
 * @param {{ readonly errors: readonly unknown[]; readonly warnings: readonly unknown[]; readonly refusals: readonly unknown[] }} panel
 * @param {string} stage
 */
export function assertCleanMountedPanel(panel, stage) {
  assert.deepEqual(panel.errors, [], `${stage}: expected zero panel errors`);
  assert.deepEqual(panel.warnings, [], `${stage}: expected zero panel warnings`);
  assert.deepEqual(panel.refusals, [], `${stage}: expected zero host refusals`);
}
