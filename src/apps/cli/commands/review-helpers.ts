import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { validateOwlGatePolicy, type OwlGatePolicy } from "../../../contracts/index.js";
import { resolvePackagedAsset } from "../../../adapters/fs/package-asset.js";
import { POLICY_REL_PATH } from "../../../adapters/fs/policy.js";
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

export function resolveReviewBaseSha(
  repoRoot: string,
  headSha: string,
  explicitBase?: string,
  knownBranch?: string,
): string | null {
  if (explicitBase) {
    try {
      return getMergeBase(repoRoot, explicitBase, headSha);
    } catch {
      return null;
    }
  }
  const currentBranch = knownBranch || resolveCurrentBranch(repoRoot);
  const defaultBranch = resolveDefaultBranch(repoRoot, currentBranch);
  const targetRef = resolveDefaultTargetRef(repoRoot, defaultBranch);
  if (targetRef !== currentBranch) {
    try {
      const mb = getMergeBase(repoRoot, targetRef, headSha);
      if (mb && mb !== headSha) return mb;
    } catch {
    }
  }
  if (targetRef === currentBranch || targetRef === defaultBranch) {
    try {
      return runGit(repoRoot, ["rev-parse", "--verify", "-q", `${headSha}~1`]);
    } catch {
      return null;
    }
  }
  try {
    return getMergeBase(repoRoot, targetRef, headSha);
  } catch {
    return null;
  }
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

async function lookupPaneForHandle(
  ctx: Pick<CliRuntimeContext, "orca"> & { readonly cwd?: string },
  handle: string,
): Promise<string | undefined> {
  try {
    const info = ctx.orca?.showTerminal
      ? await ctx.orca.showTerminal(handle)
      : await new OrcaCliPort(ctx.cwd ? { defaultCwd: ctx.cwd } : {}).showTerminal(handle);
    return info?.paneKey?.trim() || undefined;
  } catch {
    return undefined;
  }
}

export async function resolveAuthor(
  ctx: Pick<CliRuntimeContext, "orca" | "env"> & { readonly cwd?: string },
  explicitFromTerminal?: string,
): Promise<{ readonly authorAgent: string | null; readonly authorFamily: string | null }> {
  let agents: readonly OrcaWorktreeAgent[] = [];
  if (ctx.orca?.listAgents) {
    try {
      agents = await ctx.orca.listAgents("current");
    } catch {
      agents = [];
    }
  } else {
    try {
      agents = listOrcaWorktreeAgents("current");
    } catch {
      agents = [];
    }
  }
  if (agents.length === 0) return { authorAgent: null, authorFamily: null };
  const env = ctx.env ?? process.env;
  const explicit = explicitFromTerminal?.trim();
  if (explicit) {
    const callerPane = await lookupPaneForHandle(ctx, explicit);
    const matched = callerPane ? agents.find((a) => a.paneKey === callerPane) : undefined;
    const authorAgent = matched?.agent ?? null;
    return { authorAgent, authorFamily: inferAuthorFamily(authorAgent, matched?.model ?? null) };
  }
  let callerPane = env["ORCA_PANE_KEY"]?.trim() || undefined;
  const envHandle = env["ORCA_TERMINAL_HANDLE"]?.trim() || undefined;
  if (!callerPane && envHandle) {
    callerPane = await lookupPaneForHandle(ctx, envHandle);
  }
  const hasCallerHint = Boolean(env["ORCA_PANE_KEY"]?.trim() || envHandle);
  const matched = hasCallerHint
    ? (callerPane ? agents.find((a) => a.paneKey === callerPane) : undefined)
    : (agents.find((a) => a.state === "working") ?? agents[0]);
  const authorAgent = matched?.agent ?? null;
  return { authorAgent, authorFamily: inferAuthorFamily(authorAgent, matched?.model ?? null) };
}

function readPolicyRawAtRef(repoRoot: string, ref: string | null): string | null {
  if (ref) {
    for (const rel of [POLICY_REL_PATH, "policy/default.yaml"]) {
      try {
        return runGitRaw(repoRoot, ["show", `${ref}:${rel}`]);
      } catch {
        // File absent in this revision; try next fallback.
      }
    }
  }
  const packaged = resolvePackagedAsset("policy", "default.yaml");
  return packaged && existsSync(packaged) ? readFileSync(packaged, "utf8") : null;
}

function parsePolicyRaw(raw: string): OwlGatePolicy | null {
  try {
    const checked = validateOwlGatePolicy(parseYaml(raw));
    return checked.ok ? checked.value : null;
  } catch {
    return null;
  }
}

export function resolvePolicyForRef(
  repoRoot: string,
  ref: string,
): { readonly ok: true; readonly policy: OwlGatePolicy } | { readonly ok: false; readonly error: string } {
  const raw = readPolicyRawAtRef(repoRoot, ref);
  if (!raw) {
    return { ok: false, error: `Unable to load policy for commit ${ref.slice(0, 7)}` };
  }
  try {
    const checked = validateOwlGatePolicy(parseYaml(raw));
    if (checked.ok) return { ok: true, policy: checked.value };
    return { ok: false, error: `Invalid policy at ${ref.slice(0, 7)}: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function readL2RulesRawAtRef(repoRoot: string, ref: string | null): string | null {
  if (ref) {
    try {
      return runGitRaw(repoRoot, ["show", `${ref}:policy/l2-rules.yaml`]);
    } catch {
      // File absent in this revision; fall back to packaged default.
    }
  }
  const packaged = resolvePackagedAsset("policy", "l2-rules.yaml");
  return packaged && existsSync(packaged) ? readFileSync(packaged, "utf8") : null;
}

export function resolvePolicyDiffForRange(
  repoRoot: string,
  baseSha: string | null,
  targetRef: string | null,
  workingCopyPolicy?: OwlGatePolicy,
): PolicyRelaxationInput | undefined {
  if (baseSha && targetRef !== null) {
    try {
      const touched = runGitRaw(repoRoot, [
        "diff",
        "--name-only",
        "--no-renames",
        baseSha,
        targetRef,
        "--",
        POLICY_REL_PATH,
        "policy/default.yaml",
        "policy/l2-rules.yaml",
      ]).trim();
      if (touched.length === 0) return undefined;
    } catch {
      // Fall through to explicit blob comparison.
    }
  }
  const prevRaw = readPolicyRawAtRef(repoRoot, baseSha);
  if (!prevRaw) return undefined;
  if (targetRef !== null) {
    const nextRaw = readPolicyRawAtRef(repoRoot, targetRef);
    const prevL2 = readL2RulesRawAtRef(repoRoot, baseSha);
    const nextL2 = readL2RulesRawAtRef(repoRoot, targetRef);
    const l2Changed = prevL2 !== nextL2;
    if (!nextRaw || (prevRaw === nextRaw && !l2Changed)) return undefined;
    const previous = parsePolicyRaw(prevRaw);
    const next = parsePolicyRaw(nextRaw);
    return previous && next
      ? { previous, next, ...(l2Changed ? { l2RulesRemovedOrWeakened: true } : {}) }
      : undefined;
  }
  if (!workingCopyPolicy) return undefined;
  const previous = parsePolicyRaw(prevRaw);
  if (!previous) return undefined;
  const prevL2 = readL2RulesRawAtRef(repoRoot, baseSha);
  const workingL2Path = join(repoRoot, "policy", "l2-rules.yaml");
  const nextL2 = existsSync(workingL2Path)
    ? readFileSync(workingL2Path, "utf8")
    : readL2RulesRawAtRef(repoRoot, null);
  const normEol = (s: string | null): string | null => (s === null ? null : s.replace(/\r\n/g, "\n"));
  const l2Changed = normEol(prevL2) !== normEol(nextL2);
  return { previous, next: workingCopyPolicy, ...(l2Changed ? { l2RulesRemovedOrWeakened: true } : {}) };
}

export function resolvePreviewPolicyDiff(
  repoRoot: string,
  workingCopyPolicy: OwlGatePolicy,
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
      return resolvePolicyDiffForRange(repoRoot, headRef, null, workingCopyPolicy);
    }
    const defaultBranch = resolveDefaultBranch(repoRoot);
    const targetRef = resolveDefaultTargetRef(repoRoot, defaultBranch);
    const baseSha = getMergeBase(repoRoot, targetRef, "HEAD");
    return resolvePolicyDiffForRange(repoRoot, baseSha, "HEAD");
  } catch {
    return undefined;
  }
}
