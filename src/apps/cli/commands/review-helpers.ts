import { pinInterruptedReview, readInterruptedReview, type ReviewRecovery } from "./review-recovery.js";
import type { ReviewTiming } from "./review-timing.js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OWLGATE_REVIEW_CONTEXT, resolveRepoForgePort } from "../../../adapters/forge/status-port.js";
import { withProjectScope, type ProjectScope } from "../../shared/project-scope.js";
import type { ReviewerFinding } from "../../../contracts/index.js";
import { resolvePackagedAsset } from "../../../adapters/fs/package-asset.js";
import {
  MODEL_CATALOG_FALLBACK_MAX_AGE_MS, readModelCatalogCache, writeModelCatalogCache, type CachedAgentCatalog,
} from "../../../adapters/fs/model-catalog-cache.js";
import { normalizeWorktreePath } from "../../../adapters/fs/path.js";
import {
  loadPolicy, parsePolicyOverlayFile,
} from "../../../adapters/fs/policy.js";
import { findRedundantRepoOverrides } from "../../../adapters/fs/policy-writer.js";
import { readAntigravityActiveModel } from "../../../adapters/fs/antigravity-model.js";
import { LocalTranscriptTokenResolver } from "../../../adapters/fs/session-tokens.js";
import {
  parseNumstatZ, parseRepoSlugFromUrl, resolveCurrentBranch,
  resolveHeadSha, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot, runGitRaw,
} from "../../../adapters/git/index.js";
import { deriveRetryRequestUUID, listOrcaWorktreeAgents, OrcaCliPort } from "../../../adapters/orca-cli/index.js";
import { defaultV1DbPath, resolveV1StateDir, SqliteV1Store, type RecoveredInterruptedRound } from "../../../adapters/sqlite/store.js";
import { decodeRoundOutcome } from "../../../kernel/round-outcome.js";
import { canFallbackToCachedCatalog, classifyCatalogProbeError, formatCatalogFailureShort } from "../../../kernel/model-catalog.js";
import { isSupportedGateAgent } from "../../../kernel/model-family.js";
import {
  formatOrcaSessionHandle, isOrcaSessionHandle, matchesOrcaSessionAgent, parseOrcaSessionHandle,
} from "../../../kernel/orca-handle.js";
import { inferAuthorFamily, type AvailableModel, type ChangedFileStat, type ModelPick } from "../../../kernel/policy.js";
import { resolveModelQuotaFromSnapshots } from "../../../kernel/quota.js";
import type { CommitStatusState, ForgeKind, ForgePort } from "../../../ports/forge.js";
import type { OrcaModelListOutcome, OrcaPort, OrcaWorkerReadResult, OrcaWorkerStartRequest, OrcaWorkerStartResult, OrcaWorktreeAgent } from "../../../ports/orca.js";
import type { CaseRecord, FindingRecord, RoundRecord, RoundTrigger } from "../../../ports/store.js";
import type { CliRuntimeContext } from "../context.js";

import { waitingProgress } from "./review-output.js";
export {
  collectRangeChangedFiles, collectRangeSurvivingPaths, loadPolicyForRef, readGitFileAtRef,
  resolvePolicyDiffForRange, resolvePolicyForRef, resolvePreviewPolicyDiff, resolveReviewBaseDetails,
  type ResolvedReviewBase,
} from "../../shared/git-policy-ref.js";
export { parseNumstatZ };

export function withV1Store<T>(dbPathOrCtx: string | CliRuntimeContext, fn: (store: SqliteV1Store) => T): T {
  const store = new SqliteV1Store(typeof dbPathOrCtx === "string" ? dbPathOrCtx : (dbPathOrCtx.v1DbPath ?? defaultV1DbPath()));
  try { return fn(store); } finally { store.close(); }
}

const buildRepoContext = (repoRoot: string) => ({
  repoRoot, worktreePath: normalizeWorktreePath(repoRoot),
  repo: parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot)),
  branch: resolveCurrentBranch(repoRoot),
});
export const resolveRepoContext = (dir: string) => buildRepoContext(resolveRepoRoot(dir));
export const notAGitRepoMessage = (dir: string): string =>
  `Not a Git repository (or any parent directory): "${dir}". Run inside a Git checkout or pass \`--repo-root <dir>\`.`;

export function tryResolveRepoRoot(dir: string): { readonly ok: true; readonly repoRoot: string } | { readonly ok: false; readonly message: string } {
  try { return { ok: true, repoRoot: resolveRepoRoot(dir) }; }
  catch { return { ok: false, message: notAGitRepoMessage(dir) }; }
}

export function tryResolveRepoContext(dir: string):
  | ({ readonly ok: true } & ReturnType<typeof buildRepoContext>)
  | { readonly ok: false; readonly message: string } {
  const root = tryResolveRepoRoot(dir);
  return root.ok ? { ok: true, ...buildRepoContext(root.repoRoot) } : root;
}

export function parseTimeoutFlag(raw: string | boolean | undefined): { readonly ok: true; readonly minutes: number | undefined } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, minutes: undefined };
  if (typeof raw !== "string") return { ok: false, message: "Flag --timeout requires a positive number of minutes." };
  const trimmed = raw.trim();
  const n = trimmed && /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return { ok: false, message: `Invalid --timeout "${raw}" (expected a positive number of minutes).` };
  return { ok: true, minutes: n };
}

export function countFileLines(filePath: string): number {
  try {
    const buf = readFileSync(filePath);
    if (buf.length === 0) return 0;
    let count = 1;
    for (let i = 0; i < buf.length; i++) { if (buf[i] === 0) return 0; if (buf[i] === 0x0a) count += 1; }
    return buf[buf.length - 1] === 0x0a ? count - 1 : count;
  } catch { return 0; }
}

export function collectDirtyFileStats(repoRoot: string): readonly ChangedFileStat[] {
  const byPath = new Map<string, { added: number; deleted: number }>();
  let tracked = "";
  try { tracked = runGitRaw(repoRoot, ["diff", "-z", "--numstat", "HEAD"]); }
  catch { try { tracked = runGitRaw(repoRoot, ["diff", "-z", "--numstat", "--cached"]); } catch {} }
  for (const s of parseNumstatZ(tracked)) {
    const prev = byPath.get(s.path);
    byPath.set(s.path, { added: (prev?.added ?? 0) + s.added, deleted: (prev?.deleted ?? 0) + s.deleted });
  }
  try {
    for (const rel of runGitRaw(repoRoot, ["ls-files", "-z", "--others", "--exclude-standard"]).split("\0").filter(Boolean)) {
      if (!byPath.has(rel)) byPath.set(rel, { added: countFileLines(join(repoRoot, rel)), deleted: 0 });
    }
  } catch {}
  return [...byPath.entries()].map(([path, s]) => ({ path, added: s.added, deleted: s.deleted }));
}

export function collectDirtySurvivingPaths(repoRoot: string): readonly string[] {
  const out = new Set<string>();
  let tracked = "";
  try { tracked = runGitRaw(repoRoot, ["diff", "-z", "--name-only", "--diff-filter=ACMRT", "HEAD"]); }
  catch { try { tracked = runGitRaw(repoRoot, ["diff", "-z", "--name-only", "--diff-filter=ACMRT", "--cached"]); } catch {} }
  for (const rel of tracked.split("\0").filter(Boolean)) out.add(rel);
  try {
    for (const rel of runGitRaw(repoRoot, ["ls-files", "-z", "--others", "--exclude-standard"]).split("\0").filter(Boolean)) {
      out.add(rel);
    }
  } catch {}
  return [...out];
}

