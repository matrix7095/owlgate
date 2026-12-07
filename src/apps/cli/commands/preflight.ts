import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createForgeAdapter, resolveForgeToken } from "../../../adapters/forge/index.js";
import { loadL2RulesFromYaml } from "../../../adapters/fs/l2-rules.js";
import { resolvePackagedAsset } from "../../../adapters/fs/package-asset.js";
import { pushAttestationTag, runGit } from "../../../adapters/git/index.js";
import { WorktreePool } from "../../../adapters/git/pool.js";
import {
  detectContainerRuntime,
  executeReproOnce,
  planSandbox,
  verifyFindingEmpirically,
} from "../../../adapters/sandbox/index.js";
import type { SqliteLedger } from "../../../adapters/sqlite/ledger.js";
import { validateVerdict, type OwlGateConfig, type Verdict } from "../../../contracts/index.js";
import type { L2RuleSet } from "../../../kernel/classify.js";
import type { EmpiricalReproCheck } from "../../../kernel/settle.js";

export function runEmpiricalReproForVerdict(input: {
  readonly repoRoot: string;
  readonly baseSha: string;
  readonly headSha: string;
  readonly rawVerdict: unknown;
  readonly config: OwlGateConfig | null;
}): Map<string, EmpiricalReproCheck> {
  const empiricalChecks = new Map<string, EmpiricalReproCheck>();
  const parsedCheck = validateVerdict(input.rawVerdict);
  if (!parsedCheck.ok || parsedCheck.value.decision !== "REJECTED") {
    return empiricalChecks;
  }
  const reproFindings = parsedCheck.value.findings.filter(
    (f) => f.resolved !== true && (f.severity === "P0" || f.severity === "P1") && f.repro,
  );
  if (reproFindings.length === 0) {
    return empiricalChecks;
  }
  const pool = new WorktreePool(input.repoRoot);
  const headWt = pool.acquire({
    sha: input.headSha,
    ...(input.config?.setup?.command ? { setupCommand: input.config.setup.command } : {}),
    ...(input.config?.setup?.keep ? { keepDirs: input.config.setup.keep } : {}),
  });
  const baseWt = pool.acquire({
    sha: input.baseSha,
    ...(input.config?.setup?.command ? { setupCommand: input.config.setup.command } : {}),
    ...(input.config?.setup?.keep ? { keepDirs: input.config.setup.keep } : {}),
  });
  const runtime = detectContainerRuntime();
  const plan = planSandbox({
    ...(input.config?.sandbox?.image ? { image: input.config.sandbox.image } : {}),
    containerRuntimeAvailable: runtime !== null,
    ...(runtime ? { runtime } : {}),
    ...(input.config?.sandbox?.timeoutSec ? { timeoutSec: input.config.sandbox.timeoutSec } : {}),
  });
  try {
    for (const f of reproFindings) {
      empiricalChecks.set(
        f.id,
        verifyFindingEmpirically({
          findingId: f.id,
          repro: f.repro!,
          headWorktreePath: headWt.path,
          baseWorktreePath: baseWt.path,
          plan,
          ...(input.config?.setup?.env ? { allowedEnvKeys: input.config.setup.env } : {}),
        }),
      );
    }
  } finally {
    baseWt.release();
    headWt.release();
  }
  return empiricalChecks;
}

