/** The old path of the modules below. It goes away with its last importer in src/. */
import { parseRawDiffZ } from "../../kernel/git-output.js";

export { runPinnedDiff } from "../../adapters/git/diff.js";
export * from "../../usecases/evidence/clean-sync.js";
export * from "../../usecases/evidence/lineage.js";
export { computeIncrementalDeltaSinceReviewed, type IncrementalDeltaResult } from "../../usecases/evidence/own-changes.js";
export const parseRawAndNumstatZ = (raw: string) => {
  const { rows, binaryPaths } = parseRawDiffZ(raw);
  return { raw: rows, binaryPaths };
};