export interface ForgeStatusWriteSummary { readonly written: boolean; readonly kind: ForgeKind; readonly state: CommitStatusState; readonly message?: string; }

export async function resolveForgeSafe(ctx: CliRuntimeContext, repoRoot: string): Promise<ForgePort> {
  if (ctx.forge) return ctx.forge;
  try { return (await resolveRepoForgePort(repoRoot, undefined, { cacheDir: resolveV1StateDir(ctx) })).forge; }
  catch {
    return {
      kind: "generic-git", setCommitStatus: async () => ({ ok: false, message: "forge unavailable" }),
      getPullRequest: async () => null,
    };
  }
}

export async function writeCommitStatusSafe(forge: ForgePort, sha: string, state: CommitStatusState, description: string): Promise<ForgeStatusWriteSummary> {
  try {
    const res = await forge.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state, description });
    return { written: res.ok, kind: forge.kind, state, ...(res.message ? { message: res.message } : {}) };
  } catch (err) {
    return { written: false, kind: forge.kind, state, message: err instanceof Error ? err.message : String(err) };
  }
}

export function makeCaseRecord(
  p: Pick<CaseRecord, "caseId" | "role" | "kind" | "repo" | "branch" | "worktreePath" | "status" | "round"> &
    Partial<Omit<CaseRecord, "caseId" | "role" | "kind" | "repo" | "branch" | "worktreePath" | "status" | "round">>,
): CaseRecord {
  const now = p.updatedAt ?? new Date().toISOString();
  return {
    caseId: p.caseId, role: p.role, kind: p.kind, repo: p.repo, branch: p.branch, worktreePath: p.worktreePath,
    status: p.status, round: p.round, baseSha: p.baseSha ?? null, lastReviewedSha: p.lastReviewedSha ?? null,
    planPath: p.planPath ?? null, planHash: p.planHash ?? null, createdAt: p.createdAt ?? now, updatedAt: now,
  };
}

export function makeRoundRecord(
  p: Pick<RoundRecord, "caseId" | "round" | "trigger" | "reason" | "startedAt"> &
    Partial<Omit<RoundRecord, "caseId" | "round" | "trigger" | "reason" | "startedAt">>,
): RoundRecord {
  return {
    caseId: p.caseId, round: p.round, headSha: p.headSha ?? null, trigger: p.trigger, ruleIndex: p.ruleIndex ?? null,
    reason: p.reason, agent: p.agent ?? null, model: p.model ?? null, effort: p.effort ?? null, family: p.family ?? null,
    cliVersion: p.cliVersion ?? null, promptHash: p.promptHash ?? null, orcaRunId: p.orcaRunId ?? null,
    orcaTaskId: p.orcaTaskId ?? null, orcaDispatchId: p.orcaDispatchId ?? null, terminalHandle: p.terminalHandle ?? null,
    sessionId: p.sessionId ?? null, result: p.result ?? null, startedAt: p.startedAt, endedAt: p.endedAt ?? null,
  };
}

/**
 * True when HEAD moved or the worktree has changes. `headOnly` skips the `git status` scan
 * (the expensive part) and only compares HEAD, which is a cheap file read on the fast path.
 */
export function isWorktreeTampered(repoRoot: string, expectedHeadSha: string, opts: { readonly headOnly?: boolean } = {}): boolean {
  try {
    if (resolveHeadSha(repoRoot) !== expectedHeadSha) return true;
    return !opts.headOnly && runGitRaw(repoRoot, ["--no-optional-locks", "status", "--porcelain"]).trim().length > 0;
  } catch { return true; }
}


export const loadPromptTemplate = (repoRoot: string, fileName: string, fallback: string, scope?: ProjectScope): string => {
  const packaged = resolvePackagedAsset("prompts", fileName);
  const template = packaged && existsSync(packaged) ? readFileSync(packaged, "utf8") : fallback;
  return ["oracle-plan.md", "oracle-decide.md", "reviewer.md"].includes(fileName) ? withProjectScope(repoRoot, template, scope) : template;
};
export function resolveApprovedPlanPath(stateDir: string, plan: CaseRecord): string | null {
  if (!plan.planPath) return null;
  if (!plan.planHash || !/^[a-f0-9]{64}$/.test(plan.planHash)) return plan.planPath;
  const paths = plan.kind === "plan"
    ? [join(stateDir, "cases", plan.caseId, `round-${plan.round}`, "plan-snapshot.md"), plan.planPath]
    : [plan.planPath];
  for (const path of paths) {
    try {
      if (createHash("sha256").update(readFileSync(path)).digest("hex") === plan.planHash) return path;
    } catch {}
  }
  throw new Error(`Approved plan unavailable or changed for ${plan.caseId}. Run owlgate oracle plan again with --force.`);
}

export const hashPromptTemplate = (template: string): string => createHash("sha256").update(template).digest("hex").slice(0, 12);
export const loadReviewerPromptTemplate = (repoRoot: string, scope?: ProjectScope): string =>
  loadPromptTemplate(repoRoot, "reviewer.md", "# OwlGate Reviewer\nInspect base..head without modifying repository files, write JSON conclusion, then send worker_done without stating a verdict.", scope);

const FAKE_OPTIONAL_ORCA_METHODS = new Set(["workerSucceeded", "checkMessages", "listModelsDetailed", "workerKeepOpen", "workerRelease", "workerStop", "listRateLimits", "renameTerminal", "getWorktreeInfo", "setWorktreeDisplay"]);

export function resolveOrcaPort(ctx: CliRuntimeContext, repoRoot: string): { readonly orca: OrcaPort; readonly isFake: boolean } {
  const fallback = new OrcaCliPort({ defaultCwd: repoRoot });
  if (!ctx.orca) return { orca: fallback, isFake: false };
  const partial = ctx.orca as Record<string, unknown>;
  return {
    isFake: true,
    orca: new Proxy(fallback, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && typeof partial[prop] === "function") return (partial[prop] as (...a: unknown[]) => unknown).bind(partial);
        if (typeof prop === "string" && FAKE_OPTIONAL_ORCA_METHODS.has(prop)) return undefined;
        const val = Reflect.get(target, prop, receiver);
        return typeof val === "function" ? val.bind(target) : val;
      },
    }),
  };
}

export interface ModelDiscoveryResult {
  readonly available: readonly AvailableModel[];
  readonly unavailableAgents: Readonly<Record<string, string>>;
  readonly cachedFallbackAgents: Readonly<Record<string, string>>;
}

export function resolveModelCatalogStateDir(ctx: CliRuntimeContext): string | undefined {
  if (!ctx.orca) return resolveV1StateDir(ctx);
  if (ctx.stateDir || ctx.env?.["OWLGATE_STATE_DIR"]?.trim()) return resolveV1StateDir(ctx);
  const db = ctx.v1DbPath?.trim();
  return db && db !== ":memory:" && db !== ctx.env?.["OWLGATE_V1_DB_PATH"]?.trim() ? resolveV1StateDir(ctx) : undefined;
}

