import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { OwlGatePolicy } from "../../../contracts/index.js";
import { resolvePackagedAsset } from "../../../adapters/fs/package-asset.js";
import {
  EMBEDDED_DEFAULT_POLICY_PATH,
  getEmbeddedDefaultPolicyRaw,
  loadPolicy,
  parsePolicyOverlayFile,
  POLICY_REL_PATH,
  resolvePolicyForHook,
  type HookPolicyResolution,
  type LoadPolicyOptions,
  type PolicyLayerRawOverride,
  type PolicyLoadResult,
} from "../../../adapters/fs/policy.js";
import { findRedundantRepoOverrides } from "../../../adapters/fs/policy-writer.js";
import {
  getMergeBase,
  parseNumstatZ,
  resolveCurrentBranch,
  resolveDefaultBranch,
  resolveDefaultTargetRef,
  runGit,
  runGitRaw,
} from "../../../adapters/git/index.js";
import {
  deriveRetryRequestUUID,
  discoverOrcaModelCatalog,
  listOrcaWorktreeAgents,
  OrcaCliPort,
} from "../../../adapters/orca-cli/index.js";
import type { SqliteV1Store } from "../../../adapters/sqlite/store.js";
import {
  inferAuthorFamily,
  type AvailableModel,
  type ChangedFileStat,
  type ModelPick,
} from "../../../kernel/policy.js";
import type { PolicyRelaxationInput } from "../../../kernel/risk.js";
import type {
  OrcaPort,
  OrcaWorkerReadResult,
  OrcaWorkerStartRequest,
  OrcaWorkerStartResult,
  OrcaWorktreeAgent,
} from "../../../ports/orca.js";
import type { RoundRecord, RoundTrigger } from "../../../ports/store.js";
import type { CliRuntimeContext } from "../context.js";

export const SKIP_ESCAPE_COMMAND = 'owlgate review --skip --reason "<原因>"';
export const withSkipFooter = (lines: readonly string[]): string => `${[...lines, SKIP_ESCAPE_COMMAND].join("\n")}\n`;
export { parseNumstatZ };

export function isWorktreeTampered(repoRoot: string, expectedHeadSha: string): boolean {
  try {
    return (
      runGit(repoRoot, ["rev-parse", "HEAD"]) !== expectedHeadSha ||
      runGitRaw(repoRoot, ["status", "--porcelain"]).trim().length > 0
    );
  } catch {
    return true;
  }
}

export interface ResolvedReviewBase {
  readonly baseSha: string | null;
  readonly usedRollingParentFallback: boolean;
}

export function resolveReviewBaseDetails(
  repoRoot: string,
  headSha: string,
  explicitBase?: string,
  knownBranch?: string,
): ResolvedReviewBase {
  const tryBase = (ref: string): string | null => {
    try {
      return getMergeBase(repoRoot, ref, headSha);
    } catch {
      return null;
    }
  };
  if (explicitBase) return { baseSha: tryBase(explicitBase), usedRollingParentFallback: false };
  const currentBranch = knownBranch || resolveCurrentBranch(repoRoot);
  const defaultBranch = resolveDefaultBranch(repoRoot, currentBranch);
  const targetRef = resolveDefaultTargetRef(repoRoot, defaultBranch);
  if (targetRef !== currentBranch) {
    const mb = tryBase(targetRef);
    if (mb && mb !== headSha) return { baseSha: mb, usedRollingParentFallback: false };
  }
  if (targetRef === currentBranch || targetRef === defaultBranch) {
    try {
      return {
        baseSha: runGit(repoRoot, ["rev-parse", "--verify", "-q", `${headSha}~1`]),
        usedRollingParentFallback: true,
      };
    } catch {
      return { baseSha: null, usedRollingParentFallback: false };
    }
  }
  return { baseSha: tryBase(targetRef), usedRollingParentFallback: false };
}

export const collectRangeChangedFiles = (
  repoRoot: string,
  baseSha: string,
  headSha: string,
): readonly ChangedFileStat[] => parseNumstatZ(runGitRaw(repoRoot, ["diff", "-z", "--numstat", baseSha, headSha]));

export function loadPromptTemplate(_repoRoot: string, fileName: string, fallback: string): string {
  const packaged = resolvePackagedAsset("prompts", fileName);
  return packaged && existsSync(packaged) ? readFileSync(packaged, "utf8") : fallback;
}

export const hashPromptTemplate = (template: string): string =>
  createHash("sha256").update(template).digest("hex").slice(0, 12);

export const loadReviewerPromptTemplate = (repoRoot: string): string =>
  loadPromptTemplate(
    repoRoot,
    "reviewer.md",
    "# OwlGate Reviewer\n" +
      "Inspect base..head without modifying repository files, write JSON conclusion, then send worker_done.",
  );

