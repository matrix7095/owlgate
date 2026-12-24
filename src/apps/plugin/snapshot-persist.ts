import { compareSemver, normalizeVersion } from "../../kernel/utils.js";
import { compactWorktreePipelines } from "../../kernel/pipeline/compact.js";
import { resolveBlockerCounts } from "../../kernel/pipeline/blockers.js";
import type { PipelineStepView, WorktreePipelineView } from "../../kernel/pipeline/types.js";
import type { V1PanelSnapshot } from "./views/snapshot.js";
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
  maxStepsPerPipeline: number,
  stripStepText: boolean,
): WorktreePipelineView {
  const bc = resolveBlockerCounts(pipeline.totals, pipeline.findings, pipeline.steps);
  const urgentSteps = pipeline.steps.filter((s) => s.verdict === "running" || s.verdict === "human");
  const otherSteps = pipeline.steps.filter((s) => s.verdict !== "running" && s.verdict !== "human");
  const cappedSteps = [...urgentSteps, ...otherSteps].slice(0, maxStepsPerPipeline);
  const steps: PipelineStepView[] = cappedSteps.map((step) => {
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
  const withMaterializedTotals = pipelines.map((p) => {
    if (typeof p.totals.blockers === "number") return p;
    const bc = resolveBlockerCounts(p.totals, p.findings, p.steps);
    return {
      ...p,
      totals: {
        ...p.totals,
        blockers: bc.blockers,
        blockersResolved: bc.resolved,
        blockersOpen: bc.open,
        advisories: bc.advisories,
      },
    };
  });
  const compacted = compactWorktreePipelines(withMaterializedTotals, {
    activeRepoRoot,
    maxPipelines,
    maxStepsPerPipeline,
    maxTextChars: stripStepText ? 1 : MAX_PERSISTED_TEXT_CHARS,
    maxJsonBytes: 0,
  });
  const urgent = compacted.filter((p) => p.state === "running" || p.state === "human");
  const rest = compacted.filter((p) => p.state !== "running" && p.state !== "human");
  const hardCapped = [...urgent, ...rest].slice(0, maxPipelines);
  return hardCapped.map((p) => prunePipelineForPersistence(p, maxStepsPerPipeline, stripStepText));
}

function pruneCompensationJson(raw: string | null, maxChars: number): string | null {
  if (!raw || raw.length <= maxChars) return raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const preserved: Record<string, unknown> = {};
      for (const k of ["kind", "base_sha", "baseSha", "commit_sha", "commitSha", "branch"]) {
        if (typeof obj[k] === "string" && obj[k]) preserved[k] = obj[k];
      }
      const textBudget = Math.max(16, maxChars - JSON.stringify(preserved).length - 24);
      for (const k of ["summary", "command", "manualNote", "note"]) {
        if (typeof obj[k] === "string" && obj[k]) {
          preserved[k] = truncateStr(obj[k] as string, textBudget) ?? "";
        }
      }
      const serialized = JSON.stringify(preserved);
      if (serialized.length <= maxChars) return serialized;
      const minimal: Record<string, unknown> = {};
      for (const k of ["kind", "base_sha", "baseSha"]) {
        if (typeof preserved[k] === "string") minimal[k] = preserved[k];
      }
      return Object.keys(minimal).length > 0 ? JSON.stringify(minimal) : JSON.stringify({ kind: "manual_steps" });
    }
  } catch {}
  return truncateStr(raw, maxChars) ?? raw;
}

function pruneDelegationForPersistence(
  delegation: V1PanelSnapshot["delegation"],
  maxDecisions: number,
  maxRationaleChars: number,
): V1PanelSnapshot["delegation"] {
  if (!delegation) return undefined;
  const trimList = (list: readonly NonNullable<typeof delegation.pendingDecisions>[number][] | undefined) => {
    if (!list || list.length === 0) return list;
    return list.slice(0, maxDecisions).map((d) => ({
      ...d,
      rationale: truncateStr(d.rationale, maxRationaleChars) ?? "",
      compensationJson: pruneCompensationJson(d.compensationJson, maxRationaleChars),
    }));
  };
  const pending = trimList(delegation.pendingDecisions);
  const recent = trimList(delegation.recentDecisions);
  return {
    ...delegation,
    ...(pending ? { pendingDecisions: pending } : {}),
    ...(recent ? { recentDecisions: recent } : {}),
  };
}

