import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { OwlGatePolicy } from "../../../contracts/index.js";
import { resolvePackagedAsset } from "../../../adapters/fs/package-asset.js";
import {
  EMBEDDED_DEFAULT_POLICY_PATH,
  getEmbeddedDefaultPolicyRaw,
  loadPolicy,
  POLICY_REL_PATH,
  resolvePolicyForHook,
  type HookPolicyResolution,
  type LoadPolicyOptions,
  type PolicyLayerRawOverride,
  type PolicyLoadResult,
} from "../../../adapters/fs/policy.js";
import {
  getMergeBase,
  resolveCurrentBranch,
  resolveDefaultBranch,
  resolveDefaultTargetRef,
  runGit,
  runGitRaw,
} from "../../../adapters/git/index.js";
import { listOrcaWorktreeAgents, OrcaCliPort } from "../../../adapters/orca-cli/index.js";
import { inferAuthorFamily, type ChangedFileStat } from "../../../kernel/policy.js";
import type { PolicyRelaxationInput } from "../../../kernel/risk.js";
import type { OrcaPort, OrcaWorkerReadResult, OrcaWorktreeAgent } from "../../../ports/orca.js";
import type { CliRuntimeContext } from "../context.js";

export const SKIP_ESCAPE_COMMAND = 'owlgate review --skip --reason "<原因>"';

export function withSkipFooter(lines: readonly string[]): string {
  return `${[...lines, SKIP_ESCAPE_COMMAND].join("\n")}\n`;
}