const FAKE_OPTIONAL_ORCA_METHODS = new Set(["checkMessages", "workerRelease", "workerStop"]);

export function resolveOrcaPort(
  ctx: CliRuntimeContext,
  repoRoot: string,
): { readonly orca: OrcaPort; readonly isFake: boolean } {
  const fallback = new OrcaCliPort({ defaultCwd: repoRoot });
  if (!ctx.orca) return { orca: fallback, isFake: false };
  const partial = ctx.orca as Record<string, unknown>;
  const orca = new Proxy(fallback, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && typeof partial[prop] === "function") {
        return (partial[prop] as (...a: unknown[]) => unknown).bind(partial);
      }
      if (typeof prop === "string" && FAKE_OPTIONAL_ORCA_METHODS.has(prop)) {
        return undefined;
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });
  return { orca, isFake: true };
}

export async function listAvailableModels(
  orca: Pick<OrcaPort, "listInstalledAgents" | "listModels">,
): Promise<AvailableModel[]> {
  const out: AvailableModel[] = [];
  for (const a of await orca.listInstalledAgents()) {
    for (const m of await orca.listModels(a.id)) out.push({ agent: m.agent, model: m.model, family: m.family });
  }
  return out;
}

export async function resolveAvailableModelsFromCtx(ctx: CliRuntimeContext): Promise<AvailableModel[]> {
  try {
    if (ctx.orca?.listInstalledAgents && ctx.orca?.listModels) {
      return await listAvailableModels({
        listInstalledAgents: ctx.orca.listInstalledAgents.bind(ctx.orca),
        listModels: ctx.orca.listModels.bind(ctx.orca),
      });
    }
    return discoverOrcaModelCatalog().map((m) => ({ agent: m.agent, model: m.model, family: m.family }));
  } catch {
    return [];
  }
}

export function detectRedundantRepoKeys(
  repoRoot: string,
  layers: { readonly global?: string | null | undefined; readonly repo?: string | null | undefined },
  env?: NodeJS.ProcessEnv,
): string[] {
  if (!layers.repo) return [];
  const repoOverlay = parsePolicyOverlayFile(layers.repo, "repo");
  const lower = loadPolicy(repoRoot, {
    ...(env ? { env } : {}),
    globalPolicyPath: layers.global ?? null,
    repoPolicyOverride: null,
  });
  return repoOverlay.ok && lower.ok ? findRedundantRepoOverrides(repoOverlay.overlay, lower.policy) : [];
}

export const countDecidedArbitrations = (store: SqliteV1Store, repo: string, reviewCaseId: string): number =>
  store
    .listCases({ role: "oracle", kind: "arbitrate", repo })
    .filter((c) => c.planPath === reviewCaseId && c.status === "decided").length;

const RELEASED_STATES = new Set(["released", "already_released", "release_pending"]);
const MAX_INBOX_DRAIN_BATCHES = 10;

function uniqueNonEmptyIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function collectTerminalDispatchIds(
  store: SqliteV1Store,
  caseId: string,
  terminalHandle: string,
  extraDispatchIds: readonly string[] = [],
): readonly string[] {
  const extraSet = new Set(uniqueNonEmptyIds(extraDispatchIds));
  const fromPriorRounds = store
    .listRounds(caseId)
    .filter((r) => r.terminalHandle === terminalHandle && r.orcaDispatchId && !extraSet.has(r.orcaDispatchId.trim()))
    .map((r) => r.orcaDispatchId!);
  return uniqueNonEmptyIds([...fromPriorRounds, ...extraDispatchIds]);
}

export async function teardownWorker(
  orca: OrcaPort,
  input: {
    readonly dispatchIds: readonly string[];
    readonly activeDispatchId?: string;
    readonly terminalHandle: string;
    readonly settled: boolean;
  },
): Promise<void> {
  const ids = uniqueNonEmptyIds([
    ...input.dispatchIds,
    ...(input.activeDispatchId ? [input.activeDispatchId] : []),
  ]);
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
    await orca.closeTerminal(input.terminalHandle, { tab: true }).catch(() => {});
    return;
  }

  const stopDispatchId = input.activeDispatchId?.trim() || ids[ids.length - 1];
  if (orca.workerStop && stopDispatchId) {
    const stop = await orca.workerStop({ dispatchId: stopDispatchId }).catch(() => null);
    if (stop?.processAction === "closed_agent_terminal") return;
    if (stop?.alreadySettled === true && (await releaseSettled())) return;
  } else if (!orca.workerStop && (await releaseSettled())) {
    return;
  }
  await orca.closeTerminal(input.terminalHandle, { tab: true }).catch(() => {});
}

