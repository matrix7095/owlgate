import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { OwlGatePolicy } from "../../../contracts/index.js";
import { OWLGATE_REVIEW_CONTEXT, resolveRepoForgePort } from "../../../adapters/forge/status-port.js";
import { resolvePackagedAsset } from "../../../adapters/fs/package-asset.js";
import { normalizeWorktreePath } from "../../../adapters/fs/path.js";
import {
  EMBEDDED_DEFAULT_POLICY_PATH, getEmbeddedDefaultPolicyRaw, loadPolicy, parsePolicyOverlayFile, POLICY_REL_PATH,
  resolvePolicyForHook, type HookPolicyResolution, type LoadPolicyOptions, type PolicyFieldIssue, type PolicyLayerRawOverride, type PolicyLoadResult,
} from "../../../adapters/fs/policy.js";
import { findRedundantRepoOverrides } from "../../../adapters/fs/policy-writer.js";
import { LocalTranscriptTokenResolver } from "../../../adapters/fs/session-tokens.js";
import {
  getMergeBase, parseNumstatZ, parseRepoSlugFromUrl, resolveCurrentBranch, resolveDefaultBranchAndTarget,
  resolveHeadSha, resolveOriginUrl, resolvePrimaryRepoName, resolveRepoRoot, runGit, runGitRaw,
} from "../../../adapters/git/index.js";
import { deriveRetryRequestUUID, discoverOrcaModelCatalog, fetchOrcaRateLimits, listOrcaWorktreeAgents, OrcaCliPort } from "../../../adapters/orca-cli/index.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import {
  formatOrcaSessionHandle, isOrcaSessionHandle, matchesOrcaSessionAgent, parseOrcaSessionHandle,
} from "../../../kernel/orca-handle.js";
import { inferAuthorFamily, type AvailableModel, type ChangedFileStat, type ModelPick } from "../../../kernel/policy.js";
import { resolveModelQuotaFromSnapshots } from "../../../kernel/quota.js";
import type { PolicyRelaxationInput } from "../../../kernel/risk.js";
import type { CommitStatusState, ForgeKind, ForgePort } from "../../../ports/forge.js";
import type { OrcaPort, OrcaWorkerReadResult, OrcaWorkerStartRequest, OrcaWorkerStartResult, OrcaWorktreeAgent } from "../../../ports/orca.js";
import type { CaseRecord, RoundRecord, RoundTrigger } from "../../../ports/store.js";
import type { CliRuntimeContext } from "../context.js";

import { waitingProgress } from "./review-output.js";
export { parseNumstatZ };

export function withV1Store<T>(dbPathOrCtx: string | CliRuntimeContext, fn: (store: SqliteV1Store) => T): T {
  const store = new SqliteV1Store(typeof dbPathOrCtx === "string" ? dbPathOrCtx : (dbPathOrCtx.v1DbPath ?? defaultV1DbPath()));
  try { return fn(store); } finally { store.close(); }
}

export function resolveRepoContext(dir: string) {
  const repoRoot = resolveRepoRoot(dir);
  return {
    repoRoot, worktreePath: normalizeWorktreePath(repoRoot),
    repo: parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot)),
    branch: resolveCurrentBranch(repoRoot),
  };
}

export const notAGitRepoMessage = (dir: string): string =>
  `Not a Git repository (or any parent directory): "${dir}". Run inside a Git checkout or pass \`--repo-root <dir>\`.`;

export function tryResolveRepoRoot(dir: string): { readonly ok: true; readonly repoRoot: string } | { readonly ok: false; readonly message: string } {
  try { return { ok: true, repoRoot: resolveRepoRoot(dir) }; }
  catch { return { ok: false, message: notAGitRepoMessage(dir) }; }
}

export function tryResolveRepoContext(dir: string):
  | ({ readonly ok: true } & ReturnType<typeof resolveRepoContext>)
  | { readonly ok: false; readonly message: string } {
  const root = tryResolveRepoRoot(dir);
  if (!root.ok) return root;
  const { repoRoot } = root;
  return {
    ok: true, repoRoot, worktreePath: normalizeWorktreePath(repoRoot),
    repo: parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot)),
    branch: resolveCurrentBranch(repoRoot),
  };
}