export function isWorktreeTampered(repoRoot: string, expectedHeadSha: string): boolean {
  try {
    const curHead = runGit(repoRoot, ["rev-parse", "HEAD"]);
    if (curHead !== expectedHeadSha) return true;
    const status = runGitRaw(repoRoot, ["status", "--porcelain"]).trim();
    return status.length > 0;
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
  if (explicitBase) {
    try {
      return { baseSha: getMergeBase(repoRoot, explicitBase, headSha), usedRollingParentFallback: false };
    } catch {
      return { baseSha: null, usedRollingParentFallback: false };
    }
  }
  const currentBranch = knownBranch || resolveCurrentBranch(repoRoot);
  const defaultBranch = resolveDefaultBranch(repoRoot, currentBranch);
  const targetRef = resolveDefaultTargetRef(repoRoot, defaultBranch);
  if (targetRef !== currentBranch) {
    try {
      const mb = getMergeBase(repoRoot, targetRef, headSha);
      if (mb && mb !== headSha) {
        return { baseSha: mb, usedRollingParentFallback: false };
      }
    } catch {
    }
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
  try {
    return { baseSha: getMergeBase(repoRoot, targetRef, headSha), usedRollingParentFallback: false };
  } catch {
    return { baseSha: null, usedRollingParentFallback: false };
  }
}

export function resolveReviewBaseSha(
  repoRoot: string,
  headSha: string,
  explicitBase?: string,
  knownBranch?: string,
): string | null {
  return resolveReviewBaseDetails(repoRoot, headSha, explicitBase, knownBranch).baseSha;
}

export function collectRangeChangedFiles(
  repoRoot: string,
  baseSha: string,
  headSha: string,
): readonly ChangedFileStat[] {
  const raw = runGitRaw(repoRoot, ["diff", "-z", "--numstat", baseSha, headSha]);
  const tokens = raw.split("\0");
  const out: ChangedFileStat[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    const parts = entry.split("\t");
    if (parts.length < 3) continue;
    const added = parts[0] === "-" ? 0 : Number.parseInt(parts[0] ?? "0", 10) || 0;
    const deleted = parts[1] === "-" ? 0 : Number.parseInt(parts[1] ?? "0", 10) || 0;
    const pathPart = parts.slice(2).join("\t");
    if (pathPart === "") {
      const oldPath = tokens[i + 1];
      const newPath = tokens[i + 2];
      i += 2;
      const target = newPath || oldPath;
      if (target) out.push({ path: target, added, deleted });
    } else {
      out.push({ path: pathPart, added, deleted });
    }
  }
  return out;
}

export function loadReviewerPromptTemplate(repoRoot: string): string {
  const localPath = join(repoRoot, "prompts", "reviewer.md");
  if (existsSync(localPath)) return readFileSync(localPath, "utf8");
  const packaged = resolvePackagedAsset("prompts", "reviewer.md");
  if (packaged && existsSync(packaged)) return readFileSync(packaged, "utf8");
  return "# OwlGate Reviewer\nInspect base..head without modifying repository files, write JSON conclusion, then send worker_done.";
}

const SETTLED_WORKER_STATES = new Set(["succeeded", "failed", "completed", "stopped", "lost"]);
const SETTLED_DISPATCH_STATES = new Set(["completed", "failed", "closed"]);

function isWorkerSettled(read: OrcaWorkerReadResult): boolean {
  if (!read.ok) return false;
  if (read.outcome === "succeeded" || read.outcome === "failed") return true;
  if (read.workerState && SETTLED_WORKER_STATES.has(read.workerState)) return true;
  if (read.dispatchState && SETTLED_DISPATCH_STATES.has(read.dispatchState)) return true;
  if (read.activity === "done") return true;
  return false;
}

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
    if (enforceTamper && isWorktreeTampered(input.repoRoot, input.headSha)) {
      return { kind: "tampered" };
    }
    const read = await input.orca.workerRead({ dispatchId: input.dispatchId });
    if (enforceTamper && isWorktreeTampered(input.repoRoot, input.headSha)) {
      return { kind: "tampered" };
    }
    if (isWorkerSettled(read)) {
      return { kind: "settled", read };
    }
    if (read.ok && read.attention.includes("input") && input.runId) {
      const inbox = await input.orca.readInbox(`run:${input.runId}`);
      const q = inbox.find(
        (m) =>
          m.type === "question" &&
          (!m.dispatchId || m.dispatchId === input.dispatchId),
      );
      if (q) {
        return { kind: "question", read, questionBody: q.body };
      }
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise<void>((resolve) =>
      setTimeout(resolve, Math.min(input.pollIntervalMs, remaining)),
    );
  }
  return { kind: "timeout" };
}

export async function resolveSessionIdForTerminal(
  orca: OrcaPort,
  terminalHandle: string,
): Promise<string | null> {
  try {
    const info = await orca.showTerminal(terminalHandle);
    if (!info?.paneKey) return null;
    const agents = await orca.listAgents("current");
    const matched = agents.find((a) => a.paneKey === info.paneKey);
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
  if (ctx.orca?.listAgents) {
    try {
      return await ctx.orca.listAgents(worktreeId);
    } catch {
      return [];
    }
  }
  try {
    return listOrcaWorktreeAgents(worktreeId);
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
  if (explicit) {
    const termInfo = await lookupTerminalInfo(ctx, explicit);
    if (!termInfo?.paneKey) return { authorAgent: null, authorFamily: null };
    const agents = await listAgentsInWorktree(ctx, termInfo.worktreeId ?? "current");
    const matched = agents.find((a) => a.paneKey === termInfo.paneKey);
    const authorAgent = matched?.agent ?? null;
    return { authorAgent, authorFamily: inferAuthorFamily(authorAgent, matched?.model ?? null) };
  }
  let callerPane = env["ORCA_PANE_KEY"]?.trim() || undefined;
  let targetWorktree = "current";
  const envHandle = env["ORCA_TERMINAL_HANDLE"]?.trim() || undefined;
  if (!callerPane && envHandle) {
    const termInfo = await lookupTerminalInfo(ctx, envHandle);
    callerPane = termInfo?.paneKey;
    if (termInfo?.worktreeId) targetWorktree = termInfo.worktreeId;
  }
  const agents = await listAgentsInWorktree(ctx, targetWorktree);
  if (agents.length === 0) return { authorAgent: null, authorFamily: null };
  const hasCallerHint = Boolean(env["ORCA_PANE_KEY"]?.trim() || envHandle);
  const matched = hasCallerHint
    ? (callerPane ? agents.find((a) => a.paneKey === callerPane) : undefined)
    : (agents.find((a) => a.state === "working") ?? agents[0]);
  const authorAgent = matched?.agent ?? null;
  return { authorAgent, authorFamily: inferAuthorFamily(authorAgent, matched?.model ?? null) };
}

type GitTreeBlobResult =
  | { readonly status: "found"; readonly blobSha: string }
  | { readonly status: "absent" }
  | { readonly status: "broken"; readonly reason: string };

function resolveGitTreeBlob(repoRoot: string, ref: string, relPath: string): GitTreeBlobResult {
  const parts = relPath
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean)
    .map((seg) => ({ seg, fromSymlink: false }));
  const prefix: string[] = [];
  let hops = 0;
  while (parts.length > 0) {
    const item = parts.shift()!;
    const { seg, fromSymlink } = item;
    if (seg === ".") continue;
    if (seg === "..") {
      if (prefix.length === 0) {
        return { status: "broken", reason: `Symlink escapes repository at ${relPath}` };
      }
      prefix.pop();
      continue;
    }
    const candidate = [...prefix, seg].join("/");
    let line = "";
    try {
      line = runGitRaw(repoRoot, ["ls-tree", ref, "--", candidate]).trim();
    } catch {
      return fromSymlink
        ? { status: "broken", reason: `Broken symlink target ${candidate}` }
        : { status: "absent" };
    }
    if (!line) {
      return fromSymlink
        ? { status: "broken", reason: `Broken symlink target ${candidate}` }
        : { status: "absent" };
    }
    const m = /^(\d{6})\s+(\S+)\s+([0-9a-f]{40,})\t/.exec(line);
    if (!m) return { status: "broken", reason: `Unreadable tree entry at ${candidate}` };
    const mode = m[1]!;
    const kind = m[2]!;
    const sha = m[3]!;
    if (mode === "120000") {
      hops += 1;
      if (hops > 8) return { status: "broken", reason: `Symlink loop at ${relPath}` };
      let linkTarget = "";
      try {
        linkTarget = runGitRaw(repoRoot, ["cat-file", "blob", sha]).trim();
      } catch {
        return { status: "broken", reason: `Unreadable symlink at ${candidate}` };
      }
      if (!linkTarget || linkTarget.startsWith("/")) {
        return { status: "broken", reason: `Absolute or empty symlink at ${candidate}` };
      }
      const linkParts = linkTarget
        .split("/")
        .filter(Boolean)
        .map((s) => ({ seg: s, fromSymlink: true }));
      parts.unshift(...linkParts);
      continue;
    }
    if (parts.length > 0) {
      if (kind !== "tree") {
        return fromSymlink
          ? { status: "broken", reason: `Expected directory at ${candidate}` }
          : { status: "absent" };
      }
      prefix.push(seg);
    } else {
      if (kind !== "blob") {
        return fromSymlink
          ? { status: "broken", reason: `Expected blob at ${candidate}` }
          : { status: "absent" };
      }
      return { status: "found", blobSha: sha };
    }
  }
  return { status: "broken", reason: `Empty path at ${relPath}` };
}

export function readGitFileAtRef(
  repoRoot: string,
  ref: string,
  relPath: string,
): { readonly status: "found"; readonly raw: string; readonly blobSha: string } | { readonly status: "absent" } | { readonly status: "broken"; readonly reason: string } {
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
  if (packaged && existsSync(packaged)) {
    return { raw: readFileSync(packaged, "utf8"), path: packaged };
  }
  const embedded = getEmbeddedDefaultPolicyRaw();
  return embedded !== null ? { raw: embedded, path: EMBEDDED_DEFAULT_POLICY_PATH } : null;
}

function isOwlgateDevCheckoutAtRef(repoRoot: string, ref: string): boolean {
  const pkgEntry = readGitFileAtRef(repoRoot, ref, "package.json");
  if (pkgEntry.status !== "found") return false;
  try {
    return (JSON.parse(pkgEntry.raw) as { name?: unknown }).name === "owlgate";
  } catch {
    return false;
  }
}

function resolveRefPolicyOverrides(
  repoRoot: string,
  ref: string | null,
):
  | {
      readonly ok: true;
      readonly repoPolicyOverride: PolicyLayerRawOverride | null;
      readonly defaultPolicyOverride?: PolicyLayerRawOverride;
    }
  | { readonly ok: false; readonly path: string; readonly error: string } {
  let repoPolicyOverride: PolicyLayerRawOverride | null = null;
  let defaultPolicyOverride: PolicyLayerRawOverride | undefined;

  if (ref) {
    const repoEntry = readGitFileAtRef(repoRoot, ref, POLICY_REL_PATH);
    if (repoEntry.status === "broken") {
      return {
        ok: false,
        path: `${ref.slice(0, 7)}:${POLICY_REL_PATH}`,
        error: `Invalid policy at ${ref.slice(0, 7)}: ${repoEntry.reason}`,
      };
    }
    if (repoEntry.status === "found") {
      repoPolicyOverride = {
        raw: repoEntry.raw,
        path: `${ref.slice(0, 7)}:${POLICY_REL_PATH}`,
      };
    }

    const defEntry = readGitFileAtRef(repoRoot, ref, "policy/default.yaml");
    if (defEntry.status !== "absent" && isOwlgateDevCheckoutAtRef(repoRoot, ref)) {
      if (defEntry.status === "broken") {
        return {
          ok: false,
          path: `${ref.slice(0, 7)}:policy/default.yaml`,
          error: `Invalid policy at ${ref.slice(0, 7)}: ${defEntry.reason}`,
        };
      }
      defaultPolicyOverride = {
        raw: defEntry.raw,
        path: `${ref.slice(0, 7)}:policy/default.yaml`,
      };
    } else {
      const packaged = readPackagedDefaultOverride();
      if (!packaged) {
        return {
          ok: false,
          path: "policy/default.yaml",
          error: `Unable to load default policy for commit ${ref.slice(0, 7)}`,
        };
      }
      defaultPolicyOverride = packaged;
    }
  } else {
    const packaged = readPackagedDefaultOverride();
    if (packaged) defaultPolicyOverride = packaged;
  }

  return {
    ok: true,
    repoPolicyOverride,
    ...(defaultPolicyOverride ? { defaultPolicyOverride } : {}),
  };
}

export function loadPolicyForRef(
  repoRoot: string,
  ref: string | null,
  options?: LoadPolicyOptions,
): PolicyLoadResult {
  const resolved = resolveRefPolicyOverrides(repoRoot, ref);
  if (!resolved.ok) {
    return {
      ok: false,
      source: "repo",
      path: resolved.path,
      error: resolved.error,
      issues: [],
    };
  }
  return loadPolicy(repoRoot, {
    ...options,
    ...(resolved.defaultPolicyOverride ? { defaultPolicyOverride: resolved.defaultPolicyOverride } : {}),
    repoPolicyOverride: resolved.repoPolicyOverride,
  });
}

export function resolvePolicyForRef(
  repoRoot: string,
  ref: string | null,
  options?: LoadPolicyOptions,
):
  | {
      readonly ok: true;
      readonly policy: OwlGatePolicy;
      readonly hook: Extract<HookPolicyResolution, { passThrough: false }>;
    }
  | { readonly ok: false; readonly error: string } {
  const resolved = resolveRefPolicyOverrides(repoRoot, ref);
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }

  const hookRes = resolvePolicyForHook(repoRoot, {
    ...options,
    ...(resolved.defaultPolicyOverride ? { defaultPolicyOverride: resolved.defaultPolicyOverride } : {}),
    repoPolicyOverride: resolved.repoPolicyOverride,
  });
  if (hookRes.passThrough) {
    return { ok: false, error: hookRes.notifyBody };
  }
  return { ok: true, policy: hookRes.policy, hook: hookRes };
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
      "ls-tree",
      ref,
      "--",
      ".owlgate",
      "policy",
      POLICY_REL_PATH,
      "policy/default.yaml",
      "policy/l2-rules.yaml",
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
    const topDir = rel.split("/")[0]!;
    const dirEntry = entries.get(topDir);
    if (dirEntry && dirEntry.mode === "120000") {
      const resolved = resolveGitTreeBlob(repoRoot, ref, rel);
      return resolved.status === "found"
        ? resolved.blobSha
        : resolved.status === "broken"
          ? `broken:${rel}`
          : null;
    }
    const e = entries.get(rel);
    if (!e) return null;
    if (e.mode !== "120000" && e.kind === "blob") return e.sha;
    const resolved = resolveGitTreeBlob(repoRoot, ref, rel);
    return resolved.status === "found" ? resolved.blobSha : `broken:${rel}`;
  };
  const repoKey = keyFor(POLICY_REL_PATH) ?? "none";
  const rawDefaultKey = keyFor("policy/default.yaml");
  const defaultKey =
    rawDefaultKey !== null && isOwlgateDevCheckoutAtRef(repoRoot, ref)
      ? rawDefaultKey
      : "packaged:policy";
  const policyKey = `${repoKey}|${defaultKey}`;
  const l2Key = keyFor("policy/l2-rules.yaml") ?? "packaged:l2";
  return { policyKey, l2Key };
}

