import { compareSemver, normalizeVersion } from "../../kernel/utils.js";
import { compactWorktreePipelines, resolveBlockerCounts } from "../shared/pipeline-compact.js";
import type { PipelineStepView, V1PanelSnapshot, WorktreePipelineView } from "./v1-panel-service.js";
import { PLUGIN_VERSION } from "./plugin-version.js";

export const MAX_PERSISTED_PIPELINES = 16;
export const MAX_PERSISTED_STEPS_PER_PIPELINE = 2;
export const MAX_PERSISTED_TEXT_CHARS = 120;
export const MAX_PERSISTED_SNAPSHOT_BYTES = 48_000;

/** Pure UTF-8 byte length counter (zero `node:*` / global `TextEncoder` dependency for Orca panel sandbox). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

const truncateStr = (value: string | null | undefined, maxChars: number): string | null => {
  if (value == null) return null;
  if (maxChars <= 0) return "";
  return value.length <= maxChars ? value : `${value.slice(0, Math.max(1, maxChars - 1))}…`;
};

function prunePipelineForPersistence(
  pipeline: WorktreePipelineView,
  stripStepText: boolean,
): WorktreePipelineView {
  const bc = resolveBlockerCounts(pipeline.totals, pipeline.findings, pipeline.steps);
  const steps: PipelineStepView[] = pipeline.steps.map((step) => {
    const { rulings: _dropRulings, ...rest } = step;
    return {
      ...rest,
      summary: stripStepText ? null : truncateStr(step.summary, MAX_PERSISTED_TEXT_CHARS),
      trigger: {
        ...step.trigger,
        reason: stripStepText ? "" : (truncateStr(step.trigger.reason, MAX_PERSISTED_TEXT_CHARS) ?? ""),
      },
    };
  });
  return {
    ...pipeline,
    totals: {
      ...pipeline.totals,
      blockers: bc.blockers,
      blockersResolved: bc.resolved,
      blockersOpen: bc.open,
      advisories: bc.advisories,
    },
    steps,
    findings: [],
  };
}

function buildPrunedPipelines(
  pipelines: readonly WorktreePipelineView[],
  activeRepoRoot: string | null,
  maxPipelines: number,
  maxStepsPerPipeline: number,
  stripStepText: boolean,
): readonly WorktreePipelineView[] {
  if (maxPipelines <= 0 || pipelines.length === 0) return [];
  const compacted = compactWorktreePipelines(pipelines, {
    activeRepoRoot,
    maxPipelines,
    maxStepsPerPipeline,
    maxTextChars: stripStepText ? 1 : MAX_PERSISTED_TEXT_CHARS,
  });
  return compacted.map((p) => prunePipelineForPersistence(p, stripStepText));
}

function pruneDelegationForPersistence(
  delegation: V1PanelSnapshot["delegation"],
  maxDecisions: number,
  maxRationaleChars: number,
): V1PanelSnapshot["delegation"] {
  if (!delegation) return undefined;
  const pending = delegation.pendingDecisions;
  if (!pending || pending.length === 0) return delegation;
  const trimmed = pending.slice(0, maxDecisions).map((d) => ({
    ...d,
    rationale: truncateStr(d.rationale, maxRationaleChars) ?? "",
    compensationJson: truncateStr(d.compensationJson, maxRationaleChars) ?? d.compensationJson,
  }));
  return { ...delegation, pendingDecisions: trimmed };
}

export function pruneSnapshotForPersistence(
  snap: V1PanelSnapshot,
  maxBytes = MAX_PERSISTED_SNAPSHOT_BYTES,
): V1PanelSnapshot {
  const { projectReports: _dropReports, rubricsCatalog: _dropCatalog, ...base } = snap;
  const assemble = (
    maxPipelines: number,
    maxSteps: number,
    stripStepText: boolean,
    maxDecisions = 10,
    maxRationaleChars = MAX_PERSISTED_TEXT_CHARS,
  ): V1PanelSnapshot => {
    const delegation = pruneDelegationForPersistence(base.delegation, maxDecisions, maxRationaleChars);
    return {
      ...base,
      ...(delegation !== undefined ? { delegation } : {}),
      pipelines: buildPrunedPipelines(snap.pipelines ?? [], snap.repoRoot, maxPipelines, maxSteps, stripStepText),
      persistPruned: true,
    };
  };

  const candidates: Array<() => V1PanelSnapshot> = [
    () => assemble(MAX_PERSISTED_PIPELINES, MAX_PERSISTED_STEPS_PER_PIPELINE, false),
    () => assemble(8, 1, false, 5, 80),
    () => assemble(4, 1, true, 3, 60),
    () => assemble(0, 0, true, 0, 0),
  ];
  let pruned = candidates[0]!();
  for (let i = 0; i < candidates.length; i += 1) {
    if (i > 0) pruned = candidates[i]!();
    if (utf8ByteLength(JSON.stringify(pruned)) <= maxBytes) return pruned;
  }
  return pruned;
}

export function isPluginVersionMismatched(
  snap: Pick<V1PanelSnapshot, "pluginVersion"> | null | undefined,
  currentPluginVersion = PLUGIN_VERSION,
): boolean {
  const raw = typeof snap?.pluginVersion === "string" ? normalizeVersion(snap.pluginVersion) : "";
  const cur = normalizeVersion(currentPluginVersion);
  return !raw || raw !== cur;
}

export function calibrateCachedSnapshot(
  snap: V1PanelSnapshot,
  currentPluginVersion = PLUGIN_VERSION,
): V1PanelSnapshot {
  const cliUpdateAvailable = Boolean(
    !snap.cliMissing && snap.cliVersion && compareSemver(currentPluginVersion, snap.cliVersion) > 0,
  );
  const stalePluginUpdate = Boolean(
    snap.pluginUpdate && compareSemver(snap.pluginUpdate.latestVersion, currentPluginVersion) <= 0,
  );
  if (
    snap.pluginVersion === currentPluginVersion
    && snap.cliUpdateAvailable === cliUpdateAvailable
    && !stalePluginUpdate
  ) {
    return snap;
  }
  const { pluginUpdate, ...rest } = snap;
  return {
    ...rest,
    ...(pluginUpdate && !stalePluginUpdate ? { pluginUpdate } : {}),
    pluginVersion: currentPluginVersion,
    cliUpdateAvailable,
  };
}