export async function closeCaseLastTerminal(store: SqliteV1Store, orca: OrcaPort, caseId: string): Promise<void> {
  const rounds = store.listRounds(caseId);
  const handle = rounds[rounds.length - 1]?.terminalHandle ?? null;
  if (!handle) return;
  const dispatchIds = collectTerminalDispatchIds(store, caseId, handle);
  await teardownWorker(orca, { dispatchIds, terminalHandle: handle, settled: false });
}

export async function waitForTerminalTurnIdle(
  orca: OrcaPort,
  input: {
    readonly terminalHandle: string;
    readonly maxWaitMs: number;
    readonly pollIntervalMs: number;
    readonly repoRoot: string;
    readonly headSha: string | null;
    readonly checkTamper: boolean;
  },
): Promise<"idle" | "tampered"> {
  const info = await orca.showTerminal(input.terminalHandle).catch(() => null);
  if (!info || info.status === "closed" || !info.paneKey) return "idle";
  const worktree = info.worktreeId ?? "current";
  const deadline = Date.now() + Math.max(0, input.maxWaitMs);
  const stepMs = Math.max(1, Math.min(input.pollIntervalMs, 500));
  while (true) {
    if (input.checkTamper && input.headSha && isWorktreeTampered(input.repoRoot, input.headSha)) {
      return "tampered";
    }
    const agents = await orca.listAgents(worktree).catch(() => []);
    const matched = agents.find((a) => a.paneKey === info.paneKey);
    if (!matched || matched.state !== "working") return "idle";
    const remaining = deadline - Date.now();
    if (remaining <= 0) return "idle";
    await new Promise<void>((r) => setTimeout(r, Math.min(stepMs, remaining)));
  }
}

export async function drainOwnedRunInbox(
  orca: OrcaPort,
  input: {
    readonly runId: string | undefined;
    readonly fromTerminal: string | undefined;
    readonly ownedDispatchIds: ReadonlySet<string>;
    readonly repeekDelayMs?: number;
    readonly onForeignConsumed?: (messageIds: readonly string[], runId: string) => void;
  },
): Promise<number> {
  if (!orca.checkMessages || !input.runId || !input.fromTerminal || input.ownedDispatchIds.size === 0) {
    return 0;
  }
  const runId = input.runId;
  const terminal = input.fromTerminal;
  const isOwned = (m: { readonly type: string; readonly dispatchId?: string }): boolean =>
    Boolean(m.dispatchId && input.ownedDispatchIds.has(m.dispatchId)) && m.type !== "question";

  const drainPass = async (): Promise<number> => {
    let consumedCount = 0;
    for (let batch = 0; batch < MAX_INBOX_DRAIN_BATCHES; batch += 1) {
      const peek = await orca.checkMessages!({ runId, terminal, peek: true });
      if (!peek.ok || peek.messages.length === 0) break;
      if (!peek.messages.every(isOwned)) break;
      const consumed = await orca.checkMessages!({ runId, terminal, peek: false });
      if (!consumed.ok) break;
      const foreignIds = consumed.messages.filter((m) => !isOwned(m)).map((m) => m.id);
      if (foreignIds.length > 0) {
        if (input.onForeignConsumed) {
          input.onForeignConsumed(foreignIds, runId);
        } else {
          process.stderr.write(
            `[owlgate] consumed non-owlgate orchestration message(s) (${foreignIds.join(", ")}) from run ${runId}; inspect with: orca orchestration inbox --terminal run:${runId} --full\n`,
          );
        }
      }
      consumedCount += consumed.messages.length;
      if (consumed.messages.length === 0) break;
    }
    return consumedCount;
  };

  try {
    const first = await drainPass();
    if (first === 0 && input.repeekDelayMs && input.repeekDelayMs > 0) {
      await new Promise<void>((r) => setTimeout(r, input.repeekDelayMs));
      return await drainPass();
    }
    return first;
  } catch {
    return 0;
  }
}

export type WorkerPick = Pick<ModelPick, "agent" | "model" | "effort" | "family">;
type SessionBase = {
  readonly terminalHandle: string;
  readonly roundRecord: RoundRecord;
  readonly dispatchId: string;
  readonly ownedDispatchIds: readonly string[];
  readonly runId: string | undefined;
};

export type WorkerSessionResult<TConclusion> =
  | (SessionBase & {
      readonly ok: true;
      readonly conclusion: TConclusion;
      readonly sessionId: string | null;
    })
  | {
      readonly ok: false;
      readonly kind: "dispatch_failed";
      readonly errorMessage: string | undefined;
      readonly notes: readonly string[];
    }
  | (SessionBase & { readonly ok: false; readonly kind: "tampered" })
  | (SessionBase & { readonly ok: false; readonly kind: "timeout" })
  | (SessionBase & {
      readonly ok: false;
      readonly kind: "question";
      readonly questionBody: string;
    })
  | (SessionBase & { readonly ok: false; readonly kind: "invalid"; readonly errors: readonly string[] });

