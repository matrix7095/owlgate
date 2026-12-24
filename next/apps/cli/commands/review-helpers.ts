import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolvePackagedAsset } from "../../../adapters/fs/package-asset.js";
import { loadPolicy, parsePolicyOverlayFile } from "../../../adapters/fs/policy.js";
import { findRedundantRepoOverrides } from "../../../adapters/fs/policy-writer.js";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import type { OrcaWorkerStartRequest, OrcaWorkerStartResult } from "../../../ports/orca.js";
import type { CaseRecord, RoundRecord } from "../../../ports/store.js";
import { runWorker, type WorkerJob, type WorkerPick, type WorkerSessionResult } from "../../../usecases/worker/run.js";
import { withProjectScope, type ProjectScope } from "../../shared/project-scope.js";
import type { CliRuntimeContext } from "../context.js";

/** The old path of the modules below. It goes away with its last importer in src/. */
export {
  collectDirtyFileStats, collectDirtySurvivingPaths, countFileLines, isWorktreeTampered,
} from "../../../adapters/git/dirty.js";
export { parseNumstatZ } from "../../../kernel/git-output.js";
export { mergeFindings } from "../../../kernel/findings.js";
export { resolveAuthor } from "../../../usecases/author.js";
export { discoverAvailableModels, discoverAvailableModelsFromCtx, listAvailableModels, resolveModelCatalogStateDir, type ModelDiscoveryResult } from "../../../usecases/models.js";
export { resolveForgeSafe, writeCommitStatusSafe, type ForgeStatusWriteSummary } from "../../../usecases/publish.js";
export { countDecidedArbitrations, makeCaseRecord, makeRoundRecord } from "../../../usecases/records.js";
export { notAGitRepoMessage, resolveRepoContext, tryResolveRepoContext, tryResolveRepoRoot } from "../../../usecases/repo.js";
export { resolveOrcaPort } from "../../../usecases/runtime.js";
export { drainOwnedRunInbox, watchCompletion } from "../../../usecases/worker/mail.js";
export { pollWorkerUntilDone, type PollWorkerOutcome } from "../../../usecases/worker/poll.js";
export { closeCaseTerminals, collectTerminalDispatchIds, stopRecoveredInterruptedWorkers, teardownAndDrainWorker, teardownWorker } from "../../../usecases/worker/release.js";
export { PAUSED, type SessionBase, type WorkerPick, type WorkerSessionResult } from "../../../usecases/worker/run.js";
export { isWorkerHandleAlive, resolveProviderSessionIdForRound, resolveProviderSessionIdForTerminal, waitForTerminalTurnIdle } from "../../../usecases/worker/terminal.js";
export {
  collectRangeChangedFiles, collectRangeSurvivingPaths, loadPolicyForRef, readGitFileAtRef,
  resolvePolicyDiffForRange, resolvePolicyForRef, resolvePreviewPolicyDiff, resolveReviewBaseDetails, type ResolvedReviewBase,
} from "../../shared/git-policy-ref.js";

/** The old call of `runWorker`, for the commands and tests that still use it. */
export function runWorkerSessionLoop<T>(input: Omit<WorkerJob<T>, "identity" | "retrySeed" | "from" | "deadlineMs" | "label" | "title" | "resume" | "missing" | "malformed" | "render" | "check" | "mayRetry"> & {
  readonly startWorker: (request: OrcaWorkerStartRequest) => Promise<OrcaWorkerStartResult>; readonly pick: WorkerPick; readonly retrySeedPrefix: string;
  readonly fromTerminal: string | undefined; readonly deadlineMs?: number; readonly workerTitle?: string; readonly workerLabel?: string;
  readonly initialTerminal?: string | null; readonly initialRunId?: string | undefined; readonly initialSessionId?: string | null;
  readonly missingConclusionError: WorkerJob<T>["missing"]; readonly invalidJsonError: WorkerJob<T>["malformed"]; readonly renderSpec: WorkerJob<T>["render"];
  readonly validateConclusion: WorkerJob<T>["check"]; readonly canRetryInvalid: WorkerJob<T>["mayRetry"];
} & Pick<RoundRecord, "caseId" | "round" | "headSha" | "trigger" | "ruleIndex" | "reason" | "cliVersion" | "promptHash" | "startedAt">): Promise<WorkerSessionResult<T>> {
  const { caseId, round, headSha, trigger, ruleIndex, reason, pick, cliVersion, promptHash, startedAt, orca, startWorker } = input;
  return runWorker<T>({
    ...input, orca: new Proxy(orca, { get: (target, name) => name === "workerStart" ? startWorker : bound(target, name) }),
    identity: { caseId, round, headSha, trigger, ruleIndex, reason, pick, cliVersion: cliVersion ?? null, promptHash: promptHash ?? null, startedAt }, retrySeed: input.retrySeedPrefix, from: input.fromTerminal,
    deadlineMs: input.deadlineMs ?? Date.now() + Math.round(input.timeoutMinutes * 60_000), label: input.workerLabel ?? "reviewer", ...(input.workerTitle ? { title: input.workerTitle } : {}),
    resume: { terminal: input.initialTerminal ?? null, runId: input.initialRunId, sessionId: input.initialSessionId ?? null },
    missing: input.missingConclusionError, malformed: input.invalidJsonError, render: input.renderSpec, check: input.validateConclusion, mayRetry: input.canRetryInvalid,
  });
}
const bound = (target: object, name: string | symbol): unknown => {
  const value: unknown = Reflect.get(target, name);
  return typeof value === "function" ? value.bind(target) : value;
};