export async function discoverAvailableModels(
  orca: Pick<OrcaPort, "listInstalledAgents" | "listModels" | "listModelsDetailed" | "listRateLimits">,
  opts?: { readonly stateDir?: string | undefined; readonly nowMs?: number; readonly supportedOnly?: boolean },
): Promise<ModelDiscoveryResult> {
  const nowMs = opts?.nowMs ?? Date.now();
  const [rawAgents, quotas] = await Promise.all([
    orca.listInstalledAgents(),
    orca.listRateLimits ? orca.listRateLimits().catch(() => []) : Promise.resolve([]),
  ]);
  const agents = opts?.supportedOnly
    ? rawAgents.filter((a) => isSupportedGateAgent(a.id.trim().toLowerCase()))
    : rawAgents;
  const cachedByAgent = opts?.stateDir ? readModelCatalogCache(opts.stateDir) : {};
  const nextCache: Record<string, CachedAgentCatalog> = { ...cachedByAgent };
  let cacheDirty = false;
  const probeAgent = async (agentId: string): Promise<OrcaModelListOutcome> => {
    if (orca.listModelsDetailed) {
      try { return await orca.listModelsDetailed(agentId); }
      catch (err) { return { ok: false, models: [], errorMessage: err instanceof Error ? err.message : String(err) }; }
    }
    try { return { ok: true, models: await orca.listModels(agentId) }; }
    catch (err) { return { ok: false, models: [], errorMessage: err instanceof Error ? err.message : String(err) }; }
  };
  const outcomes = await Promise.all(agents.map(async (a) => ({ agent: a.id, outcome: await probeAgent(a.id) })));
  const available: AvailableModel[] = [];
  const unavailableAgents: Record<string, string> = {};
  const cachedFallbackAgents: Record<string, string> = {};
  const installedNorm = new Set(agents.map((a) => a.id.trim().toLowerCase()).filter(Boolean));
  for (const { agent, outcome } of outcomes) {
    const normAgent = agent.trim().toLowerCase();
    if (outcome.ok) {
      if (outcome.models.length > 0) {
        nextCache[normAgent] = { atMs: nowMs, models: outcome.models };
        cacheDirty = true;
      } else if (normAgent in nextCache) {
        delete nextCache[normAgent];
        cacheDirty = true;
      }
      for (const m of outcome.models) {
        const quota = resolveModelQuotaFromSnapshots(m.agent, m.model, m.family, quotas, nowMs);
        available.push({ agent: m.agent, model: m.model, family: m.family, ...(quota ? { quota } : {}) });
      }
      continue;
    }
    const rawErr = outcome.errorMessage?.trim() || "model discovery failed";
    const shortErr = formatCatalogFailureShort(rawErr, agent);
    const cachedEntry = cachedByAgent[normAgent];
    const cacheFresh = Boolean(
      cachedEntry && cachedEntry.models.length > 0 && nowMs - cachedEntry.atMs <= MODEL_CATALOG_FALLBACK_MAX_AGE_MS,
    );
    if (canFallbackToCachedCatalog(rawErr) && cacheFresh && cachedEntry) {
      cachedFallbackAgents[normAgent] = shortErr;
      for (const m of cachedEntry.models) {
        const quota = resolveModelQuotaFromSnapshots(m.agent, m.model, m.family, quotas, nowMs);
        available.push({ agent: m.agent, model: m.model, family: m.family, ...(quota ? { quota } : {}), catalogFallbackReason: shortErr });
      }
    } else {
      if (classifyCatalogProbeError(rawErr) === "cli_missing" && normAgent in nextCache) {
        delete nextCache[normAgent];
        cacheDirty = true;
      }
      unavailableAgents[normAgent] = shortErr;
    }
  }
  if (installedNorm.size > 0) {
    for (const key of Object.keys(nextCache)) {
      if (!installedNorm.has(key)) { delete nextCache[key]; cacheDirty = true; }
    }
  }
  if (opts?.stateDir && cacheDirty) writeModelCatalogCache(opts.stateDir, nextCache, nowMs);
  return { available, unavailableAgents, cachedFallbackAgents };
}

export async function listAvailableModels(
  orca: Pick<OrcaPort, "listInstalledAgents" | "listModels" | "listModelsDetailed" | "listRateLimits">,
  opts?: { readonly stateDir?: string | undefined; readonly nowMs?: number; readonly supportedOnly?: boolean },
): Promise<AvailableModel[]> {
  return [...(await discoverAvailableModels(orca, opts)).available];
}

export async function discoverAvailableModelsFromCtx(ctx: CliRuntimeContext): Promise<ModelDiscoveryResult> {
  const stateDir = resolveModelCatalogStateDir(ctx);
  try {
    if (ctx.orca?.listInstalledAgents && (ctx.orca?.listModels || ctx.orca?.listModelsDetailed)) {
      return await discoverAvailableModels({
        listInstalledAgents: ctx.orca.listInstalledAgents.bind(ctx.orca),
        listModels: ctx.orca.listModels
          ? ctx.orca.listModels.bind(ctx.orca)
          : async (a, e) => (await ctx.orca!.listModelsDetailed!(a, e)).models,
        ...(ctx.orca.listModelsDetailed ? { listModelsDetailed: ctx.orca.listModelsDetailed.bind(ctx.orca) } : {}),
        ...(ctx.orca.listRateLimits ? { listRateLimits: ctx.orca.listRateLimits.bind(ctx.orca) } : {}),
      }, { stateDir });
    }
    return await discoverAvailableModels(new OrcaCliPort({ defaultCwd: ctx.cwd }), { stateDir, supportedOnly: true });
  } catch {
    return { available: [], unavailableAgents: {}, cachedFallbackAgents: {} };
  }
}

export async function resolveAvailableModelsFromCtx(ctx: CliRuntimeContext): Promise<AvailableModel[]> {
  return [...(await discoverAvailableModelsFromCtx(ctx)).available];
}

export function detectRedundantRepoKeys(
  repoRoot: string, layers: { readonly global?: string | null | undefined; readonly repo?: string | null | undefined }, env?: NodeJS.ProcessEnv,
): string[] {
  if (!layers.repo) return [];
  const repoOverlay = parsePolicyOverlayFile(layers.repo, "repo");
  const lower = loadPolicy(repoRoot, { ...(env ? { env } : {}), globalPolicyPath: layers.global ?? null, repoPolicyOverride: null });
  return repoOverlay.ok && lower.ok ? findRedundantRepoOverrides(repoOverlay.overlay, lower.policy) : [];
}

export const countDecidedArbitrations = (store: SqliteV1Store, repo: string, reviewCaseId: string): number =>
  store.listCases({ role: "oracle", kind: "arbitrate", repo }).filter((c) => c.planPath === reviewCaseId && c.status === "decided").length;

// A retained terminal can belong to the user or to another dispatch. Never close it by handle.
const HANDLED_RELEASE_STATES = new Set(["released", "already_released", "release_pending", "retained"]);
const uniqueNonEmptyIds = (ids: readonly string[]): string[] => [...new Set(ids.map((s) => s.trim()).filter(Boolean))];

export function collectTerminalDispatchIds(store: SqliteV1Store, caseId: string, terminalHandle: string, extraDispatchIds: readonly string[] = []): readonly string[] {
  const extraSet = new Set(uniqueNonEmptyIds(extraDispatchIds));
  const prior = store.listRounds(caseId).filter((r) => r.terminalHandle === terminalHandle && r.orcaDispatchId && !extraSet.has(r.orcaDispatchId.trim())).map((r) => r.orcaDispatchId!);
  return uniqueNonEmptyIds([...prior, ...extraDispatchIds]);
}

