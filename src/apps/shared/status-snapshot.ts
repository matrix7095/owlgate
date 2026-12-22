import { formatRubricCatalogViews, loadRubricCatalog } from "../../adapters/fs/rubrics.js";
import { readRegisteredLinkedWorktreePaths } from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { validateStatusSnapshot, type StatusSnapshot } from "../../contracts/index.js";
import { isValidDelegationRouteState } from "../../kernel/delegation.js";
import type { DelegationStatusView } from "./delegation-state.js";
import { buildWorktreePipelines, type PipelineCaseInput } from "./pipeline-view.js";
import { buildProjectQualityReportViews, canonicalProjectPathKey } from "./project-report.js";
import { loadWorktreeBadgeConfig } from "./worktree-badge-service.js";

const PROJECT_REPORT_DAYS = 30;
const SNAPSHOT_VERSION = 1;

type DeepReadonly<T> = T extends readonly (infer U)[] ? readonly DeepReadonly<U>[] : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;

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
    snapshotVersion: SNAPSHOT_VERSION,
    presence: input.delegation.presence,
    paused: store.getSetting("paused") === "1",
    delegation: input.delegation,
    worktreeBadge: loadWorktreeBadgeConfig(store),
    pipelines: buildWorktreePipelines(input.pipelineInputs, { nowMs }),
    projectReports: buildProjectReports(store, input, nowMs),
    ...(rubrics ? { rubricsCatalog: formatRubricCatalogViews(rubrics.docs) } : {}),
    ...(rubrics?.warnings.length ? { rubricsWarnings: rubrics.warnings } : {}),
  } as const satisfies DeepReadonly<StatusSnapshot>;
}

export type StatusSnapshotReading =
  | { readonly kind: "ok"; readonly snapshot: StatusSnapshot }
  | { readonly kind: "unversioned" }
  | { readonly kind: "newer"; readonly version: number }
  | { readonly kind: "invalid"; readonly path: string };

/** Reads status data from another host. The caller must not show data that is not `ok`. */
export function readStatusSnapshot(data: Readonly<Record<string, unknown>>): StatusSnapshotReading {
  const version = data["snapshotVersion"];
  if (version === undefined) return { kind: "unversioned" };
  if (typeof version === "number" && version > SNAPSHOT_VERSION) return { kind: "newer", version };
  const parsed = validateStatusSnapshot(data);
  if (!parsed.ok) {
    const { path = "/", missingProperty } = parsed.issues[0] ?? {};
    return { kind: "invalid", path: missingProperty ? `${path === "/" ? "" : path}/${missingProperty}` : path };
  }
  const path = isConsistentDelegation(parsed.value.delegation) ? repeatedFindingPath(parsed.value) : "/delegation";
  return path ? { kind: "invalid", path } : { kind: "ok", snapshot: parsed.value };
}

function repeatedFindingPath({ pipelines }: StatusSnapshot): string | null {
  for (const [p, { findings }] of pipelines.entries()) {
    const seen = new Set<string>();
    for (const [i, { caseId, id }] of findings.entries()) {
      const key = JSON.stringify([caseId, id]);
      if (seen.has(key)) return `/pipelines/${p}/findings/${i}`;
      seen.add(key);
    }
  }
  return null;
}

function isConsistentDelegation({ presence, route, activeLease: lease }: StatusSnapshot["delegation"]): boolean {
  return isValidDelegationRouteState(presence, route, lease !== null) &&
    (lease === null || (lease.usedDecisions <= lease.maxDecisions && Number.isFinite(Date.parse(lease.expiresAt)) && (lease.scopeType === "global" || Boolean(lease.repo))));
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
