import { buildPipelines } from "../../kernel/pipeline/build.js";
import type { PipelineCaseInput, WorktreePipelineView } from "../../kernel/pipeline/types.js";

/** The old path of the modules below. It goes away with its last importer in src/. */
export * from "../../kernel/pipeline/attention.js";
export { resolveBlockerCounts, type BlockerFindingCounts } from "../../kernel/pipeline/blockers.js";
export { compactWorktreePipelines, type CompactPipelinesOptions } from "../../kernel/pipeline/compact.js";
export type * from "../../kernel/pipeline/types.js";

export interface BuildPipelinesOptions { readonly nowMs?: number }
export const buildWorktreePipelines = (inputs: readonly PipelineCaseInput[], options: BuildPipelinesOptions = {}): readonly WorktreePipelineView[] => buildPipelines(inputs, options.nowMs ?? Date.now());
