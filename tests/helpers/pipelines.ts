import { buildPipelines } from "../../src/kernel/pipeline/build.js";
import type { PipelineCaseInput, WorktreePipelineView } from "../../src/kernel/pipeline/types.js";

export interface BuildPipelinesOptions { readonly nowMs?: number }
export const buildWorktreePipelines = (inputs: readonly PipelineCaseInput[], options: BuildPipelinesOptions = {}): readonly WorktreePipelineView[] => buildPipelines(inputs, options.nowMs ?? Date.now());