export async function runWorkerSessionLoop<TConclusion>(input: {
  readonly orca: OrcaPort;
  readonly startWorker: (req: OrcaWorkerStartRequest) => Promise<OrcaWorkerStartResult>;
  readonly store: SqliteV1Store;
  readonly repoRoot: string;
  readonly roundDir: string;
  readonly caseId: string;
  readonly round: number;
  readonly headSha: string | null;
  readonly trigger: RoundTrigger;
  readonly ruleIndex: number | null;
  readonly reason: string;
  readonly pick: WorkerPick;
  readonly cliVersion: string | null;
  readonly promptHash: string | null;
  readonly startedAt: string;
  readonly fromTerminal: string | undefined;
  readonly checkTamper: boolean;
  readonly timeoutMinutes: number;
  readonly pollIntervalMs: number;
  readonly retrySeedPrefix: string;
  readonly initialTerminal?: string | null;
  readonly initialRunId?: string | undefined;
  readonly initialSessionId?: string | null;
  readonly missingConclusionError: (conclusionPath: string) => string;
  readonly invalidJsonError: (errMsg: string) => string;
  readonly renderSpec: (conclusionPath: string, retryErrors?: readonly string[]) => string;
  readonly validateConclusion: (
    parsed: unknown,
  ) =>
    | { readonly ok: true; readonly conclusion: TConclusion }
    | { readonly ok: false; readonly errors: readonly string[] };
  readonly canRetryInvalid: (retryCount: number, errors: readonly string[]) => boolean;
}): Promise<WorkerSessionResult<TConclusion>> {
  mkdirSync(input.roundDir, { recursive: true });
  const specPath = join(input.roundDir, "spec.md");
  const conclusionPath = join(input.roundDir, "conclusion.json");
  let activeTerminal = input.initialTerminal ?? null;
  let activeRunId = input.initialRunId;
  let sessionId = input.initialSessionId ?? null;
  let retryCount = 0;
  let retryErrors: readonly string[] | undefined;
  const ownedDispatchIds: string[] = [];

  while (true) {
    if (existsSync(conclusionPath)) rmSync(conclusionPath, { force: true });
    writeFileSync(specPath, input.renderSpec(conclusionPath, retryErrors), "utf8");
    const seed = retryCount === 0 ? input.retrySeedPrefix : `${input.retrySeedPrefix}:retry${retryCount}`;
    const targetOpts = activeTerminal
      ? { terminal: activeTerminal }
      : { worktree: "current", model: input.pick.model, effort: input.pick.effort };
    const startRes = await input.startWorker({
      specPath,
      agent: input.pick.agent,
      ...targetOpts,
      ...(activeRunId ? { runId: activeRunId } : {}),
      retryRequestId: deriveRetryRequestUUID(seed),
      keepOpen: true,
      ...(input.fromTerminal ? { fromTerminal: input.fromTerminal } : {}),
      cwd: input.repoRoot,
    });
    const accepted = startRes.status === "ready" || startRes.recoverableStartUnknown;
    if (!accepted || !startRes.dispatchId || !startRes.terminal) {
      if (ownedDispatchIds.length > 0) {
        await drainOwnedRunInbox(input.orca, {
          runId: activeRunId,
          fromTerminal: input.fromTerminal,
          ownedDispatchIds: new Set(ownedDispatchIds),
        });
      }
      return {
        ok: false,
        kind: "dispatch_failed",
        errorMessage: startRes.errorMessage,
        notes: startRes.notes,
      };
    }

    activeTerminal = startRes.terminal;
    activeRunId = startRes.runId ?? activeRunId;
    const dispatchId = startRes.dispatchId;
    if (!ownedDispatchIds.includes(dispatchId)) ownedDispatchIds.push(dispatchId);
    sessionId = (await resolveSessionIdForTerminal(input.orca, activeTerminal)) ?? sessionId;
    const roundRecord: RoundRecord = {
      caseId: input.caseId,
      round: input.round,
      headSha: input.headSha,
      trigger: input.trigger,
      ruleIndex: input.ruleIndex,
      reason: input.reason,
      agent: input.pick.agent,
      model: input.pick.model,
      effort: input.pick.effort,
      family: input.pick.family,
      cliVersion: input.cliVersion,
      promptHash: input.promptHash,
      orcaRunId: activeRunId ?? null,
      orcaTaskId: startRes.taskId ?? null,
      orcaDispatchId: dispatchId,
      terminalHandle: activeTerminal,
      sessionId,
      result: null,
      startedAt: input.startedAt,
      endedAt: null,
    };
    input.store.upsertRound(roundRecord);

    const poll = await pollWorkerUntilDone({
      orca: input.orca,
      dispatchId,
      runId: activeRunId,
      repoRoot: input.repoRoot,
      headSha: input.headSha ?? "",
      checkTamper: input.checkTamper,
      timeoutMs: Math.round(input.timeoutMinutes * 60_000),
      pollIntervalMs: input.pollIntervalMs,
    });
    const base: SessionBase = {
      terminalHandle: activeTerminal,
      roundRecord,
      dispatchId,
      ownedDispatchIds: [...ownedDispatchIds],
      runId: activeRunId,
    };
    if (
      input.checkTamper &&
      input.headSha &&
      (poll.kind === "tampered" || isWorktreeTampered(input.repoRoot, input.headSha))
    ) {
      return { ok: false, kind: "tampered", ...base };
    }
    if (poll.kind === "timeout") return { ok: false, kind: "timeout", ...base };
    if (poll.kind === "question") {
      return { ok: false, kind: "question", questionBody: poll.questionBody ?? "", ...base };
    }

    let parsed: unknown = null;
    let parseErrors: string[] = [];
    if (!existsSync(conclusionPath)) parseErrors = [input.missingConclusionError(conclusionPath)];
    else {
      try {
        parsed = JSON.parse(readFileSync(conclusionPath, "utf8"));
      } catch (err) {
        parseErrors = [input.invalidJsonError(err instanceof Error ? err.message : String(err))];
      }
    }
    const validated =
      parseErrors.length === 0 ? input.validateConclusion(parsed) : ({ ok: false, errors: parseErrors } as const);
    if (!validated.ok) {
      if (input.canRetryInvalid(retryCount, validated.errors)) {
        const settleStatus = await waitForTerminalTurnIdle(input.orca, {
          terminalHandle: activeTerminal,
          maxWaitMs: Math.min(15_000, Math.max(input.pollIntervalMs * 8, 20)),
          pollIntervalMs: input.pollIntervalMs,
          repoRoot: input.repoRoot,
          headSha: input.headSha,
          checkTamper: input.checkTamper,
        });
        if (settleStatus === "tampered") {
          return { ok: false, kind: "tampered", ...base };
        }
        retryCount += 1;
        retryErrors = validated.errors;
        continue;
      }
      await drainOwnedRunInbox(input.orca, {
        runId: activeRunId,
        fromTerminal: input.fromTerminal,
        ownedDispatchIds: new Set(ownedDispatchIds),
      });
      return { ok: false, kind: "invalid", errors: validated.errors, ...base };
    }
    await drainOwnedRunInbox(input.orca, {
      runId: activeRunId,
      fromTerminal: input.fromTerminal,
      ownedDispatchIds: new Set(ownedDispatchIds),
    });
    return { ok: true, conclusion: validated.conclusion, sessionId, ...base };
  }
}