export function resolvePolicyDiffForRange(
  repoRoot: string,
  baseSha: string | null,
  targetRef: string | null,
  workingCopyPolicy?: OwlGatePolicy,
  options?: LoadPolicyOptions,
): PolicyRelaxationInput | undefined {
  if (baseSha && targetRef !== null) {
    const prevKeys = resolveRefPolicyAndL2Keys(repoRoot, baseSha);
    const nextKeys = resolveRefPolicyAndL2Keys(repoRoot, targetRef);
    if (
      prevKeys &&
      nextKeys &&
      prevKeys.policyKey === nextKeys.policyKey &&
      prevKeys.l2Key === nextKeys.l2Key
    ) {
      return undefined;
    }
  }
  const prevRes = resolvePolicyForRef(repoRoot, baseSha, options);
  if (!prevRes.ok) return undefined;
  const prevL2 = readL2RulesRawAtRef(repoRoot, baseSha);
  if (targetRef !== null) {
    const nextRes = resolvePolicyForRef(repoRoot, targetRef, options);
    const nextL2 = readL2RulesRawAtRef(repoRoot, targetRef);
    const l2Changed = prevL2 !== nextL2;
    if (!nextRes.ok) return undefined;
    return {
      previous: prevRes.policy,
      next: nextRes.policy,
      ...(l2Changed ? { l2RulesRemovedOrWeakened: true } : {}),
    };
  }
  if (!workingCopyPolicy) return undefined;
  const workingL2Path = join(repoRoot, "policy", "l2-rules.yaml");
  const nextL2 = existsSync(workingL2Path)
    ? readFileSync(workingL2Path, "utf8")
    : readL2RulesRawAtRef(repoRoot, null);
  const normEol = (s: string | null): string | null => (s === null ? null : s.replace(/\r\n/g, "\n"));
  const l2Changed = normEol(prevL2) !== normEol(nextL2);
  return {
    previous: prevRes.policy,
    next: workingCopyPolicy,
    ...(l2Changed ? { l2RulesRemovedOrWeakened: true } : {}),
  };
}

export function resolvePreviewPolicyDiff(
  repoRoot: string,
  workingCopyPolicy: OwlGatePolicy,
  options?: LoadPolicyOptions,
): PolicyRelaxationInput | undefined {
  try {
    const dirty = runGitRaw(repoRoot, ["status", "--porcelain"]).trim().length > 0;
    if (dirty) {
      let headRef: string | null = "HEAD";
      try {
        runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]);
      } catch {
        headRef = null;
      }
      return resolvePolicyDiffForRange(repoRoot, headRef, null, workingCopyPolicy, options);
    }
    const defaultBranch = resolveDefaultBranch(repoRoot);
    const targetRef = resolveDefaultTargetRef(repoRoot, defaultBranch);
    const baseSha = getMergeBase(repoRoot, targetRef, "HEAD");
    return resolvePolicyDiffForRange(repoRoot, baseSha, "HEAD", undefined, options);
  } catch {
    return undefined;
  }
}
