import { existsSync, statSync } from "node:fs";
import { loadPolicy, type PolicyLoadResult } from "../../adapters/fs/policy.js";
import { getSharedTranscriptTokenResolver } from "../../adapters/fs/session-tokens.js";
import { inspectCheckoutRoots } from "../../adapters/git/index.js";
import type { SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import { normalizeWorktreePathKey } from "../../kernel/path-key.js";
import { buildPipelines } from "../../kernel/pipeline/build.js";
import { COMPACT_MAX_PIPELINES, compactWorktreePipelines, selectCompactPipelines } from "../../kernel/pipeline/compact.js";
import type { PipelineCaseInput } from "../../kernel/pipeline/types.js";
import { readPolicyLayer, resolvePolicyPath } from "../config.js";
import { delegationScope } from "../delegation/scope.js";
import { readForwardedDelegation, syncAndResolveDelegationSync } from "../delegation/state.js";
import type { RuntimeContext } from "../runtime.js";
import { locateProject, projectScope, type LocatedProject } from "./locate.js";
import { buildStatusRows, type CaseEntry } from "./rows.js";
import { matchesReportProjectScope } from "./same-project.js";
import { buildStatusSnapshot, oncePerFolder } from "./snapshot.js";
import { readWorktreeDiff } from "./worktree-diff.js";

export interface StatusQuery {
  /** The folder that the caller names, as a full path. Without it the current folder counts, if it is in a repository. */
  readonly dir?: string | undefined; readonly includeAll: boolean; readonly includePolicy: boolean;
  /** For the panel, which reads the status often and from other hosts. */
  readonly compact: boolean;
  /** Only the text is shown, so the slow parts that it does not contain are left out. */
  readonly isTextOnly: boolean;
  /** Another host asks through a connection that may only read, so nothing is written to the ledger. */
  readonly isForwarded: boolean;
}
export type StatusReport = Extract<ReturnType<typeof readStatus>, { readonly kind: "status" }>;

type CheckoutRoots = (worktreePath: string) => ReturnType<typeof inspectCheckoutRoots>;
const envOf = ({ env }: RuntimeContext): { readonly env?: NodeJS.ProcessEnv } => (env ? { env } : {});

export function readStatus(store: SqliteV1Store, query: StatusQuery, ctx: RuntimeContext) {
  const { dir, includeAll, compact, isTextOnly } = query, project = tryLocate(dir ?? ctx.cwd, dir !== undefined), unresolved = !project && dir ? `Cannot resolve repository at "${dir}".` : null;
  if (unresolved && !includeAll) return { kind: "refused", message: unresolved } as const;
  const repoRoot = project?.repoRoot ?? null, repo = includeAll ? null : project?.repo ?? null, history = store.readStatusHistory(repo), rootsOf = oncePerFolder(inspectCheckoutRoots), primaryOf = (path: string) => rootsOf(path).effectivePrimary;
  const rows = readRows(history, query, ctx, repoRoot, rootsOf), policies = readPolicies(repoRoot ?? (dir ? null : history[0]?.c.worktreePath ?? null), query, ctx), worktreeDiff = repoRoot ? readWorktreeDiff(repoRoot) : null;
  const snapshot = buildStatusSnapshot(store, {
    pipelineInputs: isTextOnly ? [] : rows.pipelineInputs, delegation: readDelegation(store, policies.policy, project, query, ctx), liveCheckouts: repoRoot ? [repoRoot] : [], resolveEffectivePrimary: primaryOf, rubrics: policies.rubrics,
  });
  return {
    kind: "status", repo, repoRoot, verifiedOriginRepo: project?.verifiedOrigin ? project.repo : null, reviewers: rows.reviewers, oracles: rows.oracles, worktreeDiff,
    snapshot: { ...snapshot, pipelines: compact ? compactWorktreePipelines(snapshot.pipelines, { activeRepoRoot: repoRoot }) : snapshot.pipelines, projectReports: project && !includeAll ? ownReports(snapshot.projectReports, project, primaryOf) : snapshot.projectReports },
    policies: policies.shown, warnings: listWarnings(unresolved, repoRoot !== null && !worktreeDiff),
  } as const;
}

const listWarnings = (unresolved: string | null, isDiffUnknown: boolean): readonly string[] =>
  [...(unresolved ? [`${unresolved} Showing all repositories without a selected repository.`] : []), ...(isDiffUnknown ? ["Cannot compute worktree changes. Check Git and the default branch."] : [])];

/** `root` null leaves the repository's layer out. */
function readPolicies(root: string | null, { includePolicy }: StatusQuery, ctx: RuntimeContext) {
  const loaded = loadPolicy(root ?? ctx.cwd, { ...envOf(ctx), ...(root ? {} : { repoPolicyOverride: null }) }), policy = loaded.ok ? loaded.policy : null;
  if (!includePolicy) return { policy, rubrics: undefined, shown: null };
  return { policy, rubrics: { repoRoot: root, repoMode: root ? "worktree" : "none", ...envOf(ctx) } as const, shown: { effective: describePolicy(loaded), global: describeGlobalLayer(root, ctx) } };
}

const readDelegation = (store: SqliteV1Store, policy: OwlGatePolicy | null, project: LocatedProject | null, { isForwarded }: StatusQuery, ctx: RuntimeContext) => {
  const { repo, slug } = delegationScope(project?.repoRoot, project?.repo ?? null);
  return isForwarded ? readForwardedDelegation(store, policy, repo, slug) : syncAndResolveDelegationSync({ store, policy, repo, slug, ...envOf(ctx) });
};

function tryLocate(dir: string, isNamed: boolean): LocatedProject | null {
  try { return isNamed && !statSync(dir).isDirectory() ? null : locateProject(dir); } catch { return null; }
}

function readRows(history: readonly CaseEntry[], { compact, isTextOnly }: StatusQuery, { env }: RuntimeContext, repoRoot: string | null, rootsOf: CheckoutRoots) {
  const transcripts = getSharedTranscriptTokenResolver(env?.["HOME"] || env?.["USERPROFILE"] || undefined, env), keyOf = ({ c }: CaseEntry) => normalizeWorktreePathKey(c.worktreePath), linkedPrimary = (path: string) => rootsOf(path).linkedPrimary;
  if (isTextOnly) return buildStatusRows(history, null, () => null);
  if (!compact || new Set(history.map(keyOf)).size <= COMPACT_MAX_PIPELINES) return buildStatusRows(history, transcripts, linkedPrimary);
  // Most of these worktrees will be left out, so the transcripts are read only for the ones that stay.
  const draft = buildStatusRows(history, null, linkedPrimary), kept = new Set(selectKept(draft.pipelineInputs, repoRoot));
  return { ...draft, pipelineInputs: buildStatusRows(history.filter((entry) => kept.has(keyOf(entry))), transcripts, linkedPrimary).pipelineInputs };
}
const selectKept = (inputs: readonly PipelineCaseInput[], activeRepoRoot: string | null): readonly string[] =>
  selectCompactPipelines(buildPipelines(inputs, Date.now()), { activeRepoRoot }).map((p) => normalizeWorktreePathKey(p.worktreePath));

function ownReports<T extends { readonly repo: string; readonly worktreePath: string }>(reports: readonly T[], project: LocatedProject, resolveEffectivePrimary: (path: string) => string | null): readonly T[] {
  const scope = projectScope(project, resolveEffectivePrimary(project.repoRoot) ?? project.repoRoot);
  return reports.filter((r) => matchesReportProjectScope(r, scope, { resolveEffectivePrimary, pathExists: existsSync }));
}

function describePolicy(loaded: PolicyLoadResult): Record<string, unknown> {
  if (!loaded.ok) return { ok: false, source: loaded.source, path: loaded.path, error: loaded.error };
  const { source, path, layers, fieldSources, rubricFieldSources, hashes, warnings, policy } = loaded;
  return { ok: true, source, path, layers, fieldSources, rubricFieldSources, hashes, ...(warnings.length > 0 ? { warnings } : {}), policy };
}

/** The owner's own layer, which the panel can edit. */
function describeGlobalLayer(repoRoot: string | null, { env }: RuntimeContext): Record<string, unknown> | null {
  const path = resolvePolicyPath(null, env), about = { scope: "global", path };
  if (!path) return null;
  const read = readPolicyLayer(path, "global", repoRoot, env);
  return "error" in read ? { ok: false, ...about, exists: true, hashes: read.hashes, error: read.error } : { ok: true, ...about, ...read };
}
