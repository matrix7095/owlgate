import { execFileSync, execSync } from "node:child_process";
import { resolveDefaultTargetRef, runGit } from "./index.js";
import { WorktreePool } from "./pool.js";

const LOCKFILE_SET = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "uv.lock",
  "poetry.lock",
  "Cargo.lock",
  "go.sum",
]);

const MANIFEST_SET = new Set([
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "requirements.txt",
]);

export interface MainDivergenceInfo {
  readonly targetRef: string;
  readonly mergeBase: string;
  readonly hasMergeConflict: boolean;
  readonly prTouchedFiles: readonly string[];
  readonly mainTouchedFiles: readonly string[];
  readonly lockfilesBothChanged: boolean;
  readonly mainChangedCallersOrDeps: boolean;
}

export function inspectMainBranchDivergence(
  repoRoot: string,
  defaultBranch: string,
  headSha: string,
): MainDivergenceInfo {
  let targetRef: string;
  try {
    runGit(repoRoot, ["fetch", "origin", defaultBranch]);
    runGit(repoRoot, ["rev-parse", "--verify", `refs/remotes/origin/${defaultBranch}^{commit}`]);
    targetRef = `origin/${defaultBranch}`;
  } catch {
    targetRef = resolveDefaultTargetRef(repoRoot, defaultBranch);
  }

  let mergeBase: string;
  try {
    mergeBase = runGit(repoRoot, ["merge-base", targetRef, headSha]);
  } catch {
    throw new Error(`Cannot find the merge-base of ${headSha} with ${targetRef}; fetch the default branch first.`);
  }
  const prTouchedFiles = runGit(repoRoot, ["diff", "--name-only", mergeBase, headSha])
    .split("\n")
    .filter(Boolean);
  const mainTouchedFiles = runGit(repoRoot, ["diff", "--name-only", mergeBase, targetRef])
    .split("\n")
    .filter(Boolean);

  let hasMergeConflict = false;
  try {
    execFileSync("git", ["merge-tree", "--write-tree", targetRef, headSha], {
      cwd: repoRoot,
      stdio: "pipe",
    });
  } catch {
    hasMergeConflict = true;
  }

  const prLocks = prTouchedFiles.filter((f) => LOCKFILE_SET.has(f.split("/").pop() ?? ""));
  const mainLocks = new Set(mainTouchedFiles.filter((f) => LOCKFILE_SET.has(f.split("/").pop() ?? "")));
  const lockfilesBothChanged = prLocks.some((f) => mainLocks.has(f));

  const mainChangedCallersOrDeps = mainTouchedFiles.some((f) =>
    MANIFEST_SET.has(f.split("/").pop() ?? ""),
  );

  return {
    targetRef,
    mergeBase,
    hasMergeConflict,
    prTouchedFiles,
    mainTouchedFiles,
    lockfilesBothChanged,
    mainChangedCallersOrDeps,
  };
}

export function rebasePrWithForceLease(input: {
  readonly repoRoot: string;
  readonly branch: string;
  readonly targetRef: string;
  readonly expectedRemoteSha: string;
}): { readonly ok: boolean; readonly newHeadSha: string | null; readonly reason: string } {
  try {
    runGit(input.repoRoot, ["rebase", input.targetRef, input.branch]);
  } catch {
    try {
      runGit(input.repoRoot, ["rebase", "--abort"]);
    } catch {
    }
    return {
      ok: false,
      newHeadSha: null,
      reason: "Rebase hit conflicts; aborted and handed back to author.",
    };
  }

  const newHeadSha = runGit(input.repoRoot, ["rev-parse", input.branch]);
  try {
    runGit(input.repoRoot, [
      "push",
      `--force-with-lease=${input.branch}:${input.expectedRemoteSha}`,
      "origin",
      input.branch,
    ]);
  } catch (err) {
    return {
      ok: false,
      newHeadSha,
      reason: `Rebased locally but --force-with-lease push failed: ${String(err)}`,
    };
  }
  return { ok: true, newHeadSha, reason: "Rebased and pushed with --force-with-lease." };
}

export function runCommandsOnMergedTree(input: {
  readonly repoRoot: string;
  readonly targetRef: string;
  readonly headSha: string;
  readonly commands: readonly string[];
  readonly keepDirs?: readonly string[];
}): { readonly ok: boolean; readonly reason: string } {
  const pool = new WorktreePool(input.repoRoot);
  const lease = pool.acquire({
    sha: input.headSha,
    ...(input.keepDirs ? { keepDirs: input.keepDirs } : {}),
  });
  try {
    runGit(lease.path, ["merge", "--no-commit", "--no-ff", input.targetRef]);
    for (const cmd of input.commands) {
      execSync(cmd, { cwd: lease.path, stdio: "pipe", timeout: 300_000 });
    }
    return { ok: true, reason: `Passed ${input.commands.length} command(s) on merged tree.` };
  } catch (err) {
    return { ok: false, reason: `Merged-tree check failed: ${String(err).slice(0, 400)}` };
  } finally {
    try {
      runGit(lease.path, ["merge", "--abort"]);
    } catch {
    }
    lease.release();
  }
}