export function parseTimeoutFlag(raw: string | undefined): { readonly ok: true; readonly minutes: number | undefined } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, minutes: undefined };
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
  try { return (await resolveRepoForgePort(repoRoot)).forge; }
  catch {
    return {
      kind: "generic-git", setCommitStatus: async () => ({ ok: false, message: "forge unavailable" }),
      requireStatus: async () => ({ configured: false, manualSteps: [] }), getPullRequest: async () => null,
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

export function isWorktreeTampered(repoRoot: string, expectedHeadSha: string): boolean {
  try { return resolveHeadSha(repoRoot) !== expectedHeadSha || runGitRaw(repoRoot, ["status", "--porcelain"]).trim().length > 0; }
  catch { return true; }
}

export interface ResolvedReviewBase { readonly baseSha: string | null; readonly usedRollingParentFallback: boolean; }

export function resolveReviewBaseDetails(repoRoot: string, headSha: string, explicitBase?: string, knownBranch?: string): ResolvedReviewBase {
  const tryBase = (ref: string): string | null => { try { return getMergeBase(repoRoot, ref, headSha); } catch { return null; } };
  if (explicitBase) return { baseSha: tryBase(explicitBase), usedRollingParentFallback: false };
  const currentBranch = knownBranch || resolveCurrentBranch(repoRoot);
  const { defaultBranch, targetRef } = resolveDefaultBranchAndTarget(repoRoot, currentBranch);
  if (targetRef !== currentBranch) { const mb = tryBase(targetRef); if (mb && mb !== headSha) return { baseSha: mb, usedRollingParentFallback: false }; }
  if (targetRef === currentBranch || targetRef === defaultBranch) {
    try { return { baseSha: runGit(repoRoot, ["rev-parse", "--verify", "-q", `${headSha}~1`]), usedRollingParentFallback: true }; }
    catch { return { baseSha: null, usedRollingParentFallback: false }; }
  }
  return { baseSha: tryBase(targetRef), usedRollingParentFallback: false };
}

export const collectRangeChangedFiles = (repoRoot: string, baseSha: string, headSha: string): readonly ChangedFileStat[] =>
  parseNumstatZ(runGitRaw(repoRoot, ["diff", "-z", "--numstat", baseSha, headSha]));

export const collectRangeSurvivingPaths = (repoRoot: string, baseSha: string, headSha: string): readonly string[] =>
  runGitRaw(repoRoot, ["diff", "-z", "--name-only", "--diff-filter=ACMRT", baseSha, headSha]).split("\0").filter(Boolean);

export const loadPromptTemplate = (_repoRoot: string, fileName: string, fallback: string): string => {
  const packaged = resolvePackagedAsset("prompts", fileName);
  return packaged && existsSync(packaged) ? readFileSync(packaged, "utf8") : fallback;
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
export const loadReviewerPromptTemplate = (repoRoot: string): string =>
  loadPromptTemplate(repoRoot, "reviewer.md", "# OwlGate Reviewer\nInspect base..head without modifying repository files, write JSON conclusion, then send worker_done.");

const FAKE_OPTIONAL_ORCA_METHODS = new Set(["checkMessages", "workerKeepOpen", "workerRelease", "workerStop", "listRateLimits", "renameTerminal", "getWorktreeInfo", "setWorktreeDisplay"]);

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

export async function listAvailableModels(orca: Pick<OrcaPort, "listInstalledAgents" | "listModels" | "listRateLimits">): Promise<AvailableModel[]> {
  const [agents, quotas] = await Promise.all([
    orca.listInstalledAgents(),
    orca.listRateLimits ? orca.listRateLimits().catch(() => []) : Promise.resolve([]),
  ]);
  const perAgent = await Promise.all(agents.map((a) => orca.listModels(a.id)));
  const nowMs = Date.now(), out: AvailableModel[] = [];
  for (const models of perAgent) {
    for (const m of models) {
      const quota = resolveModelQuotaFromSnapshots(m.agent, m.model, m.family, quotas, nowMs);
      out.push({ agent: m.agent, model: m.model, family: m.family, ...(quota ? { quota } : {}) });
    }
  }
  return out;
}

export async function resolveAvailableModelsFromCtx(ctx: CliRuntimeContext): Promise<AvailableModel[]> {
  try {
    if (ctx.orca?.listInstalledAgents && ctx.orca?.listModels) {
      return await listAvailableModels({
        listInstalledAgents: ctx.orca.listInstalledAgents.bind(ctx.orca),
        listModels: ctx.orca.listModels.bind(ctx.orca),
        ...(ctx.orca.listRateLimits ? { listRateLimits: ctx.orca.listRateLimits.bind(ctx.orca) } : {}),
      });
    }
    const [catalog, quotas] = await Promise.all([
      Promise.resolve(discoverOrcaModelCatalog()),
      new OrcaCliPort({ defaultCwd: ctx.cwd }).listRateLimits().catch(() => fetchOrcaRateLimits()),
    ]);
    const nowMs = Date.now();
    return catalog.map((m) => {
      const quota = resolveModelQuotaFromSnapshots(m.agent, m.model, m.family, quotas, nowMs);
      return { agent: m.agent, model: m.model, family: m.family, ...(quota ? { quota } : {}) };
    });
  } catch { return []; }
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

const RELEASED_STATES = new Set(["released", "already_released", "release_pending"]);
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
    for (const dispatchId of ids) {
      const res = await orca.workerRelease({ dispatchId }).catch(() => null);
      if (res?.ok && res.state && RELEASED_STATES.has(res.state)) return true;
    }
    return false;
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

export async function closeCaseLastTerminal(store: SqliteV1Store, orca: OrcaPort, caseId: string): Promise<void> {
  const handle = store.listRounds(caseId).at(-1)?.terminalHandle ?? null;
  if (handle) await teardownWorker(orca, { dispatchIds: collectTerminalDispatchIds(store, caseId, handle), terminalHandle: handle, settled: false });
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
      if (orca.readInbox) {
        const history = await orca.readInbox(`run:${runId}`);
        const undelivered = new Set(history.filter((m) => m.deliveredAt === null && isOwned(m)).map((m) => m.id));
        if (Date.now() - started >= 900 || !peek.messages.every((m) => undelivered.has(m.id))) break;
      }
      const consumed = await orca.checkMessages!({ runId, terminal, peek: false });
      if (!consumed.ok) break;
      const foreignIds = consumed.messages.filter((m) => !isOwned(m)).map((m) => m.id);
      if (foreignIds.length > 0) {
        if (input.onForeignConsumed) input.onForeignConsumed(foreignIds, runId);
        else process.stderr.write(`[owlgate] consumed non-owlgate orchestration message(s) (${foreignIds.join(", ")}) from run ${runId}; inspect with: orca orchestration inbox --terminal run:${runId} --full\n`);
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

export type WorkerPick = Pick<ModelPick, "agent" | "model" | "effort" | "family">;
type SessionBase = { readonly terminalHandle: string; readonly roundRecord: RoundRecord; readonly dispatchId: string; readonly ownedDispatchIds: readonly string[]; readonly runId: string | undefined };
export type WorkerSessionResult<TConclusion> =
  | (SessionBase & { readonly ok: true; readonly conclusion: TConclusion; readonly sessionId: string | null })
  | { readonly ok: false; readonly kind: "dispatch_failed"; readonly errorMessage: string | undefined; readonly notes: readonly string[] }
  | (SessionBase & { readonly ok: false; readonly kind: "tampered" | "timeout" })
  | (SessionBase & { readonly ok: false; readonly kind: "question"; readonly questionBody: string })
  | (SessionBase & { readonly ok: false; readonly kind: "invalid"; readonly errors: readonly string[] });

export async function runWorkerSessionLoop<TConclusion>(input: {
  readonly orca: OrcaPort; readonly startWorker: (req: OrcaWorkerStartRequest) => Promise<OrcaWorkerStartResult>; readonly store: SqliteV1Store;
  readonly repoRoot: string; readonly roundDir: string; readonly caseId: string; readonly round: number;
  readonly headSha: string | null; readonly trigger: RoundTrigger; readonly ruleIndex: number | null; readonly reason: string;
  readonly pick: WorkerPick; readonly cliVersion: string | null; readonly promptHash: string | null; readonly startedAt: string;
  readonly fromTerminal: string | undefined; readonly checkTamper: boolean; readonly timeoutMinutes: number;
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
  let retryCount = 0, retryErrors: readonly string[] | undefined;
  const ownedDispatchIds: string[] = [];
  const label = input.workerLabel ?? "reviewer";
  const drain = () => drainOwnedRunInbox(input.orca, { runId: activeRunId, fromTerminal: input.fromTerminal, ownedDispatchIds: new Set(ownedDispatchIds) });

  while (true) {
    if (existsSync(conclusionPath)) rmSync(conclusionPath, { force: true });
    writeFileSync(specPath, input.renderSpec(conclusionPath, retryErrors), "utf8");
    const seed = retryCount === 0 ? input.retrySeedPrefix : `${input.retrySeedPrefix}:retry${retryCount}`;
    input.progress?.(retryCount ? "Retrying an invalid response in the same round" : `Starting ${label}`);
    const startRes = await input.startWorker({
      specPath, agent: input.pick.agent, ...(activeTerminal ? { terminal: activeTerminal } : { worktree: "current", model: input.pick.model, effort: input.pick.effort }),
      ...(input.workerTitle ? { taskTitle: input.workerTitle } : {}),
      ...(activeRunId ? { runId: activeRunId } : {}), retryRequestId: deriveRetryRequestUUID(seed), keepOpen: input.keepOpen,
      ...(input.fromTerminal ? { fromTerminal: input.fromTerminal } : {}), cwd: input.repoRoot,
    });
    if (!(startRes.status === "ready" || startRes.recoverableStartUnknown) || !startRes.dispatchId || !startRes.terminal) {
      if (ownedDispatchIds.length > 0) await drain();
      const prior = input.store.getRound(input.caseId, input.round);
      if (prior && prior.startedAt === input.startedAt && !prior.endedAt) {
        input.store.upsertRound({ ...prior, endedAt: new Date().toISOString(), reason: prior.reason + " [retry dispatch failed]" });
      }
      return { ok: false, kind: "dispatch_failed", errorMessage: startRes.errorMessage, notes: startRes.notes };
    }

    activeTerminal = startRes.terminal; activeRunId = startRes.runId ?? activeRunId;
    if (input.workerTitle && input.orca.renameTerminal && !isOrcaSessionHandle(activeTerminal)) {
      await input.orca.renameTerminal(activeTerminal, input.workerTitle).catch(() => {});
    }
    const dispatchId = startRes.dispatchId;
    if (!ownedDispatchIds.includes(dispatchId)) ownedDispatchIds.push(dispatchId);
    sessionId = (await resolveProviderSessionIdForTerminal(input.orca, activeTerminal)) ?? sessionId;
    const roundRecord = makeRoundRecord({
      caseId: input.caseId, round: input.round, headSha: input.headSha, trigger: input.trigger, ruleIndex: input.ruleIndex,
      reason: input.reason, agent: input.pick.agent, model: input.pick.model, effort: input.pick.effort, family: input.pick.family,
      cliVersion: input.cliVersion, promptHash: input.promptHash, orcaRunId: activeRunId ?? null, orcaTaskId: startRes.taskId ?? null,
      orcaDispatchId: dispatchId, terminalHandle: activeTerminal, sessionId, startedAt: input.startedAt,
    });
    input.store.upsertRound(roundRecord);

    const controller = new AbortController();
    const timeoutMs = Math.round(input.timeoutMinutes * 60_000);
    const onExit = () => {
      controller.abort();
      if (input.orca instanceof OrcaCliPort) input.orca.stopOnExit(dispatchId);
    };
    process.once("exit", onExit);
    const watcher = activeRunId && input.fromTerminal
      ? watchCompletion(input.orca, activeRunId, input.fromTerminal, new Set(ownedDispatchIds), controller.signal, Math.min(timeoutMs, 2_000_000)).catch(() => {})
      : undefined;
    input.progress?.(`Waiting for ${label} · timeout ${input.timeoutMinutes} min`);
    const poll = await pollWorkerUntilDone({
      ...(input.progress ? { onWait: waitingProgress(input.progress, label) } : {}),
      orca: input.orca, dispatchId, runId: activeRunId, repoRoot: input.repoRoot, headSha: input.headSha ?? "",
      checkTamper: input.checkTamper, timeoutMs, pollIntervalMs: input.pollIntervalMs,
    }).finally(async () => { process.off("exit", onExit); controller.abort(); await watcher; });
    const resolvedFromTranscript = resolveProviderSessionIdForRound(input.repoRoot, input.store, input.caseId, roundRecord);
    if (resolvedFromTranscript && resolvedFromTranscript !== sessionId) sessionId = resolvedFromTranscript;
    const settledRoundRecord: RoundRecord = sessionId !== roundRecord.sessionId ? { ...roundRecord, sessionId } : roundRecord;
    const base: SessionBase = { terminalHandle: activeTerminal, roundRecord: settledRoundRecord, dispatchId, ownedDispatchIds: [...ownedDispatchIds], runId: activeRunId };
    if (input.checkTamper && input.headSha && (poll.kind === "tampered" || isWorktreeTampered(input.repoRoot, input.headSha))) return { ok: false, kind: "tampered", ...base };
    if (poll.kind === "timeout") return { ok: false, kind: "timeout", ...base };
    if (poll.kind === "question") return { ok: false, kind: "question", questionBody: poll.questionBody ?? "", ...base };

    input.progress?.(`Validating ${label} response`);
    let parsed: unknown = null, parseErrors: string[] = [];
    if (!existsSync(conclusionPath)) parseErrors = [input.missingConclusionError(conclusionPath)];
    else { try { parsed = JSON.parse(readFileSync(conclusionPath, "utf8")); } catch (err) { parseErrors = [input.invalidJsonError(err instanceof Error ? err.message : String(err))]; } }
    const validated = parseErrors.length === 0 ? input.validateConclusion(parsed) : ({ ok: false, errors: parseErrors } as const);
    if (!validated.ok) {
      if (input.canRetryInvalid(retryCount, validated.errors)) {
        const settle = await waitForTerminalTurnIdle(input.orca, {
          terminalHandle: activeTerminal, maxWaitMs: Math.min(15_000, Math.max(input.pollIntervalMs * 8, 20)),
          pollIntervalMs: input.pollIntervalMs, repoRoot: input.repoRoot, headSha: input.headSha, checkTamper: input.checkTamper,
        });
        if (settle === "tampered") return { ok: false, kind: "tampered", ...base };
        retryCount += 1; retryErrors = validated.errors; continue;
      }
      await drain();
      return { ok: false, kind: "invalid", errors: validated.errors, ...base };
    }
    await drain();
    return { ok: true, conclusion: validated.conclusion, sessionId, ...base };
  }
}

const SETTLED_W = new Set(["succeeded", "failed", "completed", "stopped", "lost"]);
const SETTLED_D = new Set(["completed", "failed", "closed"]);
const isWorkerSettled = (r: OrcaWorkerReadResult): boolean =>
  r.ok && (r.dispatchState ? SETTLED_D.has(r.dispatchState)
    : r.outcome ? r.outcome === "succeeded" || r.outcome === "failed"
    : SETTLED_W.has(r.workerState ?? ""));

export interface PollWorkerOutcome { readonly kind: "settled" | "tampered" | "timeout" | "question"; readonly read?: OrcaWorkerReadResult; readonly questionBody?: string; }

export async function pollWorkerUntilDone(input: {
  readonly onWait?: (elapsedMs: number, remainingMs: number) => void;
  readonly orca: OrcaPort; readonly dispatchId: string; readonly runId: string | undefined; readonly repoRoot: string;
  readonly headSha: string; readonly checkTamper?: boolean; readonly timeoutMs: number; readonly pollIntervalMs: number;
}): Promise<PollWorkerOutcome> {
  const enforceTamper = input.checkTamper !== false, deadline = Date.now() + input.timeoutMs;
  while (Date.now() <= deadline) {
    if (enforceTamper && isWorktreeTampered(input.repoRoot, input.headSha)) return { kind: "tampered" };
    const read = await input.orca.workerRead({ dispatchId: input.dispatchId });
    if (enforceTamper && isWorktreeTampered(input.repoRoot, input.headSha)) return { kind: "tampered" };
    if (isWorkerSettled(read)) return { kind: "settled", read };
    if (read.ok && read.attention.includes("input") && input.runId) {
      const q = (await input.orca.readInbox(`run:${input.runId}`)).find((m) => m.type === "question" && (!m.dispatchId || m.dispatchId === input.dispatchId));
      if (q) return { kind: "question", read, questionBody: q.body };
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    input.onWait?.(input.timeoutMs - remaining, remaining);
    await new Promise<void>((r) => setTimeout(r, Math.min(input.pollIntervalMs, remaining)));
  }
  return { kind: "timeout" };
}

export async function resolveProviderSessionIdForTerminal(orca: OrcaPort, terminalHandle: string): Promise<string | null> {
  try {
    const sessionId = parseOrcaSessionHandle(terminalHandle);
    if (sessionId) {
      const matched = (await orca.listAgents("current")).find((a) => matchesOrcaSessionAgent(a, sessionId));
      return matched?.sessionId ?? null;
    }
    const info = await orca.showTerminal(terminalHandle);
    if (!info?.paneKey) return null;
    const matched = (await orca.listAgents("current")).find((a) => a.paneKey === info.paneKey);
    return matched?.sessionId ?? null;
  } catch { return null; }
}

function resolveProviderSessionIdForRound(
  repoRoot: string, store: SqliteV1Store, caseId: string, currentRound: RoundRecord,
): string | null {
  try {
    const priorRounds = store.listRounds(caseId).filter((r) => r.round !== currentRound.round);
    const probeRound: RoundRecord = { ...currentRound, endedAt: currentRound.endedAt ?? new Date().toISOString() };
    const res = new LocalTranscriptTokenResolver().resolveCaseRoundTranscripts(repoRoot, [...priorRounds, probeRound]);
    return res.roundSessionIds[res.roundSessionIds.length - 1] ?? null;
  } catch { return null; }
}

export async function resolveAuthor(
  ctx: Pick<CliRuntimeContext, "orca" | "env"> & { readonly cwd?: string }, explicitFromTerminal?: string,
): Promise<{ readonly authorAgent: string | null; readonly authorFamily: string | null }> {
  const env = ctx.env ?? process.env, explicit = explicitFromTerminal?.trim();
  const explicitSessionId = parseOrcaSessionHandle(explicit);
  const envHandle = env["ORCA_TERMINAL_HANDLE"]?.trim() || undefined;
  const envPane = env["ORCA_PANE_KEY"]?.trim() || undefined;
  const envSessionId = !explicit && !envPane && !envHandle
    ? parseOrcaSessionHandle(formatOrcaSessionHandle(env["ORCA_AGENT_SESSION_ID"]))
    : null;
  const callerSessionId = explicitSessionId ?? envSessionId;
  let callerPane = explicit ? undefined : envPane, targetWorktree = "current";
  const lookupHandle = callerSessionId ? undefined : (explicit ?? (!callerPane ? envHandle : undefined));
  if (lookupHandle) {
    try {
      const info = ctx.orca?.showTerminal ? await ctx.orca.showTerminal(lookupHandle) : await new OrcaCliPort(ctx.cwd ? { defaultCwd: ctx.cwd } : {}).showTerminal(lookupHandle);
      callerPane = info?.paneKey?.trim() || undefined;
      if (info?.worktreeId?.trim()) targetWorktree = info.worktreeId.trim();
    } catch { callerPane = undefined; }
  }
  if (explicit && !callerSessionId && !callerPane) return { authorAgent: null, authorFamily: null };
  let agents: readonly OrcaWorktreeAgent[] = [];
  try { agents = ctx.orca?.listAgents ? await ctx.orca.listAgents(targetWorktree) : listOrcaWorktreeAgents(targetWorktree); } catch {}
  const hasCallerIdentity = Boolean(explicit || envPane || envHandle || callerSessionId);
  const matched = callerSessionId
    ? agents.find((a) => matchesOrcaSessionAgent(a, callerSessionId))
    : hasCallerIdentity
      ? (callerPane ? agents.find((a) => a.paneKey === callerPane) : undefined)
      : (agents.find((a) => a.state === "working") ?? agents[0]);
  const authorAgent = matched?.agent ?? null;
  return { authorAgent, authorFamily: inferAuthorFamily(authorAgent, matched?.model ?? null) };
}

type GitTreeBlobResult = { readonly status: "found"; readonly blobSha: string } | { readonly status: "absent" } | { readonly status: "broken"; readonly reason: string };

function resolveGitTreeBlob(repoRoot: string, ref: string, relPath: string): GitTreeBlobResult {
  const parts = relPath.replace(/^\/+/, "").split("/").filter(Boolean).map((seg) => ({ seg, fromSymlink: false }));
  const prefix: string[] = [];
  let hops = 0;
  while (parts.length > 0) {
    const { seg, fromSymlink } = parts.shift()!;
    const fail = (reason: string): GitTreeBlobResult => (fromSymlink ? { status: "broken", reason } : { status: "absent" });
    if (seg === ".") continue;
    if (seg === "..") { if (prefix.length === 0) return { status: "broken", reason: `Symlink escapes repository at ${relPath}` }; prefix.pop(); continue; }
    const cand = [...prefix, seg].join("/");
    let line = "";
    try { line = runGitRaw(repoRoot, ["ls-tree", ref, "--", cand]).trim(); } catch { return fail(`Broken symlink target ${cand}`); }
    if (!line) return fail(`Broken symlink target ${cand}`);
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t/.exec(line);
    if (!m) return { status: "broken", reason: `Unreadable tree entry at ${cand}` };
    const [, mode, kind, sha] = m;
    if (mode === "120000") {
      if (++hops > 8) return { status: "broken", reason: `Symlink loop at ${relPath}` };
      let linkTarget = "";
      try { linkTarget = runGitRaw(repoRoot, ["cat-file", "blob", sha!]).trim(); } catch { return { status: "broken", reason: `Unreadable symlink at ${cand}` }; }
      if (!linkTarget || linkTarget.startsWith("/")) return { status: "broken", reason: `Absolute or empty symlink at ${cand}` };
      parts.unshift(...linkTarget.split("/").filter(Boolean).map((s) => ({ seg: s, fromSymlink: true })));
      continue;
    }
    if (parts.length > 0) { if (kind !== "tree") return fail(`Expected directory at ${cand}`); prefix.push(seg); }
    else return kind !== "blob" ? fail(`Expected blob at ${cand}`) : { status: "found", blobSha: sha! };
  }
  return { status: "broken", reason: `Empty path at ${relPath}` };
}

export function readGitFileAtRef(
  repoRoot: string, ref: string, relPath: string,
): { readonly status: "found"; readonly raw: string; readonly blobSha: string } | { readonly status: "absent" } | { readonly status: "broken"; readonly reason: string } {
  const res = resolveGitTreeBlob(repoRoot, ref, relPath);
  if (res.status !== "found") return res;
  try { return { status: "found", raw: runGitRaw(repoRoot, ["cat-file", "blob", res.blobSha]), blobSha: res.blobSha }; }
  catch { return { status: "broken", reason: `Unable to read blob ${res.blobSha}` }; }
}

function readPackagedDefaultOverride(): PolicyLayerRawOverride | null {
  const packaged = resolvePackagedAsset("policy", "default.yaml");
  if (packaged && existsSync(packaged)) return { raw: readFileSync(packaged, "utf8"), path: packaged };
  const embedded = getEmbeddedDefaultPolicyRaw();
  return embedded !== null ? { raw: embedded, path: EMBEDDED_DEFAULT_POLICY_PATH } : null;
}

function isOwlgateDevCheckoutAtRef(repoRoot: string, ref: string): boolean {
  const pkg = readGitFileAtRef(repoRoot, ref, "package.json");
  if (pkg.status !== "found") return false;
  try { return (JSON.parse(pkg.raw) as { name?: unknown }).name === "owlgate"; } catch { return false; }
}

function readBatchedGitFileAtRef(
  repoRoot: string,
  ref: string,
  relPath: string,
  entries: ReadonlyMap<string, { readonly mode: string; readonly kind: string; readonly sha: string }> | null,
): { readonly status: "found"; readonly raw: string; readonly blobSha: string } | { readonly status: "absent" } | { readonly status: "broken"; readonly reason: string } {
  if (entries) {
    const firstSeg = relPath.split("/")[0]!;
    const dirE = relPath.includes("/") ? entries.get(firstSeg) : undefined;
    const e = entries.get(relPath);
    if (dirE?.mode !== "120000") {
      if (!e) return { status: "absent" };
      if (e.mode !== "120000") {
        if (e.kind !== "blob") return { status: "absent" };
        try { return { status: "found", raw: runGitRaw(repoRoot, ["cat-file", "blob", e.sha]), blobSha: e.sha }; }
        catch { return { status: "broken", reason: `Unable to read blob ${e.sha}` }; }
      }
    }
  }
  return readGitFileAtRef(repoRoot, ref, relPath);
}

function parseLsTreeEntries(repoRoot: string, ref: string, paths: readonly string[]): ReadonlyMap<string, { readonly mode: string; readonly kind: string; readonly sha: string }> | null {
  try {
    const out = runGitRaw(repoRoot, ["ls-tree", ref, "--", ...paths]).trim();
    const entries = new Map<string, { readonly mode: string; readonly kind: string; readonly sha: string }>();
    for (const line of out.split(/\r?\n/)) {
      const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t(.+)$/.exec(line);
      if (m) entries.set(m[4]!, { mode: m[1]!, kind: m[2]!, sha: m[3]! });
    }
    return entries;
  } catch {
    return null;
  }
}

function resolveRefPolicyOverrides(repoRoot: string, ref: string | null):
  | { readonly ok: true; readonly loadOverrides: Pick<LoadPolicyOptions, "repoPolicyOverride" | "defaultPolicyOverride"> }
  | { readonly ok: false; readonly path: string; readonly error: string } {
  let repoPolicyOverride: PolicyLayerRawOverride | null = null, defaultPolicyOverride: PolicyLayerRawOverride | undefined;
  if (ref) {
    const short = ref.slice(0, 7);
    const entries = parseLsTreeEntries(repoRoot, ref, [".owlgate", POLICY_REL_PATH, "policy", "policy/default.yaml", "package.json"]);
    const repoEntry = readBatchedGitFileAtRef(repoRoot, ref, POLICY_REL_PATH, entries);
    if (repoEntry.status === "broken") return { ok: false, path: `${short}:${POLICY_REL_PATH}`, error: `Invalid policy at ${short}: ${repoEntry.reason}` };
    if (repoEntry.status === "found") repoPolicyOverride = { raw: repoEntry.raw, path: `${short}:${POLICY_REL_PATH}` };
    const defEntry = readBatchedGitFileAtRef(repoRoot, ref, "policy/default.yaml", entries);
    const isDevCheckout = defEntry.status !== "absent" && (() => {
      const pkg = readBatchedGitFileAtRef(repoRoot, ref, "package.json", entries);
      if (pkg.status !== "found") return false;
      try { return (JSON.parse(pkg.raw) as { name?: unknown }).name === "owlgate"; } catch { return false; }
    })();
    if (isDevCheckout) {
      if (defEntry.status === "broken") return { ok: false, path: `${short}:policy/default.yaml`, error: `Invalid policy at ${short}: ${defEntry.reason}` };
      defaultPolicyOverride = { raw: defEntry.raw, path: `${short}:policy/default.yaml` };
    } else {
      const packaged = readPackagedDefaultOverride();
      if (!packaged) return { ok: false, path: "policy/default.yaml", error: `Unable to load default policy for commit ${short}` };
      defaultPolicyOverride = packaged;
    }
  } else defaultPolicyOverride = readPackagedDefaultOverride() ?? undefined;
  return { ok: true, loadOverrides: { repoPolicyOverride, ...(defaultPolicyOverride ? { defaultPolicyOverride } : {}) } };
}

export function loadPolicyForRef(repoRoot: string, ref: string | null, options?: LoadPolicyOptions): PolicyLoadResult {
  const res = resolveRefPolicyOverrides(repoRoot, ref);
  return res.ok ? loadPolicy(repoRoot, { ...options, ...res.loadOverrides }) : { ok: false, source: "repo", path: res.path, error: res.error, issues: [] };
}

type ActiveHookPolicy = Extract<HookPolicyResolution, { passThrough: false }>;
export function resolvePolicyForRef(repoRoot: string, ref: string | null, options?: LoadPolicyOptions):
  | { readonly ok: true; readonly policy: OwlGatePolicy; readonly hook: ActiveHookPolicy }
  | { readonly ok: false; readonly error: string; readonly path?: string; readonly issues?: readonly PolicyFieldIssue[] } {
  const res = resolveRefPolicyOverrides(repoRoot, ref);
  if (!res.ok) return { ok: false, error: res.error, path: res.path };
  const hook = resolvePolicyForHook(repoRoot, { ...options, ...res.loadOverrides });
  return hook.passThrough ? { ok: false, error: hook.notifyBody, path: hook.path, issues: hook.issues } : { ok: true, policy: hook.policy, hook };
}

function readL2RulesRawAtRef(repoRoot: string, ref: string | null): string | null {
  if (ref) {
    const res = readGitFileAtRef(repoRoot, ref, "policy/l2-rules.yaml");
    if (res.status === "found") return res.raw;
    if (res.status === "broken") return `__BROKEN__:${res.reason}`;
  }
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  return packaged && existsSync(packaged) ? readFileSync(packaged, "utf8") : null;
}

function resolveRefPolicyAndL2Keys(repoRoot: string, ref: string): { readonly policyKey: string; readonly l2Key: string } | null {
  let out = "";
  try { out = runGitRaw(repoRoot, ["ls-tree", ref, "--", ".owlgate", "policy", POLICY_REL_PATH, "policy/default.yaml", "policy/l2-rules.yaml"]).trim(); } catch { return null; }
  const entries = new Map<string, { readonly mode: string; readonly kind: string; readonly sha: string }>();
  for (const line of out.split(/\r?\n/)) { const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t(.+)$/.exec(line); if (m) entries.set(m[4]!, { mode: m[1]!, kind: m[2]!, sha: m[3]! }); }
  const keyFor = (rel: string): string | null => {
    const dirE = entries.get(rel.split("/")[0]!), e = entries.get(rel);
    if (dirE?.mode !== "120000") {
      if (!e) return null;
      if (e.mode !== "120000" && e.kind === "blob") return e.sha;
    }
    const r = resolveGitTreeBlob(repoRoot, ref, rel);
    return r.status === "found" ? r.blobSha : r.status === "broken" ? `broken:${rel}` : null;
  };
  const rawDefaultKey = keyFor("policy/default.yaml");
  const isDev = rawDefaultKey !== null && isOwlgateDevCheckoutAtRef(repoRoot, ref);
  return { policyKey: `${keyFor(POLICY_REL_PATH) ?? "none"}|${isDev ? rawDefaultKey : "packaged:policy"}`, l2Key: keyFor("policy/l2-rules.yaml") ?? "packaged:l2" };
}

export function resolvePolicyDiffForRange(
  repoRoot: string, baseSha: string | null, targetRef: string | null, workingCopyPolicy?: OwlGatePolicy, options?: LoadPolicyOptions,
): PolicyRelaxationInput | undefined {
  if (baseSha && targetRef !== null) {
    const prevK = resolveRefPolicyAndL2Keys(repoRoot, baseSha), nextK = resolveRefPolicyAndL2Keys(repoRoot, targetRef);
    if (prevK && nextK && prevK.policyKey === nextK.policyKey && prevK.l2Key === nextK.l2Key) return undefined;
  }
  const prevRes = resolvePolicyForRef(repoRoot, baseSha, options);
  const prevL2 = readL2RulesRawAtRef(repoRoot, baseSha);
  if (targetRef !== null) {
    const nextRes = resolvePolicyForRef(repoRoot, targetRef, options);
    if (!nextRes.ok) return undefined;
    if (!prevRes.ok) return { previous: nextRes.policy, next: nextRes.policy, l2RulesRemovedOrWeakened: true };
    return { previous: prevRes.policy, next: nextRes.policy, ...(prevL2 !== readL2RulesRawAtRef(repoRoot, targetRef) ? { l2RulesRemovedOrWeakened: true } : {}) };
  }
  if (!workingCopyPolicy) return undefined;
  if (!prevRes.ok) return { previous: workingCopyPolicy, next: workingCopyPolicy, l2RulesRemovedOrWeakened: true };
  const workingL2Path = join(repoRoot, "policy", "l2-rules.yaml");
  const nextL2 = existsSync(workingL2Path) ? readFileSync(workingL2Path, "utf8") : readL2RulesRawAtRef(repoRoot, null);
  const norm = (s: string | null) => (s === null ? null : s.replace(/\r\n/g, "\n"));
  return { previous: prevRes.policy, next: workingCopyPolicy, ...(norm(prevL2) !== norm(nextL2) ? { l2RulesRemovedOrWeakened: true } : {}) };
}

export function resolvePreviewPolicyDiff(repoRoot: string, workingCopyPolicy: OwlGatePolicy, options?: LoadPolicyOptions): PolicyRelaxationInput | undefined {
  try {
    if (runGitRaw(repoRoot, ["status", "--porcelain"]).trim().length > 0) {
      let headRef: string | null = "HEAD";
      try { runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]); } catch { headRef = null; }
      return resolvePolicyDiffForRange(repoRoot, headRef, null, workingCopyPolicy, options);
    }
    const { targetRef } = resolveDefaultBranchAndTarget(repoRoot);
    return resolvePolicyDiffForRange(repoRoot, getMergeBase(repoRoot, targetRef, "HEAD"), "HEAD", undefined, options);
  } catch { return undefined; }
}
