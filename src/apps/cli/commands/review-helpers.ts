import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolvePackagedAsset } from "../../../adapters/fs/package-asset.js";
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
      return getMergeBase(repoRoot, explicitBase, "HEAD");
    } catch {
      return null;
    }
  }
  const currentBranch = knownBranch || resolveCurrentBranch(repoRoot);
  const defaultBranch = resolveDefaultBranch(repoRoot, currentBranch);
  const targetRef = resolveDefaultTargetRef(repoRoot, defaultBranch);
  if (targetRef !== currentBranch) {
    try {
      const mb = getMergeBase(repoRoot, targetRef, "HEAD");
      if (mb && mb !== headSha) return mb;
    } catch {
    }
  }
  if (targetRef === currentBranch || targetRef === defaultBranch) {
    try {
      return runGit(repoRoot, ["rev-parse", "--verify", "-q", "HEAD~1"]);
    } catch {
      return null;
    }
  }
  try {
    return getMergeBase(repoRoot, targetRef, "HEAD");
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

export async function resolveAuthor(
  ctx: Pick<CliRuntimeContext, "orca" | "env"> & { readonly cwd?: string },
  fromTerminal?: string,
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
  let callerPane = env["ORCA_PANE_KEY"]?.trim();
  const handle = fromTerminal?.trim() || env["ORCA_TERMINAL_HANDLE"]?.trim();
  if (!callerPane && handle) {
    try {
      const info = ctx.orca?.showTerminal
        ? await ctx.orca.showTerminal(handle)
        : await new OrcaCliPort(ctx.cwd ? { defaultCwd: ctx.cwd } : {}).showTerminal(handle);
      callerPane = info?.paneKey?.trim();
    } catch {
    }
  }
  const matched =
    (callerPane ? agents.find((a) => a.paneKey === callerPane) : undefined) ??
    agents.find((a) => a.state === "working") ??
    agents[0];
  const authorAgent = matched?.agent ?? null;
  return { authorAgent, authorFamily: inferAuthorFamily(authorAgent, matched?.model ?? null) };
}