export async function teardownWorker(
  orca: OrcaPort,
  input: { readonly dispatchIds: readonly string[]; readonly activeDispatchId?: string; readonly terminalHandle: string; readonly settled: boolean },
): Promise<void> {
  const ids = uniqueNonEmptyIds([...input.dispatchIds, ...(input.activeDispatchId ? [input.activeDispatchId] : [])]);
  const releaseSettled = async (): Promise<boolean> => {
    if (!orca.workerRelease || ids.length === 0) return false;
    let handled = false;
    for (const dispatchId of ids) {
      const res = await orca.workerRelease({ dispatchId }).catch(() => null);
      if (res?.ok && res.state && HANDLED_RELEASE_STATES.has(res.state)) handled = true;
    }
    return handled;
  };
  if (input.settled) {
    if (await releaseSettled()) return;
    if (!isOrcaSessionHandle(input.terminalHandle)) await orca.closeTerminal(input.terminalHandle, { tab: true }).catch(() => {});
    return;
  }
  const stopDispatchId = input.activeDispatchId?.trim() || ids[ids.length - 1];
  if (orca.workerStop && stopDispatchId) {
    const stop = await orca.workerStop({ dispatchId: stopDispatchId }).catch(() => null);
    if (stop?.processAction === "closed_agent_terminal" || (stop?.alreadySettled === true && (await releaseSettled()))) return;
  } else if (!orca.workerStop && (await releaseSettled())) return;
  if (!isOrcaSessionHandle(input.terminalHandle)) await orca.closeTerminal(input.terminalHandle, { tab: true }).catch(() => {});
}

export async function teardownAndDrainWorker(
  orca: OrcaPort,
  input: {
    readonly dispatchIds: readonly string[]; readonly activeDispatchId?: string; readonly terminalHandle: string;
    readonly settled: boolean; readonly runId: string | undefined; readonly fromTerminal: string | undefined;
    readonly ownedDispatchIds: readonly string[]; readonly pollIntervalMs: number;
  },
): Promise<void> {
  await teardownWorker(orca, {
    dispatchIds: input.dispatchIds, ...(input.activeDispatchId ? { activeDispatchId: input.activeDispatchId } : {}),
    terminalHandle: input.terminalHandle, settled: input.settled,
  });
  if (!input.settled) {
    await drainOwnedRunInbox(orca, {
      runId: input.runId, fromTerminal: input.fromTerminal, ownedDispatchIds: new Set(input.ownedDispatchIds),
      repeekDelayMs: Math.min(300, Math.max(input.pollIntervalMs, 10)),
    });
  }
}

const RECOVERED_ORPHAN_STOP_TIMEOUT_MS = 3_000;