export function verifyPriorReprosFixed(input: {
  readonly repoRoot: string;
  readonly baseSha?: string;
  readonly headSha: string;
  readonly priorVerdict: Verdict;
  readonly priorFindings?: readonly Verdict["findings"][number][];
  readonly priorBlockingIds?: readonly string[];
  readonly config: OwlGateConfig | null;
}): {
  readonly stillFailingIds: readonly string[];
  readonly fixedIds: readonly string[];
  readonly inconclusiveIds: readonly string[];
} {
  const filterSet = input.priorBlockingIds !== undefined ? new Set(input.priorBlockingIds) : null;
  if (filterSet !== null && filterSet.size === 0) {
    return { stillFailingIds: [], fixedIds: [], inconclusiveIds: [] };
  }
  const sourceFindings = input.priorFindings ?? input.priorVerdict.findings;
  const targets = sourceFindings.filter(
    (f) =>
      f.resolved !== true &&
      (f.severity === "P0" || f.severity === "P1") &&
      Boolean(f.repro) &&
      (!filterSet || filterSet.has(f.id)),
  );
  if (targets.length === 0) {
    return { stillFailingIds: [], fixedIds: [], inconclusiveIds: [] };
  }
  const pool = new WorktreePool(input.repoRoot);
  const headWt = pool.acquire({
    sha: input.headSha,
    ...(input.config?.setup?.command ? { setupCommand: input.config.setup.command } : {}),
    ...(input.config?.setup?.keep ? { keepDirs: input.config.setup.keep } : {}),
  });
  let baseWt: ReturnType<WorktreePool["acquire"]> | null = null;
  const getBaseWt = () => {
    if (!input.baseSha) return null;
    if (!baseWt) {
      baseWt = pool.acquire({
        sha: input.baseSha,
        ...(input.config?.setup?.command ? { setupCommand: input.config.setup.command } : {}),
        ...(input.config?.setup?.keep ? { keepDirs: input.config.setup.keep } : {}),
      });
    }
    return baseWt;
  };
  const releaseBaseWt = () => {
    if (baseWt) {
      baseWt.release();
      baseWt = null;
    }
  };
  const runtime = detectContainerRuntime();
  const plan = planSandbox({
    ...(input.config?.sandbox?.image ? { image: input.config.sandbox.image } : {}),
    containerRuntimeAvailable: runtime !== null,
    ...(runtime ? { runtime } : {}),
    ...(input.config?.sandbox?.timeoutSec ? { timeoutSec: input.config.sandbox.timeoutSec } : {}),
  });
  const stillFailingIds: string[] = [];
  const fixedIds: string[] = [];
  const inconclusiveIds: string[] = [];
  const SHELL_OR_CONTAINER_ERROR_EXITS = new Set([125, 126, 127]);
  try {
    for (const f of targets) {
      // Run twice on head to catch intermittent regressions (matching verifyFindingEmpirically, F2).
      const run1 = executeReproOnce({
        worktreePath: headWt.path,
        repro: f.repro!,
        plan,
        ...(input.config?.setup?.env ? { allowedEnvKeys: input.config.setup.env } : {}),
      });
      if (run1.outcome === "reproduced") {
        stillFailingIds.push(f.id);
        continue;
      }
      if (run1.outcome !== "not_reproduced") {
        inconclusiveIds.push(f.id);
        continue;
      }
      const run2 = executeReproOnce({
        worktreePath: headWt.path,
        repro: f.repro!,
        plan,
        ...(input.config?.setup?.env ? { allowedEnvKeys: input.config.setup.env } : {}),
      });
      if (run2.outcome === "reproduced") {
        stillFailingIds.push(f.id);
        continue;
      }
      if (run2.outcome !== "not_reproduced" || run1.exitCode !== run2.exitCode) {
        inconclusiveIds.push(f.id);
        continue;
      }
      if (run1.exitCode === 0) {
        fixedIds.push(f.id);
        continue;
      }
      // For positive-match probes (expect.exit === 0, e.g. `git grep -q`), a healthy base and fixed head both exit non-zero;
      // verify head matches base's clean non-reproducing exit code before certifying fixed (F2).
      if (
        f.repro!.expect.exit === 0 &&
        run1.exitCode !== null &&
        !SHELL_OR_CONTAINER_ERROR_EXITS.has(run1.exitCode)
      ) {
        const bwt = getBaseWt();
        if (bwt) {
          const baseRun = executeReproOnce({
            worktreePath: bwt.path,
            repro: f.repro!,
            plan,
            ...(input.config?.setup?.env ? { allowedEnvKeys: input.config.setup.env } : {}),
          });
          if (baseRun.outcome === "not_reproduced" && baseRun.exitCode === run1.exitCode) {
            fixedIds.push(f.id);
            continue;
          }
        }
      }
      inconclusiveIds.push(f.id);
    }
  } finally {
    releaseBaseWt();
    headWt.release();
  }
  return { stillFailingIds, fixedIds, inconclusiveIds };
}

export function fetchPrRef(repoRoot: string, prNumber: string, forgeType: string): string {
  const remoteRef = forgeType === "gitlab" ? `merge-requests/${prNumber}/head` : `pull/${prNumber}/head`;
  const localRef = `refs/owlgate/pr-${prNumber}`;
  runGit(repoRoot, ["fetch", "origin", `${remoteRef}:${localRef}`]);
  return runGit(repoRoot, ["rev-parse", localRef]);
}

