import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { runGit } from "./index.js";

const SLOT_NAMES = ["a", "b"] as const;
const LOCKFILES = [
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "uv.lock",
  "poetry.lock",
  "Cargo.lock",
  "go.sum",
];

export interface WorktreeLease {
  readonly slot: "a" | "b";
  readonly path: string;
  readonly release: () => void;
}

function hashLockfiles(worktreePath: string): string {
  const hash = createHash("sha256");
  for (const lf of LOCKFILES) {
    const p = join(worktreePath, lf);
    if (existsSync(p)) {
      hash.update(lf).update(readFileSync(p));
    }
  }
  return hash.digest("hex");
}

export class WorktreePool {
  readonly poolRoot: string;

  constructor(private readonly repoRoot: string) {
    this.poolRoot = join(repoRoot, ".owlgate", "pool");
  }

  private tryLockSlot(slot: "a" | "b"): string | null {
    mkdirSync(this.poolRoot, { recursive: true });
    const lockPath = join(this.poolRoot, `.${slot}.lock`);
    try {
      const fd = openSync(lockPath, "wx");
      writeFileSync(fd, `${process.pid}\n`, "utf8");
      closeSync(fd);
      return lockPath;
    } catch {
      return null;
    }
  }

  acquire(options: {
    readonly sha: string;
    readonly setupCommand?: string;
    readonly keepDirs?: readonly string[];
  }): WorktreeLease {
    let chosenSlot: "a" | "b" | null = null;
    let lockPath: string | null = null;

    for (const slot of SLOT_NAMES) {
      const lp = this.tryLockSlot(slot);
      if (lp) {
        chosenSlot = slot;
        lockPath = lp;
        break;
      }
    }
    if (!chosenSlot || !lockPath) {
      throw new Error("Both worktree pool slots (a, b) are currently busy.");
    }

    const worktreePath = join(this.poolRoot, chosenSlot);
    const release = (): void => {
      try {
        unlinkSync(lockPath!);
      } catch {
      }
    };

    try {
      if (!existsSync(join(worktreePath, ".git"))) {
        runGit(this.repoRoot, ["worktree", "add", "--detach", "--force", worktreePath, options.sha]);
      } else {
        runGit(worktreePath, ["checkout", "--detach", "--force", options.sha]);
      }

      const cleanArgs = ["clean", "-ffdx"];
      for (const keep of options.keepDirs ?? []) {
        cleanArgs.push("-e", keep);
      }
      runGit(worktreePath, cleanArgs);

      if (options.setupCommand) {
        const currentHash = hashLockfiles(worktreePath);
        const hashFile = join(this.poolRoot, `.${chosenSlot}.lockhash`);
        const prevHash = existsSync(hashFile) ? readFileSync(hashFile, "utf8").trim() : "";
        if (currentHash !== prevHash) {
          execSync(options.setupCommand, {
            cwd: worktreePath,
            stdio: "pipe",
            timeout: 300_000,
          });
          writeFileSync(hashFile, `${currentHash}\n`, "utf8");
        }
      }

      return { slot: chosenSlot, path: worktreePath, release };
    } catch (err) {
      release();
      throw err;
    }
  }
}