async function withBoundedTimeout(task: Promise<unknown>, timeoutMs: number): Promise<void> {
  if (timeoutMs <= 0) { await task.catch(() => {}); return; }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      task.catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function stopRecoveredInterruptedWorkers(
  orca: Pick<OrcaPort, "workerStop" | "workerRelease">,
  recovered: readonly RecoveredInterruptedRound[],
  timeoutMs = RECOVERED_ORPHAN_STOP_TIMEOUT_MS,
): Promise<void> {
  const dispatchIds = [...new Set(recovered.map((r) => r.orcaDispatchId?.trim() ?? "").filter(Boolean))];
  if (dispatchIds.length === 0) return;
  await Promise.allSettled(dispatchIds.map(async (dispatchId) => {
    if (orca.workerStop) await withBoundedTimeout(orca.workerStop({ dispatchId }), timeoutMs);
    if (orca.workerRelease) await withBoundedTimeout(orca.workerRelease({ dispatchId }), timeoutMs);
  }));
}

export async function closeCaseTerminals(store: SqliteV1Store, orca: OrcaPort, caseId: string, extraDispatchIds: readonly string[] = []): Promise<void> {
  const byHandle = new Map<string, RoundRecord[]>();
  let lastHandle: string | undefined;
  for (const r of store.listRounds(caseId)) {
    if (!r.terminalHandle) continue;
    lastHandle = r.terminalHandle;
    const list = byHandle.get(r.terminalHandle);
    if (list) list.push(r);
    else byHandle.set(r.terminalHandle, [r]);
  }
  for (const [handle, rounds] of byHandle) {
    const settled = rounds.every((r) => r.endedAt)
      && !rounds.some((r) => decodeRoundOutcome(r.result)?.attention === "reviewer_question");
    await teardownWorker(orca, {
      dispatchIds: collectTerminalDispatchIds(store, caseId, handle, handle === lastHandle ? extraDispatchIds : []),
      terminalHandle: handle, settled,
    });
  }
}

const CLOSED_WORKER_STATES = new Set(["closed", "stopped", "exited", "released"]);

export async function isWorkerHandleAlive(
  orca: Pick<OrcaPort, "showTerminal" | "listAgents"> & Partial<Pick<OrcaPort, "workerRead">>,
  handle: string,
): Promise<boolean> {
  const sessionId = parseOrcaSessionHandle(handle);
  if (sessionId) {
    const agents = await orca.listAgents("current").catch(() => []);
    const matched = agents.find((a) => matchesOrcaSessionAgent(a, sessionId));
    return Boolean(matched && !CLOSED_WORKER_STATES.has((matched.state ?? "").trim().toLowerCase()));
  }
  return ((await orca.showTerminal(handle).catch(() => null))?.status ?? "closed") !== "closed";
}

export async function waitForTerminalTurnIdle(
  orca: OrcaPort,
  input: { readonly terminalHandle: string; readonly maxWaitMs: number; readonly pollIntervalMs: number; readonly repoRoot: string; readonly headSha: string | null; readonly checkTamper: boolean },
): Promise<"idle" | "tampered"> {
  const sessionId = parseOrcaSessionHandle(input.terminalHandle);
  let worktree = "current", paneKey: string | undefined;
  if (!sessionId) {
    const info = await orca.showTerminal(input.terminalHandle).catch(() => null);
    if (!info || info.status === "closed" || !info.paneKey) return "idle";
    worktree = info.worktreeId ?? "current";
    paneKey = info.paneKey;
  }
  const deadline = Date.now() + Math.max(0, input.maxWaitMs), stepMs = Math.max(1, Math.min(input.pollIntervalMs, 500));
  while (true) {
    if (input.checkTamper && input.headSha && isWorktreeTampered(input.repoRoot, input.headSha)) return "tampered";
    const agents = await orca.listAgents(worktree).catch(() => []);
    const matched = sessionId
      ? agents.find((a) => matchesOrcaSessionAgent(a, sessionId))
      : agents.find((a) => a.paneKey === paneKey);
    const remaining = deadline - Date.now();
    if (!matched || matched.state !== "working" || remaining <= 0) return "idle";
    await new Promise<void>((r) => setTimeout(r, Math.min(stepMs, remaining)));
  }
}

/** Orca reminds the caller two seconds or more after the mail arrives. The rest of that time is for the collecting command (ADR 0013). */
const MAX_CHECK_BEFORE_COLLECT_MS = 1_300;

export async function drainOwnedRunInbox(
  orca: OrcaPort,
  input: { readonly runId: string | undefined; readonly fromTerminal: string | undefined; readonly ownedDispatchIds: ReadonlySet<string>; readonly repeekDelayMs?: number; readonly onForeignConsumed?: (messageIds: readonly string[], runId: string) => void },
): Promise<number> {
  if (!orca.checkMessages || !input.runId || !input.fromTerminal || input.ownedDispatchIds.size === 0) return 0;
  const { runId, fromTerminal: terminal } = input;
  const isOwned = (m: { readonly type: string; readonly dispatchId?: string }) => Boolean(m.dispatchId && input.ownedDispatchIds.has(m.dispatchId)) && m.type !== "question";
  const drainPass = async (): Promise<number> => {
    let count = 0;
    for (let b = 0; b < 10; b++) {
      const started = Date.now();
      const peek = await orca.checkMessages!({ runId, terminal, peek: true });
      if (!peek.ok || peek.messages.length === 0 || !peek.messages.every(isOwned)) break;
      const timed = peek.messages.every((m) => m.deliveredAt !== undefined);
      if (timed || orca.readInbox) {
        const history = timed ? peek.messages : await orca.readInbox(`run:${runId}`);
        const undelivered = new Set(history.filter((m) => m.deliveredAt === null && isOwned(m)).map((m) => m.id));
        if (Date.now() - started >= MAX_CHECK_BEFORE_COLLECT_MS || !peek.messages.every((m) => undelivered.has(m.id))) break;
      }
      const consumed = await orca.checkMessages!({ runId, terminal, peek: false });
      if (!consumed.ok) break;
      const foreignIds = consumed.messages.filter((m) => !isOwned(m)).map((m) => m.id);
      if (foreignIds.length > 0) {
        if (input.onForeignConsumed) input.onForeignConsumed(foreignIds, runId);
        else process.stderr.write(`[owlgate] consumed non-owlgate orchestration message(s) (${foreignIds.join(", ")}) from run ${runId}; inspect with: orca orchestration inbox --terminal run:${runId} --full\n`);
      }
      // Orca may push its reminder between the delivery check and this consume (ADR 0013); tell the caller why its check is empty.
      const ownedIds = new Set(consumed.messages.filter(isOwned).map((m) => m.id));
      if (ownedIds.size > 0 && orca.readInbox) {
        const reminded = (await orca.readInbox(`run:${runId}`).catch(() => [])).filter((m) => ownedIds.has(m.id) && m.deliveredAt).map((m) => m.id);
        if (reminded.length > 0) process.stderr.write(`[owlgate] Orca already sent this terminal a reminder for reviewer mail (${reminded.join(", ")}); OwlGate collected it, so \`orca orchestration check\` may print "No messages." No action needed.\n`);
      }
      count += consumed.messages.length;
      if (consumed.messages.length === 0) break;
    }
    return count;
  };
  try {
    const first = await drainPass();
    if (first === 0 && input.repeekDelayMs && input.repeekDelayMs > 0) { await new Promise<void>((r) => setTimeout(r, input.repeekDelayMs)); return await drainPass(); }
    return first;
  } catch { return 0; }
}

export async function watchCompletion(
  orca: OrcaPort, runId: string, terminal: string, owned: ReadonlySet<string>, signal: AbortSignal, timeoutMs: number,
): Promise<void> {
  if (!orca.checkMessages || signal.aborted) return;
  const peek = await orca.checkMessages({ runId, terminal, peek: true, waitForDone: { timeoutMs, signal } });
  if (!peek.ok || signal.aborted || !peek.messages.length) return;
  if (peek.messages.every((m) => m.type === "worker_done" && m.dispatchId && owned.has(m.dispatchId))) {
    await drainOwnedRunInbox(orca, { runId, fromTerminal: terminal, ownedDispatchIds: owned });
  }
}

export const PAUSED = "owlgate dispatches are paused; run `owlgate resume`.";

export type WorkerPick = Pick<ModelPick, "agent" | "model" | "effort" | "family">;
export type SessionBase = { readonly terminalHandle: string; readonly roundRecord: RoundRecord; readonly dispatchId: string; readonly ownedDispatchIds: readonly string[]; readonly runId: string | undefined };
export type WorkerSessionResult<TConclusion> =
  | (SessionBase & { readonly ok: true; readonly recoveredFrom?: string; readonly conclusion: TConclusion; readonly sessionId: string | null })
  | { readonly ok: false; readonly kind: "dispatch_failed"; readonly errorMessage: string | undefined; readonly notes: readonly string[] }
  | { readonly ok: false; readonly kind: "budget_exhausted" }
  | { readonly ok: false; readonly kind: "paused" }
  | (SessionBase & { readonly ok: false; readonly kind: "tampered" | "timeout" })
  | (SessionBase & { readonly ok: false; readonly kind: "worker_failed"; readonly failure: string })
  | (SessionBase & { readonly ok: false; readonly kind: "question"; readonly questionBody: string })
  | (SessionBase & { readonly ok: false; readonly kind: "invalid"; readonly errors: readonly string[] });

/** The findings one conclusion adds or changes. Oracle rulings stand: overruled stays closed and upheld stays open. */
export function mergeFindings(stored: readonly FindingRecord[], caseId: string, round: number, resolvedIds: readonly string[],
  found: readonly Pick<ReviewerFinding, "id" | "severity" | "file" | "line" | "claim" | "acceptance_criteria" | "rubric_id">[]): readonly FindingRecord[] {
  const byId = new Map(stored.map((f) => [f.findingId, f])), changed = new Map<string, FindingRecord>();
  const put = (f: FindingRecord) => { byId.set(f.findingId, f); changed.set(f.findingId, f); };
  for (const id of resolvedIds) {
    const prev = byId.get(id);
    if (prev && prev.status !== "overruled") put({ ...prev, lastRound: round, status: "resolved" });
  }
  for (const f of found) {
    const prev = byId.get(f.id);
    if (prev?.status === "overruled") continue;
    put({
      caseId, findingId: f.id, firstRound: prev?.firstRound ?? round, lastRound: round,
      severity: prev?.status === "upheld" && prev.severity === "blocker" ? "blocker" : f.severity,
      file: f.file, line: f.line, claim: f.claim, acceptanceCriteria: f.acceptance_criteria ?? prev?.acceptanceCriteria ?? null,
      rubricId: f.rubric_id ?? prev?.rubricId ?? null,
      status: prev?.status === "upheld" ? "upheld" : "open", dispute: prev?.dispute ?? null, rulingReason: prev?.rulingReason ?? null,
    });
  }
  return [...changed.values()];
}

export async function runWorkerSessionLoop<TConclusion>(input: {
  readonly timing?: ReviewTiming;
  readonly recovery?: ReviewRecovery;
  readonly orca: OrcaPort; readonly startWorker: (req: OrcaWorkerStartRequest) => Promise<OrcaWorkerStartResult>; readonly store: SqliteV1Store;
  readonly repoRoot: string; readonly roundDir: string; readonly caseId: string; readonly round: number;
  readonly headSha: string | null; readonly trigger: RoundTrigger; readonly ruleIndex: number | null; readonly reason: string;
  readonly pick: WorkerPick; readonly cliVersion: string | null; readonly promptHash: string | null; readonly startedAt: string;
  readonly fromTerminal: string | undefined; readonly checkTamper: boolean; readonly timeoutMinutes: number;
  readonly deadlineMs?: number;
  readonly pollIntervalMs: number; readonly retrySeedPrefix: string;
  readonly workerTitle?: string;
  readonly workerLabel?: string;
  readonly keepOpen: boolean;
  readonly progress?: (line: string) => void;
  readonly initialTerminal?: string | null; readonly initialRunId?: string | undefined; readonly initialSessionId?: string | null;
  readonly missingConclusionError: (conclusionPath: string) => string; readonly invalidJsonError: (errMsg: string) => string;
  readonly renderSpec: (conclusionPath: string, retryErrors?: readonly string[]) => string;
  readonly validateConclusion: (parsed: unknown) => { readonly ok: true; readonly conclusion: TConclusion } | { readonly ok: false; readonly errors: readonly string[] };
  readonly canRetryInvalid: (retryCount: number, errors: readonly string[]) => boolean;
}): Promise<WorkerSessionResult<TConclusion>> {
  mkdirSync(input.roundDir, { recursive: true });
  const specPath = join(input.roundDir, "spec.md"), conclusionPath = join(input.roundDir, "conclusion.json");
  let activeTerminal = input.initialTerminal ?? null, activeRunId = input.initialRunId, sessionId = input.initialSessionId ?? null;
  let workerWorktreePath: string | null = null;
  let retryCount = 0, retryErrors: readonly string[] | undefined;
  const ownedDispatchIds: string[] = [];
  const label = input.workerLabel ?? "reviewer";
  const drain = () => drainOwnedRunInbox(input.orca, { runId: activeRunId, fromTerminal: input.fromTerminal, ownedDispatchIds: new Set(ownedDispatchIds) });

  const effectiveDeadlineMs = input.deadlineMs ?? (Date.now() + Math.round(input.timeoutMinutes * 60_000));
  let lastBase: SessionBase | null = null;
  if (input.recovery) {
    const prior = await readInterruptedReview(input.store, input.orca, input.recovery, {
      ...input.pick, headSha: input.headSha, cliVersion: input.cliVersion, promptHash: input.promptHash,
    });
    if (prior && Date.now() < effectiveDeadlineMs) {
      const checked = input.validateConclusion(prior.parsed);
      if (checked.ok) {
        input.timing?.enter("validation");
        const r = prior.source;
        input.progress?.(`Revalidating interrupted ${input.recovery.current.kind} ${r.caseId}`);
        const roundRecord = makeRoundRecord({
          caseId: input.caseId, round: input.round, headSha: input.headSha, trigger: input.trigger, ruleIndex: input.ruleIndex,
          reason: input.reason, agent: r.agent, model: r.model, family: r.family, effort: r.effort,
          cliVersion: input.cliVersion, promptHash: input.promptHash, startedAt: input.startedAt,
        });
        return { ok: true, recoveredFrom: r.caseId, conclusion: checked.conclusion, sessionId: null,
          terminalHandle: r.terminalHandle!, roundRecord, dispatchId: r.orcaDispatchId!, ownedDispatchIds: [], runId: undefined };
      }
    }
  }

  while (true) {
    if (effectiveDeadlineMs - Date.now() <= 0) {
      if (lastBase) return { ok: false, kind: "timeout", ...lastBase };
      return { ok: false, kind: "budget_exhausted" };
    }
    if (input.store.getSetting("paused") === "1") {
      if (!lastBase) return { ok: false, kind: "paused" };
      return retryErrors ? { ok: false, kind: "invalid", errors: [...retryErrors, PAUSED], ...lastBase } : { ok: false, kind: "worker_failed", failure: "failed", ...lastBase };
    }
    if (existsSync(conclusionPath)) rmSync(conclusionPath, { force: true });
    const rendered = input.renderSpec(conclusionPath, retryErrors);
    writeFileSync(specPath, rendered, "utf8");
    const seed = retryCount === 0 ? input.retrySeedPrefix : `${input.retrySeedPrefix}:retry${retryCount}`;
    input.progress?.(retryErrors ? "Retrying an invalid response in the same round" : `Starting ${label}`);
    input.timing?.enter("start");
    const startRes = await input.startWorker({
      specPath, agent: input.pick.agent, ...(activeTerminal ? { terminal: activeTerminal } : { worktree: "current", model: input.pick.model, effort: input.pick.effort }),
      ...(input.workerTitle ? { taskTitle: input.workerTitle } : {}),
      ...(activeRunId ? { runId: activeRunId } : {}), retryRequestId: deriveRetryRequestUUID(seed), keepOpen: input.keepOpen,
      ...(input.fromTerminal ? { fromTerminal: input.fromTerminal } : {}), cwd: input.repoRoot,
    });
    if (!(startRes.status === "ready" || startRes.recoverableStartUnknown) || !startRes.dispatchId || !startRes.terminal) {
      if (ownedDispatchIds.length > 0) await drain();
      input.store.closeRound(input, " [retry dispatch failed]");
      return { ok: false, kind: "dispatch_failed", errorMessage: startRes.errorMessage, notes: startRes.notes };
    }

    activeTerminal = startRes.terminal; activeRunId = startRes.runId ?? activeRunId;
    if (input.workerTitle && input.orca.renameTerminal && !isOrcaSessionHandle(activeTerminal)) {
      await input.orca.renameTerminal(activeTerminal, input.workerTitle).catch(() => {});
    }
    const dispatchId = startRes.dispatchId;
    if (!ownedDispatchIds.includes(dispatchId)) ownedDispatchIds.push(dispatchId);
    const termMeta = await inspectWorkerTerminal(input.orca, activeTerminal);
    sessionId = termMeta.sessionId ?? sessionId;
    if (termMeta.worktreePath) workerWorktreePath = termMeta.worktreePath;
    const roundRecord = makeRoundRecord({
      caseId: input.caseId, round: input.round, headSha: input.headSha, trigger: input.trigger, ruleIndex: input.ruleIndex,
      reason: input.reason, agent: input.pick.agent, model: input.pick.model, effort: input.pick.effort, family: input.pick.family,
      cliVersion: input.cliVersion, promptHash: input.promptHash, orcaRunId: activeRunId ?? null, orcaTaskId: startRes.taskId ?? null,
      orcaDispatchId: dispatchId, terminalHandle: activeTerminal, sessionId, startedAt: input.startedAt,
    });
    input.store.upsertRound(roundRecord);

    const controller = new AbortController();
    const timeoutMs = Math.max(0, effectiveDeadlineMs - Date.now());
    if (timeoutMs <= 0) {
      return { ok: false, kind: "timeout", terminalHandle: activeTerminal, roundRecord, dispatchId, ownedDispatchIds: [...ownedDispatchIds], runId: activeRunId };
    }
    const onExit = () => {
      controller.abort();
      if (input.recovery && !retryCount) pinInterruptedReview(input.store, input.recovery, roundRecord, rendered);
      if (input.orca instanceof OrcaCliPort) input.orca.stopOnExit(dispatchId);
    };
    process.once("exit", onExit);
    const watcher = activeRunId && input.fromTerminal
      ? watchCompletion(input.orca, activeRunId, input.fromTerminal, new Set(ownedDispatchIds), controller.signal, Math.min(timeoutMs, 2_000_000)).catch(() => {})
      : undefined;
    input.progress?.(`Waiting for ${label} · timeout ${input.timeoutMinutes} min`);
    input.timing?.enter("worker");
    const poll = await pollWorkerUntilDone({
      onConfirmed: at => input.store.recordWorkerCheck(input.caseId, input.round, at),
      ...(input.progress ? { onWait: waitingProgress(input.progress, label) } : {}),
      orca: input.orca, dispatchId, runId: activeRunId, repoRoot: input.repoRoot, headSha: input.headSha ?? "",
      checkTamper: input.checkTamper, timeoutMs, pollIntervalMs: input.pollIntervalMs,
    }).finally(async () => { process.off("exit", onExit); controller.abort(); await watcher; });
    input.timing?.enter("validation");
    if (poll.kind === "settled") await drain();
    const resolvedFromTranscript = resolveProviderSessionIdForRound(input.repoRoot, input.store, input.caseId, roundRecord, workerWorktreePath);
    if (resolvedFromTranscript && resolvedFromTranscript !== sessionId) sessionId = resolvedFromTranscript;
    const settledRoundRecord: RoundRecord = sessionId !== roundRecord.sessionId ? { ...roundRecord, sessionId } : roundRecord;
    const base: SessionBase = { terminalHandle: activeTerminal, roundRecord: settledRoundRecord, dispatchId, ownedDispatchIds: [...ownedDispatchIds], runId: activeRunId };
    lastBase = base;
    if (input.checkTamper && input.headSha && (poll.kind === "tampered" || isWorktreeTampered(input.repoRoot, input.headSha))) return { ok: false, kind: "tampered", ...base };
    if (poll.kind === "timeout") return { ok: false, kind: "timeout", ...base };
    if (poll.kind === "question") return { ok: false, kind: "question", questionBody: poll.questionBody ?? "", ...base };

    const failure = poll.read && workerFailure(poll.read);
    if (failure) {
      const read = poll.read;
      if (failure === "failed" && read?.dispatchId === dispatchId && read.outcome === "failed" &&
          read.workerState === "failed" && read.dispatchState === "failed" && !read.attention.length &&
          !retryCount && input.recovery && !existsSync(conclusionPath) && input.canRetryInvalid(0, ["missing conclusion"])) {
        const release = await input.orca.workerRelease?.({ dispatchId }).catch(() => null);
        if (release?.ok && release.dispatchId === dispatchId && (release.state === "released" || release.state === "already_released") &&
            Date.now() < effectiveDeadlineMs && !existsSync(conclusionPath) && input.recovery.clean()) {
          activeTerminal = null;
          sessionId = null;
          retryCount++;
          input.progress?.("Failed dispatch released without a conclusion. Retrying once.");
          continue;
        }
      }
      return { ok: false, kind: "worker_failed", failure, ...base };
    }

    input.progress?.(`Validating ${label} response`);
    let parsed: unknown = null, parseErrors: string[] = [];
    if (!existsSync(conclusionPath)) parseErrors = [input.missingConclusionError(conclusionPath)];
    else { try { parsed = JSON.parse(readFileSync(conclusionPath, "utf8")); } catch (err) { parseErrors = [input.invalidJsonError(err instanceof Error ? err.message : String(err))]; } }
    const validated = parseErrors.length === 0 ? input.validateConclusion(parsed) : ({ ok: false, errors: parseErrors } as const);
    if (!validated.ok) {
      if (input.canRetryInvalid(retryCount, validated.errors)) {
        const retryRemainMs = effectiveDeadlineMs - Date.now();
        if (retryRemainMs <= 0) return { ok: false, kind: "timeout", ...base };
        const settle = await waitForTerminalTurnIdle(input.orca, {
          terminalHandle: activeTerminal, maxWaitMs: Math.min(15_000, Math.max(input.pollIntervalMs * 8, 20), retryRemainMs),
          pollIntervalMs: input.pollIntervalMs, repoRoot: input.repoRoot, headSha: input.headSha, checkTamper: input.checkTamper,
        });
        if (settle === "tampered") return { ok: false, kind: "tampered", ...base };
        if (effectiveDeadlineMs - Date.now() <= 0) return { ok: false, kind: "timeout", ...base };
        retryCount += 1; retryErrors = validated.errors; continue;
      }
      await drain();
      return { ok: false, kind: "invalid", errors: validated.errors, ...base };
    }
    await drain();
    return { ok: true, conclusion: validated.conclusion, sessionId, ...base };
  }
}

function workerFailure({ outcome, workerState, dispatchState }: Pick<OrcaWorkerReadResult, "outcome" | "workerState" | "dispatchState">): string | null {
  const states = [outcome, workerState, dispatchState];
  if (states.includes("cancelled") || states.includes("canceled")) return "cancelled";
  if (states.includes("stopped")) return "stopped";
  if (states.includes("lost")) return "lost";
  if (states.includes("abandoned")) return "abandoned";
  if (states.includes("circuit_broken")) return "blocked by Orca after repeated failures";
  if (states.includes("failed")) return "failed";
  return null;
}

const SETTLED_W = new Set(["succeeded", "failed", "completed", "stopped", "lost", "abandoned", "cancelled", "canceled"]);
const SETTLED_D = new Set(["completed", "failed", "closed", "circuit_broken", "cancelled", "canceled", "stopped"]);
const isWorkerSettled = (r: OrcaWorkerReadResult): boolean =>
  r.ok && (r.dispatchState ? SETTLED_D.has(r.dispatchState)
    : r.outcome ? r.outcome === "succeeded" || workerFailure({ outcome: r.outcome }) !== null
    : SETTLED_W.has(r.workerState ?? ""));

export interface PollWorkerOutcome { readonly kind: "settled" | "tampered" | "timeout" | "question"; readonly read?: OrcaWorkerReadResult; readonly questionBody?: string; }

export async function pollWorkerUntilDone(input: {
  readonly onConfirmed?: (at: number) => void;
  readonly onWait?: (elapsedMs: number, remainingMs: number, hint?: string) => void;
  readonly orca: OrcaPort; readonly dispatchId: string; readonly runId: string | undefined; readonly repoRoot: string;
  readonly headSha: string; readonly checkTamper?: boolean; readonly timeoutMs: number; readonly pollIntervalMs: number;
  /** Minimum gap between full worktree scans; HEAD is still compared on every poll. Defaults to one scan per poll. */
  readonly tamperStatusIntervalMs?: number;
}): Promise<PollWorkerOutcome> {
  if (input.timeoutMs <= 0) return { kind: "timeout" };
  const enforceTamper = input.checkTamper !== false, deadline = Date.now() + input.timeoutMs;
  const statusEveryMs = input.tamperStatusIntervalMs ?? 0;
  let lastStatusAt = Number.NEGATIVE_INFINITY;
  while (Date.now() <= deadline) {
    // One check per poll is enough: the caller re-runs the full check after this returns, so a
    // settled/question result is never trusted without it (this used to scan twice per poll).
    if (enforceTamper) {
      const now = Date.now(), full = now - lastStatusAt >= statusEveryMs;
      if (full) lastStatusAt = now;
      if (isWorktreeTampered(input.repoRoot, input.headSha, { headOnly: !full })) return { kind: "tampered" };
    }
    const response = await input.orca.workerRead({ dispatchId: input.dispatchId, limit: 1 }).catch(() => null);
    const read: OrcaWorkerReadResult = response?.dispatchId === input.dispatchId ? response
      : { ok: false, dispatchId: input.dispatchId, attention: [] };
    if (isWorkerSettled(read)) return { kind: "settled", read };
    if (read.ok && read.attention.includes("input") && input.runId) {
      const q = (await input.orca.readInbox(`run:${input.runId}`)).find((m) => m.type === "question" && (!m.dispatchId || m.dispatchId === input.dispatchId));
      if (q) return { kind: "question", read, questionBody: q.body };
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    if (read.ok && !workerFailure(read) && (read.activity === "working" || read.outcome === "in_progress" ||
        read.workerState === "running" || read.workerState === "awaiting_agent" || read.workerState === "terminal_readying")) {
      try { input.onConfirmed?.(Date.now()); } catch {}
    }
    const hint = !read.ok ? "Orca status unavailable" : read.attention.includes("input") ? "check Orca for input"
      : read.workerState === "awaiting_agent" || read.workerState === "terminal_readying" ? "starting agent"
      : read.activity === "working" ? "agent working" : undefined;
    input.onWait?.(input.timeoutMs - remaining, remaining, hint);
    await new Promise<void>((r) => setTimeout(r, Math.min(input.pollIntervalMs, remaining)));
  }
  return { kind: "timeout" };
}

async function inspectWorkerTerminal(
  orca: OrcaPort,
  terminalHandle: string,
): Promise<{ readonly sessionId: string | null; readonly worktreePath: string | null }> {
  try {
    const sessionId = parseOrcaSessionHandle(terminalHandle);
    if (sessionId) {
      const matched = (await orca.listAgents("current")).find((a) => matchesOrcaSessionAgent(a, sessionId));
      return { sessionId: matched?.sessionId ?? null, worktreePath: null };
    }
    const info = await orca.showTerminal(terminalHandle);
    const worktreePath = info?.worktreePath?.trim() || null;
    if (!info?.paneKey) return { sessionId: null, worktreePath };
    const matched = (await orca.listAgents("current")).find((a) => a.paneKey === info.paneKey);
    return { sessionId: matched?.sessionId ?? null, worktreePath };
  } catch { return { sessionId: null, worktreePath: null }; }
}

export async function resolveProviderSessionIdForTerminal(orca: OrcaPort, terminalHandle: string): Promise<string | null> {
  return (await inspectWorkerTerminal(orca, terminalHandle)).sessionId;
}

export function resolveProviderSessionIdForRound(
  repoRoot: string,
  store: SqliteV1Store,
  caseId: string,
  currentRound: RoundRecord,
  workerWorktreePath?: string | null,
  resolver: LocalTranscriptTokenResolver = new LocalTranscriptTokenResolver(),
): string | null {
  try {
    const priorRounds = store.listRounds(caseId).filter((r) => r.round !== currentRound.round);
    const probeRound: RoundRecord = { ...currentRound, endedAt: currentRound.endedAt ?? new Date().toISOString() };
    const rounds = [...priorRounds, probeRound];
    const primary = resolver.resolveCaseRoundTranscripts(repoRoot, rounds);
    const primarySid = primary.roundSessionIds[primary.roundSessionIds.length - 1] ?? null;
    if (primarySid) return primarySid;
    const altWt = workerWorktreePath?.trim();
    if (altWt && normalizeWorktreePath(altWt) !== normalizeWorktreePath(repoRoot)) {
      const fallback = resolver.resolveCaseRoundTranscripts(altWt, rounds, { requireVerifiedMatch: true });
      return fallback.roundSessionIds[fallback.roundSessionIds.length - 1] ?? null;
    }
    return null;
  } catch { return null; }
}

function detectDirectCallerAgent(env: Readonly<Record<string, string | undefined>>): string | null {
  if (env["ANTIGRAVITY_AGENT"] === "1") return "antigravity";
  if (env["CLAUDECODE"] === "1" || env["CLAUDE_CODE_ENTRYPOINT"]?.trim()) return "claude";
  if (env["CODEX_THREAD_ID"]?.trim() || env["CODEX_CI"]?.trim()) return "codex";
  return null;
}

function hasAntigravityEnvContext(env: Readonly<Record<string, string | undefined>>): boolean {
  return env["ANTIGRAVITY_AGENT"] === "1"
    || Boolean(env["ANTIGRAVITY_CONVERSATION_ID"]?.trim())
    || Boolean(env["ANTIGRAVITY_APP_DATA_DIR"]?.trim());
}

export async function resolveAuthor(
  ctx: Pick<CliRuntimeContext, "orca" | "env"> & { readonly cwd?: string }, explicitFromTerminal?: string,
): Promise<{ readonly authorAgent: string | null; readonly authorFamily: string | null }> {
  const env = ctx.env ?? process.env, explicit = explicitFromTerminal?.trim();
  const explicitSessionId = parseOrcaSessionHandle(explicit);
  const envHandle = env["ORCA_TERMINAL_HANDLE"]?.trim() || undefined;
  const envPane = env["ORCA_PANE_KEY"]?.trim() || undefined;
  const envWorktreeId = !explicit ? (env["ORCA_WORKTREE_ID"]?.trim() || undefined) : undefined;
  const envSessionId = !explicit && !envPane && !envHandle
    ? parseOrcaSessionHandle(formatOrcaSessionHandle(env["ORCA_AGENT_SESSION_ID"]))
    : null;
  const callerSessionId = explicitSessionId ?? envSessionId;
  let callerPane = explicit ? undefined : envPane, targetWorktree = envWorktreeId ?? "current";
  const lookupHandle = callerSessionId ? undefined : (explicit ?? (!callerPane ? envHandle : undefined));
  if (lookupHandle) {
    try {
      const info = ctx.orca?.showTerminal ? await ctx.orca.showTerminal(lookupHandle) : await new OrcaCliPort(ctx.cwd ? { defaultCwd: ctx.cwd } : {}).showTerminal(lookupHandle);
      callerPane = info?.paneKey?.trim() || undefined;
      if (info?.worktreeId?.trim()) targetWorktree = info.worktreeId.trim();
    } catch { callerPane = undefined; }
  }
  if (explicit && !callerSessionId && !callerPane) return { authorAgent: null, authorFamily: null };
  const queryAgents = async (wt: string): Promise<readonly OrcaWorktreeAgent[]> => {
    try { return ctx.orca?.listAgents ? await ctx.orca.listAgents(wt) : listOrcaWorktreeAgents(wt); }
    catch { return []; }
  };
  let agents = await queryAgents(targetWorktree);
  if (agents.length === 0 && targetWorktree !== "current") {
    agents = await queryAgents("current");
  }
  const hasCallerIdentity = Boolean(explicit || envPane || envHandle || callerSessionId);
  const matched = callerSessionId
    ? agents.find((a) => matchesOrcaSessionAgent(a, callerSessionId))
    : hasCallerIdentity
      ? (callerPane ? agents.find((a) => a.paneKey === callerPane) : undefined)
      : (agents.find((a) => a.state === "working") ?? agents[0]);
  const authorAgent = matched?.agent ?? (!explicit ? detectDirectCallerAgent(env) : null);
  let authorModel = matched?.model ?? null;
  if (!authorModel && !explicit && authorAgent === "antigravity" && hasAntigravityEnvContext(env)) {
    authorModel = readAntigravityActiveModel(env);
  }
  return { authorAgent, authorFamily: inferAuthorFamily(authorAgent, authorModel) };
}