function pruneReposForPersistence(
  repos: V1PanelSnapshot["repos"],
  activeRepoRoot: string | null,
  opts: { readonly stripAliases: boolean; readonly maxRepos?: number },
): V1PanelSnapshot["repos"] {
  const mapped = opts.stripAliases
    ? repos.map(({ aliasPaths: _dropAliases, ...rest }) => rest)
    : repos;
  if (opts.maxRepos === undefined || mapped.length <= opts.maxRepos) return mapped;
  if (opts.maxRepos <= 0) return [];
  const active = activeRepoRoot ? mapped.find((r) => r.path === activeRepoRoot) : undefined;
  const others = active ? mapped.filter((r) => r !== active) : mapped;
  return active ? [active, ...others.slice(0, opts.maxRepos - 1)] : others.slice(0, opts.maxRepos);
}

function slimPolicyForPersistence(policy: V1PanelSnapshot["policy"]): V1PanelSnapshot["policy"] {
  return { ...policy, rules: [] };
}

export function pruneSnapshotForPersistence(
  snap: V1PanelSnapshot,
  maxBytes = MAX_PERSISTED_SNAPSHOT_BYTES,
): V1PanelSnapshot | null {
  const { projectReports: _dropReports, rubricsCatalog: _dropCatalog, hostDiscoveryIssue: _dropDiscovery, ...base } = snap;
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

  const assembleMetadataBounded = (level: "strip_aliases" | "cap_repos" | "minimal"): V1PanelSnapshot => {
    const {
      hiddenRepoPaths: _dropHidden,
      rubricsWarnings: _dropRubricsWarn,
      worktreeDiff: _dropDiff,
      delegation: baseDelegation,
      globalPolicy: baseGlobalPolicy,
      connectionStats: baseConnStats,
      ...core
    } = base;
    const repos = pruneReposForPersistence(snap.repos ?? [], snap.repoRoot, {
      stripAliases: true,
      ...(level === "cap_repos" ? { maxRepos: 32 } : level === "minimal" ? { maxRepos: 1 } : {}),
    });
    if (level === "strip_aliases") {
      const delegation = pruneDelegationForPersistence(baseDelegation, 0, 0);
      return {
        ...core,
        repos,
        ...(baseGlobalPolicy ? { globalPolicy: baseGlobalPolicy } : {}),
        ...(baseConnStats ? { connectionStats: baseConnStats } : {}),
        ...(delegation !== undefined ? { delegation } : {}),
        pipelines: [],
        persistPruned: true,
      };
    }
    if (level === "cap_repos") {
      return {
        ...core,
        repos,
        policy: slimPolicyForPersistence(snap.policy),
        ...(baseGlobalPolicy ? { globalPolicy: slimPolicyForPersistence(baseGlobalPolicy) } : {}),
        pipelines: [],
        persistPruned: true,
      };
    }
    const hosts = (snap.hosts ?? []).filter((h) => h.hostId === snap.hostId || h.hostId === "local");
    return {
      ...core,
      hosts: hosts.length > 0 ? hosts : (snap.hosts ?? []).slice(0, 1),
      repos,
      policy: slimPolicyForPersistence(snap.policy),
      pipelines: [],
      persistPruned: true,
    };
  };

  const candidates: Array<() => V1PanelSnapshot> = [
    () => assemble(MAX_PERSISTED_PIPELINES, MAX_PERSISTED_STEPS_PER_PIPELINE, false),
    () => assemble(8, 1, false, 5, 80),
    () => assemble(4, 1, true, 3, 60),
    () => assemble(0, 0, true, 0, 0),
    () => assembleMetadataBounded("strip_aliases"),
    () => assembleMetadataBounded("cap_repos"),
    () => assembleMetadataBounded("minimal"),
  ];
  for (const build of candidates) {
    const pruned = build();
    if (utf8ByteLength(JSON.stringify(pruned)) <= maxBytes) return pruned;
  }
  return null;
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