export function withV1Store<T>(dbPathOrCtx: string | CliRuntimeContext, fn: (store: SqliteV1Store) => T): T {
  const store = new SqliteV1Store(typeof dbPathOrCtx === "string" ? dbPathOrCtx : (dbPathOrCtx.v1DbPath ?? defaultV1DbPath()));
  try { return fn(store); } finally { store.close(); }
}

export function parseTimeoutFlag(raw: string | boolean | undefined): { readonly ok: true; readonly minutes: number | undefined } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, minutes: undefined };
  if (typeof raw !== "string") return { ok: false, message: "Flag --timeout requires a positive number of minutes." };
  const minutes = /^\s*(?:\d+(?:\.\d+)?|\.\d+)\s*$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isFinite(minutes) && minutes > 0 ? { ok: true, minutes } : { ok: false, message: `Invalid --timeout "${raw}" (expected a positive number of minutes).` };
}

export const loadPromptTemplate = (repoRoot: string, fileName: string, fallback: string, scope?: ProjectScope): string => {
  const packaged = resolvePackagedAsset("prompts", fileName);
  const template = packaged && existsSync(packaged) ? readFileSync(packaged, "utf8") : fallback;
  return ["oracle-plan.md", "oracle-decide.md", "reviewer.md"].includes(fileName) ? withProjectScope(repoRoot, template, scope) : template;
};
export const hashPromptTemplate = (template: string): string => createHash("sha256").update(template).digest("hex").slice(0, 12);
export const loadReviewerPromptTemplate = (repoRoot: string, scope?: ProjectScope): string =>
  loadPromptTemplate(repoRoot, "reviewer.md", "# OwlGate Reviewer\nInspect base..head without modifying repository files, write JSON conclusion, then send worker_done without stating a verdict.", scope);

export function resolveApprovedPlanPath(stateDir: string, plan: CaseRecord): string | null {
  if (!plan.planPath) return null;
  if (!plan.planHash || !/^[a-f0-9]{64}$/.test(plan.planHash)) return plan.planPath;
  const snapshot = plan.kind === "plan" ? [join(stateDir, "cases", plan.caseId, `round-${plan.round}`, "plan-snapshot.md")] : [];
  for (const path of [...snapshot, plan.planPath]) {
    try { if (createHash("sha256").update(readFileSync(path)).digest("hex") === plan.planHash) return path; } catch {}
  }
  throw new Error(`Approved plan unavailable or changed for ${plan.caseId}. Run owlgate oracle plan again with --force.`);
}

export function detectRedundantRepoKeys(
  repoRoot: string, layers: { readonly global?: string | null | undefined; readonly repo?: string | null | undefined }, env?: NodeJS.ProcessEnv,
): string[] {
  if (!layers.repo) return [];
  const repoOverlay = parsePolicyOverlayFile(layers.repo, "repo");
  const lower = loadPolicy(repoRoot, { ...(env ? { env } : {}), globalPolicyPath: layers.global ?? null, repoPolicyOverride: null });
  return repoOverlay.ok && lower.ok ? findRedundantRepoOverrides(repoOverlay.overlay, lower.policy) : [];
}