const SETTLED_WORKER_STATES = new Set(["succeeded", "failed", "completed", "stopped", "lost"]);
const SETTLED_DISPATCH_STATES = new Set(["completed", "failed", "closed"]);
const isWorkerSettled = (r: OrcaWorkerReadResult): boolean =>
  Boolean(
    r.ok &&
      (r.outcome === "succeeded" ||
        r.outcome === "failed" ||
        r.activity === "done" ||
        (r.workerState && SETTLED_WORKER_STATES.has(r.workerState)) ||
        (r.dispatchState && SETTLED_DISPATCH_STATES.has(r.dispatchState))),
  );

export interface PollWorkerOutcome {
  readonly kind: "settled" | "tampered" | "timeout" | "question";
  readonly read?: OrcaWorkerReadResult;
  readonly questionBody?: string;
}

export async function pollWorkerUntilDone(input: {
  readonly orca: OrcaPort;
  readonly dispatchId: string;
  readonly runId: string | undefined;
  readonly repoRoot: string;
  readonly headSha: string;
  readonly checkTamper?: boolean;
  readonly timeoutMs: number;
  readonly pollIntervalMs: number;
}): Promise<PollWorkerOutcome> {
  const enforceTamper = input.checkTamper !== false;
  const deadline = Date.now() + input.timeoutMs;
  while (Date.now() <= deadline) {
    if (enforceTamper && isWorktreeTampered(input.repoRoot, input.headSha)) return { kind: "tampered" };
    const read = await input.orca.workerRead({ dispatchId: input.dispatchId });
    if (enforceTamper && isWorktreeTampered(input.repoRoot, input.headSha)) return { kind: "tampered" };
    if (isWorkerSettled(read)) return { kind: "settled", read };
    if (read.ok && read.attention.includes("input") && input.runId) {
      const inbox = await input.orca.readInbox(`run:${input.runId}`);
      const q = inbox.find((m) => m.type === "question" && (!m.dispatchId || m.dispatchId === input.dispatchId));
      if (q) return { kind: "question", read, questionBody: q.body };
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise<void>((r) => setTimeout(r, Math.min(input.pollIntervalMs, remaining)));
  }
  return { kind: "timeout" };
}

export async function resolveSessionIdForTerminal(orca: OrcaPort, terminalHandle: string): Promise<string | null> {
  try {
    const info = await orca.showTerminal(terminalHandle);
    if (!info?.paneKey) return null;
    const matched = (await orca.listAgents("current")).find((a) => a.paneKey === info.paneKey);
    return matched?.sessionId ?? matched?.orcaSessionId ?? null;
  } catch {
    return null;
  }
}

async function lookupTerminalInfo(
  ctx: Pick<CliRuntimeContext, "orca"> & { readonly cwd?: string },
  handle: string,
): Promise<{ readonly paneKey?: string; readonly worktreeId?: string } | undefined> {
  try {
    const info = ctx.orca?.showTerminal
      ? await ctx.orca.showTerminal(handle)
      : await new OrcaCliPort(ctx.cwd ? { defaultCwd: ctx.cwd } : {}).showTerminal(handle);
    if (!info) return undefined;
    const paneKey = info.paneKey?.trim() || undefined;
    const worktreeId = info.worktreeId?.trim() || undefined;
    return { ...(paneKey ? { paneKey } : {}), ...(worktreeId ? { worktreeId } : {}) };
  } catch {
    return undefined;
  }
}

async function listAgentsInWorktree(
  ctx: Pick<CliRuntimeContext, "orca">,
  worktreeId: string,
): Promise<readonly OrcaWorktreeAgent[]> {
  try {
    return ctx.orca?.listAgents ? await ctx.orca.listAgents(worktreeId) : listOrcaWorktreeAgents(worktreeId);
  } catch {
    return [];
  }
}

export async function resolveAuthor(
  ctx: Pick<CliRuntimeContext, "orca" | "env"> & { readonly cwd?: string },
  explicitFromTerminal?: string,
): Promise<{ readonly authorAgent: string | null; readonly authorFamily: string | null }> {
  const env = ctx.env ?? process.env;
  const explicit = explicitFromTerminal?.trim();
  const envHandle = env["ORCA_TERMINAL_HANDLE"]?.trim() || undefined;
  let callerPane = explicit ? undefined : env["ORCA_PANE_KEY"]?.trim() || undefined;
  let targetWorktree = "current";
  const lookupHandle = explicit ?? (!callerPane ? envHandle : undefined);
  if (lookupHandle) {
    const termInfo = await lookupTerminalInfo(ctx, lookupHandle);
    callerPane = termInfo?.paneKey;
    if (termInfo?.worktreeId) targetWorktree = termInfo.worktreeId;
  }
  if (explicit && !callerPane) return { authorAgent: null, authorFamily: null };
  const agents = await listAgentsInWorktree(ctx, targetWorktree);
  const hasCallerHint = Boolean(explicit || env["ORCA_PANE_KEY"]?.trim() || envHandle);
  const matched = hasCallerHint
    ? callerPane
      ? agents.find((a) => a.paneKey === callerPane)
      : undefined
    : (agents.find((a) => a.state === "working") ?? agents[0]);
  const authorAgent = matched?.agent ?? null;
  return { authorAgent, authorFamily: inferAuthorFamily(authorAgent, matched?.model ?? null) };
}

type GitTreeBlobResult =
  | { readonly status: "found"; readonly blobSha: string }
  | { readonly status: "absent" }
  | { readonly status: "broken"; readonly reason: string };

function resolveGitTreeBlob(repoRoot: string, ref: string, relPath: string): GitTreeBlobResult {
  const parts = relPath.replace(/^\/+/, "").split("/").filter(Boolean).map((seg) => ({ seg, fromSymlink: false }));
  const prefix: string[] = [];
  let hops = 0;
  while (parts.length > 0) {
    const { seg, fromSymlink } = parts.shift()!;
    const failOrAbsent = (reason: string): GitTreeBlobResult =>
      fromSymlink ? { status: "broken", reason } : { status: "absent" };
    if (seg === ".") continue;
    if (seg === "..") {
      if (prefix.length === 0) return { status: "broken", reason: `Symlink escapes repository at ${relPath}` };
      prefix.pop();
      continue;
    }
    const candidate = [...prefix, seg].join("/");
    let line = "";
    try {
      line = runGitRaw(repoRoot, ["ls-tree", ref, "--", candidate]).trim();
    } catch {
      return failOrAbsent(`Broken symlink target ${candidate}`);
    }
    if (!line) return failOrAbsent(`Broken symlink target ${candidate}`);
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t/.exec(line);
    if (!m) return { status: "broken", reason: `Unreadable tree entry at ${candidate}` };
    const [, mode, kind, sha] = m;
    if (mode === "120000") {
      if (++hops > 8) return { status: "broken", reason: `Symlink loop at ${relPath}` };
      let linkTarget = "";
      try {
        linkTarget = runGitRaw(repoRoot, ["cat-file", "blob", sha!]).trim();
      } catch {
        return { status: "broken", reason: `Unreadable symlink at ${candidate}` };
      }
      if (!linkTarget || linkTarget.startsWith("/")) {
        return { status: "broken", reason: `Absolute or empty symlink at ${candidate}` };
      }
      parts.unshift(...linkTarget.split("/").filter(Boolean).map((s) => ({ seg: s, fromSymlink: true })));
      continue;
    }
    if (parts.length > 0) {
      if (kind !== "tree") return failOrAbsent(`Expected directory at ${candidate}`);
      prefix.push(seg);
    } else {
      return kind !== "blob" ? failOrAbsent(`Expected blob at ${candidate}`) : { status: "found", blobSha: sha! };
    }
  }
  return { status: "broken", reason: `Empty path at ${relPath}` };
}

export function readGitFileAtRef(
  repoRoot: string,
  ref: string,
  relPath: string,
):
  | { readonly status: "found"; readonly raw: string; readonly blobSha: string }
  | { readonly status: "absent" }
  | { readonly status: "broken"; readonly reason: string } {
  const res = resolveGitTreeBlob(repoRoot, ref, relPath);
  if (res.status !== "found") return res;
  try {
    return { status: "found", raw: runGitRaw(repoRoot, ["cat-file", "blob", res.blobSha]), blobSha: res.blobSha };
  } catch {
    return { status: "broken", reason: `Unable to read blob ${res.blobSha}` };
  }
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
  try {
    return (JSON.parse(pkg.raw) as { name?: unknown }).name === "owlgate";
  } catch {
    return false;
  }
}

type RefLoadOverrides = Pick<LoadPolicyOptions, "repoPolicyOverride" | "defaultPolicyOverride">;

function resolveRefPolicyOverrides(
  repoRoot: string,
  ref: string | null,
):
  | { readonly ok: true; readonly loadOverrides: RefLoadOverrides }
  | { readonly ok: false; readonly path: string; readonly error: string } {
  let repoPolicyOverride: PolicyLayerRawOverride | null = null;
  let defaultPolicyOverride: PolicyLayerRawOverride | undefined;
  if (ref) {
    const short = ref.slice(0, 7);
    const repoEntry = readGitFileAtRef(repoRoot, ref, POLICY_REL_PATH);
    if (repoEntry.status === "broken") {
      return {
        ok: false,
        path: `${short}:${POLICY_REL_PATH}`,
        error: `Invalid policy at ${short}: ${repoEntry.reason}`,
      };
    }
    if (repoEntry.status === "found") repoPolicyOverride = { raw: repoEntry.raw, path: `${short}:${POLICY_REL_PATH}` };
    const defEntry = readGitFileAtRef(repoRoot, ref, "policy/default.yaml");
    if (defEntry.status !== "absent" && isOwlgateDevCheckoutAtRef(repoRoot, ref)) {
      if (defEntry.status === "broken") {
        return {
          ok: false,
          path: `${short}:policy/default.yaml`,
          error: `Invalid policy at ${short}: ${defEntry.reason}`,
        };
      }
      defaultPolicyOverride = { raw: defEntry.raw, path: `${short}:policy/default.yaml` };
    } else {
      const packaged = readPackagedDefaultOverride();
      if (!packaged) {
        return {
          ok: false,
          path: "policy/default.yaml",
          error: `Unable to load default policy for commit ${short}`,
        };
      }
      defaultPolicyOverride = packaged;
    }
  } else {
    defaultPolicyOverride = readPackagedDefaultOverride() ?? undefined;
  }
  return {
    ok: true,
    loadOverrides: { repoPolicyOverride, ...(defaultPolicyOverride ? { defaultPolicyOverride } : {}) },
  };
}

export function loadPolicyForRef(repoRoot: string, ref: string | null, options?: LoadPolicyOptions): PolicyLoadResult {
  const res = resolveRefPolicyOverrides(repoRoot, ref);
  if (!res.ok) return { ok: false, source: "repo", path: res.path, error: res.error, issues: [] };
  return loadPolicy(repoRoot, { ...options, ...res.loadOverrides });
}

type ActiveHookPolicy = Extract<HookPolicyResolution, { passThrough: false }>;

export function resolvePolicyForRef(
  repoRoot: string,
  ref: string | null,
  options?: LoadPolicyOptions,
):
  | { readonly ok: true; readonly policy: OwlGatePolicy; readonly hook: ActiveHookPolicy }
  | { readonly ok: false; readonly error: string } {
  const res = resolveRefPolicyOverrides(repoRoot, ref);
  if (!res.ok) return { ok: false, error: res.error };
  const hook = resolvePolicyForHook(repoRoot, { ...options, ...res.loadOverrides });
  return hook.passThrough ? { ok: false, error: hook.notifyBody } : { ok: true, policy: hook.policy, hook };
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

function resolveRefPolicyAndL2Keys(
  repoRoot: string,
  ref: string,
): { readonly policyKey: string; readonly l2Key: string } | null {
  let out = "";
  try {
    out = runGitRaw(repoRoot, [
      "ls-tree", ref, "--", ".owlgate", "policy", POLICY_REL_PATH, "policy/default.yaml", "policy/l2-rules.yaml",
    ]).trim();
  } catch {
    return null;
  }
  const entries = new Map<string, { readonly mode: string; readonly kind: string; readonly sha: string }>();
  for (const line of out.split(/\r?\n/)) {
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t(.+)$/.exec(line);
    if (m) entries.set(m[4]!, { mode: m[1]!, kind: m[2]!, sha: m[3]! });
  }
  const keyFor = (rel: string): string | null => {
    const dirEntry = entries.get(rel.split("/")[0]!);
    if (dirEntry?.mode === "120000") {
      const r = resolveGitTreeBlob(repoRoot, ref, rel);
      return r.status === "found" ? r.blobSha : r.status === "broken" ? `broken:${rel}` : null;
    }
    const e = entries.get(rel);
    if (!e) return null;
    if (e.mode !== "120000" && e.kind === "blob") return e.sha;
    const r = resolveGitTreeBlob(repoRoot, ref, rel);
    return r.status === "found" ? r.blobSha : `broken:${rel}`;
  };
  const repoKey = keyFor(POLICY_REL_PATH) ?? "none";
  const rawDefaultKey = keyFor("policy/default.yaml");
  const isDev = rawDefaultKey !== null && isOwlgateDevCheckoutAtRef(repoRoot, ref);
  return {
    policyKey: `${repoKey}|${isDev ? rawDefaultKey : "packaged:policy"}`,
    l2Key: keyFor("policy/l2-rules.yaml") ?? "packaged:l2",
  };
}

export function resolvePolicyDiffForRange(
  repoRoot: string,
  baseSha: string | null,
  targetRef: string | null,
  workingCopyPolicy?: OwlGatePolicy,
  options?: LoadPolicyOptions,
): PolicyRelaxationInput | undefined {
  if (baseSha && targetRef !== null) {
    const prevK = resolveRefPolicyAndL2Keys(repoRoot, baseSha);
    const nextK = resolveRefPolicyAndL2Keys(repoRoot, targetRef);
    if (prevK && nextK && prevK.policyKey === nextK.policyKey && prevK.l2Key === nextK.l2Key) return undefined;
  }
  const prevRes = resolvePolicyForRef(repoRoot, baseSha, options);
  if (!prevRes.ok) return undefined;
  const prevL2 = readL2RulesRawAtRef(repoRoot, baseSha);
  if (targetRef !== null) {
    const nextRes = resolvePolicyForRef(repoRoot, targetRef, options);
    if (!nextRes.ok) return undefined;
    const l2Changed = prevL2 !== readL2RulesRawAtRef(repoRoot, targetRef);
    return { previous: prevRes.policy, next: nextRes.policy, ...(l2Changed ? { l2RulesRemovedOrWeakened: true } : {}) };
  }
  if (!workingCopyPolicy) return undefined;
  const workingL2Path = join(repoRoot, "policy", "l2-rules.yaml");
  const nextL2 = existsSync(workingL2Path) ? readFileSync(workingL2Path, "utf8") : readL2RulesRawAtRef(repoRoot, null);
  const norm = (s: string | null) => (s === null ? null : s.replace(/\r\n/g, "\n"));
  return {
    previous: prevRes.policy,
    next: workingCopyPolicy,
    ...(norm(prevL2) !== norm(nextL2) ? { l2RulesRemovedOrWeakened: true } : {}),
  };
}

export function resolvePreviewPolicyDiff(
  repoRoot: string,
  workingCopyPolicy: OwlGatePolicy,
  options?: LoadPolicyOptions,
): PolicyRelaxationInput | undefined {
  try {
    if (runGitRaw(repoRoot, ["status", "--porcelain"]).trim().length > 0) {
      let headRef: string | null = "HEAD";
      try {
        runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]);
      } catch {
        headRef = null;
      }
      return resolvePolicyDiffForRange(repoRoot, headRef, null, workingCopyPolicy, options);
    }
    const targetRef = resolveDefaultTargetRef(repoRoot, resolveDefaultBranch(repoRoot));
    return resolvePolicyDiffForRange(repoRoot, getMergeBase(repoRoot, targetRef, "HEAD"), "HEAD", undefined, options);
  } catch {
    return undefined;
  }
}
