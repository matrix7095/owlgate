import { canonicalProjectPathKey } from "../../adapters/fs/project-path.js";
import { formatRubricCatalogViews, loadRubricCatalog, type LoadRubricCatalogOptions } from "../../adapters/fs/rubrics.js";
import { readRegisteredLinkedWorktreePaths } from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { StatusSnapshot } from "../../contracts/index.js";
import { buildPipelines } from "../../kernel/pipeline/build.js";
import type { PipelineCaseInput } from "../../kernel/pipeline/types.js";
import { SNAPSHOT_VERSION } from "../../kernel/status-reading.js";
import { loadWorktreeBadgeConfig } from "../badge.js";
import type { DelegationStatusView } from "../delegation/state.js";
import { buildProjectQualityReportViews } from "./project-reports.js";

const REPORT_DAYS = 30, DAY_MS = 86_400_000;
type DeepReadonly<T> = T extends readonly (infer U)[] ? readonly DeepReadonly<U>[] : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

export interface StatusSnapshotInput {
  readonly pipelineInputs: readonly PipelineCaseInput[];
  /** Resolved by the caller, because a forwarded status must not write to the ledger. */
  readonly delegation: DelegationStatusView;
  /** Checkouts that exist now, besides the ones in the ledger. */
  readonly liveCheckouts: readonly string[];
  readonly resolveEffectivePrimary: (worktreePath: string) => string | null;
  readonly rubrics?: LoadRubricCatalogOptions | undefined;
  readonly nowMs?: number | undefined;
}

/** The status that the CLI and the local panel share. Hosts, sessions and policy formats belong to the callers. */
export function buildStatusSnapshot(store: SqliteV1Store, input: StatusSnapshotInput) {
  const nowMs = input.nowMs ?? Date.now(), { delegation } = input, rubrics = input.rubrics ? loadRubricCatalog(input.rubrics) : null;
  return {
    snapshotVersion: SNAPSHOT_VERSION, presence: delegation.presence, paused: store.getSetting("paused") === "1", delegation, worktreeBadge: loadWorktreeBadgeConfig(store),
    pipelines: buildPipelines(input.pipelineInputs, nowMs), projectReports: buildProjectReports(store, input, nowMs),
    ...(rubrics ? { rubricsCatalog: formatRubricCatalogViews(rubrics.docs) } : {}), ...(rubrics?.warnings.length ? { rubricsWarnings: rubrics.warnings } : {}),
  } as const satisfies DeepReadonly<StatusSnapshot>;
}

function buildProjectReports(store: SqliteV1Store, input: StatusSnapshotInput, nowMs: number) {
  const entries = store.readReviewerCasesHistory({ sinceIso: new Date(nowMs - REPORT_DAYS * DAY_MS).toISOString() }), resolveEffectivePrimary = oncePerFolder(input.resolveEffectivePrimary);
  // A worktree that was removed is still in the list that its primary checkout keeps.
  const registeredPrimaryByWorktreeKey = new Map<string, string>();
  for (const primary of new Set([...input.liveCheckouts, ...entries.map(({ c }) => c.worktreePath)].map(resolveEffectivePrimary))) {
    for (const key of primary ? readRegisteredLinkedWorktreePaths(primary).map(canonicalProjectPathKey) : []) if (key && !registeredPrimaryByWorktreeKey.has(key)) registeredPrimaryByWorktreeKey.set(key, primary!);
  }
  return buildProjectQualityReportViews(entries, { windowDays: REPORT_DAYS, resolveEffectivePrimary, registeredPrimaryByWorktreeKey });
}

/** Many cases share a folder, and every look at one asks Git. */
export function oncePerFolder<T>(read: (path: string) => T): (path: string) => T {
  const known = new Map<string, { readonly value: T }>();
  return (path) => {
    const key = canonicalProjectPathKey(path) || path, hit = known.get(key) ?? { value: read(path) };
    known.set(key, hit);
    return hit.value;
  };
}
