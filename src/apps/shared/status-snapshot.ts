import { formatRubricCatalogViews, loadRubricCatalog } from "../../adapters/fs/rubrics.js";
import { readRegisteredLinkedWorktreePaths } from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { DelegationStatusView } from "./delegation-state.js";
import { buildWorktreePipelines, type PipelineCaseInput } from "./pipeline-view.js";
import { buildProjectQualityReportViews, canonicalProjectPathKey } from "./project-report.js";
import { loadWorktreeBadgeConfig } from "./worktree-badge-service.js";

const PROJECT_REPORT_DAYS = 30;

export interface StatusSnapshotInput {
  readonly pipelineInputs: readonly PipelineCaseInput[];
  /** Resolved by the caller, because a forwarded status must not write to the ledger. */
  readonly delegation: DelegationStatusView;
  /** Checkouts that exist now, besides the ones in the ledger. */
  readonly liveCheckouts: readonly string[];
  readonly resolveEffectivePrimary: (worktreePath: string) => string | null;
  readonly rubrics?: Parameters<typeof loadRubricCatalog>[0] | undefined;
  readonly nowMs?: number | undefined;
}

/** The status that the CLI and the local panel share. Hosts, sessions and policy formats belong to the callers. */
export function buildStatusSnapshot(store: SqliteV1Store, input: StatusSnapshotInput) {
  const nowMs = input.nowMs ?? Date.now();
  const rubrics = input.rubrics ? loadRubricCatalog(input.rubrics) : null;
  return {
    presence: input.delegation.presence,
    paused: store.getSetting("paused") === "1",
    delegation: input.delegation,
    worktreeBadge: loadWorktreeBadgeConfig(store),
    pipelines: buildWorktreePipelines(input.pipelineInputs, { nowMs }),
    projectReports: buildProjectReports(store, input, nowMs),
    ...(rubrics ? { rubricsCatalog: formatRubricCatalogViews(rubrics.docs) } : {}),
    ...(rubrics?.warnings.length ? { rubricsWarnings: rubrics.warnings } : {}),
  };
}

function buildProjectReports(store: SqliteV1Store, input: StatusSnapshotInput, nowMs: number) {
  const entries = store.readReviewerCasesHistory({ sinceIso: new Date(nowMs - PROJECT_REPORT_DAYS * 86_400_000).toISOString() });
  const primaries = new Map<string, string | null>();
  const resolveEffectivePrimary = (path: string): string | null => {
    const key = canonicalProjectPathKey(path) || path;
    if (!primaries.has(key)) primaries.set(key, input.resolveEffectivePrimary(path));
    return primaries.get(key) ?? null;
  };
  const registeredPrimaryByWorktreeKey = new Map<string, string>();
  for (const primary of new Set([...input.liveCheckouts, ...entries.map(({ c }) => c.worktreePath)].map(resolveEffectivePrimary))) {
    if (!primary) continue;
    for (const linked of readRegisteredLinkedWorktreePaths(primary)) {
      const key = canonicalProjectPathKey(linked);
      if (key && !registeredPrimaryByWorktreeKey.has(key)) registeredPrimaryByWorktreeKey.set(key, primary);
    }
  }
  return buildProjectQualityReportViews(entries, { windowDays: PROJECT_REPORT_DAYS, resolveEffectivePrimary, registeredPrimaryByWorktreeKey });
}