export async function postAttestPushAndRerun(input: {
  readonly repoRoot: string;
  readonly repoSlug: string;
  readonly headSha: string;
  readonly prNumber?: string;
  readonly noPushTag: boolean;
  readonly originUrl: string | null;
  readonly forgeType: "github" | "gitlab" | "gitea" | "generic-git";
  readonly baseUrl: string | null;
  readonly apiBaseUrl: string | null;
}): Promise<{ readonly tagPushed: boolean; readonly checkRerun: boolean }> {
  if (input.noPushTag || !input.originUrl) {
    return { tagPushed: false, checkRerun: false };
  }
  let tagPushed = false;
  try {
    pushAttestationTag(input.repoRoot, "origin", input.headSha);
    tagPushed = true;
  } catch {
    tagPushed = false;
  }
  let checkRerun = false;
  if (tagPushed && input.prNumber) {
    try {
      const adapter = createForgeAdapter({
        type: input.forgeType,
        repoSlug: input.repoSlug,
        baseUrl: input.baseUrl,
        apiBaseUrl: input.apiBaseUrl,
        token: resolveForgeToken(input.originUrl),
      });
      const r = await adapter.rerunCheck({ prRef: input.prNumber, headSha: input.headSha });
      checkRerun = r.triggered;
    } catch {
      checkRerun = false;
    }
  }
  return { tagPushed, checkRerun };
}

function packagedL2RulesPath(): string {
  const found = resolvePackagedAsset("policy", "l2-rules.yaml");
  if (!found) throw new Error("Built-in policy/l2-rules.yaml not found; refusing to classify with an empty L2 rule set.");
  return found;
}

export function loadDefaultL2Rules(repoRoot: string): L2RuleSet {
  const builtin = loadL2RulesFromYaml(packagedL2RulesPath());
  const repoPath = join(repoRoot, "policy", "l2-rules.yaml");
  if (!existsSync(repoPath) || resolve(repoPath) === resolve(packagedL2RulesPath())) return builtin;
  const repo = loadL2RulesFromYaml(repoPath);
  const merge = <T>(a: readonly T[], b: readonly T[]) => [
    ...a,
    ...b.filter((r) => !a.some((x) => JSON.stringify(x) === JSON.stringify(r))),
  ];
  return {
    version: 1,
    path_globs: merge(builtin.path_globs, repo.path_globs),
    command_patterns: merge(builtin.command_patterns, repo.command_patterns),
    change_types: merge(builtin.change_types, repo.change_types),
  };
}

function formatPreflightFailure(cmd: string, err: unknown): string {
  const e = err as {
    status?: number | null;
    signal?: string | null;
    stdout?: Buffer | string;
    stderr?: Buffer | string;
    message?: string;
  };
  const stdout = (
    typeof e?.stdout === "string"
      ? e.stdout
      : Buffer.isBuffer(e?.stdout)
        ? e.stdout.toString("utf8")
        : ""
  ).trim();
  const stderr = (
    typeof e?.stderr === "string"
      ? e.stderr
      : Buffer.isBuffer(e?.stderr)
        ? e.stderr.toString("utf8")
        : ""
  ).trim();
  let tail: string;
  if (stderr && stdout) {
    tail = `stderr: ${stderr.slice(-350)}\nstdout: ${stdout.slice(-450)}`;
  } else if (stderr || stdout) {
    tail = (stderr || stdout).slice(-800);
  } else {
    tail = String(e?.message ?? err).slice(-800);
  }
  const status =
    typeof e?.status === "number"
      ? `exit ${e.status}`
      : typeof e?.signal === "string"
        ? `signal ${e.signal}`
        : "error";
  return `preflight failed (${cmd}, ${status}): ${tail}`;
}

export function runPreflightCached(
  ledger: SqliteLedger,
  repoRoot: string,
  baseSha: string,
  headSha: string,
  treeSha: string,
  commands: readonly string[],
): { readonly passed: boolean; readonly summary: string; readonly cached: boolean } {
  if (commands.length === 0) {
    return { passed: true, summary: "no preflight commands configured", cached: true };
  }
  const cmdHash = createHash("sha256").update(commands.join("\n")).digest("hex");
  const hit = ledger.getPreflightCache({ repoRoot, baseSha, headSha, treeSha, cmdHash });
  if (hit && hit.passed) {
    return { passed: true, summary: hit.outputSummary, cached: true };
  }
  for (const cmd of commands) {
    try {
      execSync(cmd, { cwd: repoRoot, stdio: "pipe", timeout: 300_000, maxBuffer: 16 * 1024 * 1024 });
    } catch (err) {
      const summary = formatPreflightFailure(cmd, err);
      ledger.setPreflightCache({
        repoRoot,
        baseSha,
        headSha,
        treeSha,
        cmdHash,
        passed: false,
        outputSummary: summary,
        recordedAt: new Date().toISOString(),
      });
      return { passed: false, summary, cached: false };
    }
  }
  const summary = `passed ${commands.length} preflight command(s)`;
  ledger.setPreflightCache({
    repoRoot,
    baseSha,
    headSha,
    treeSha,
    cmdHash,
    passed: true,
    outputSummary: summary,
    recordedAt: new Date().toISOString(),
  });
  return { passed: true, summary, cached: false };
}
