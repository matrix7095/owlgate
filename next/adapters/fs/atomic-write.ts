import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { runGit } from "../git/index.js";
import { sleepSyncMs } from "./file-lock.js";

const tryChmod = (p: string, mode: number | null): void => { if (mode !== null) try { chmodSync(p, mode); } catch {} };

/** Keeps the backup and the lock file out of the repository's status. */
export function ensureRepoBackupExcluded(repoRoot: string): void {
  try {
    const excludePath = resolve(repoRoot, runGit(repoRoot, ["rev-parse", "--git-path", "info/exclude"]));
    mkdirSync(dirname(excludePath), { recursive: true });
    const existing = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
    const lines = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
    const missing = [".owlgate/policy.yaml.bak", ".owlgate/policy.yaml.lock"].filter((p) => !lines.has(p));
    if (missing.length > 0) writeFileSync(excludePath, `${existing && !existing.endsWith("\n") ? `${existing}\n` : existing}${missing.join("\n")}\n`, "utf8");
  } catch {}
}

const RENAME_RETRY_WAITS_MS = [25, 50, 100, 200] as const;

/** File operations behind an atomic policy write; tests swap them to simulate failures. */
export interface AtomicWriteIo {
  readonly writeFile: (path: string, content: string, mode: number | null) => void;
  readonly rename: (from: string, to: string) => void;
  readonly sleepMs: (ms: number) => void;
}
const NODE_ATOMIC_WRITE_IO: AtomicWriteIo = {
  writeFile: (path, content, mode) => writeFileSync(path, content, mode !== null ? { encoding: "utf8", mode } : "utf8"),
  rename: (from, to) => renameSync(from, to),
  sleepMs: sleepSyncMs,
};

export function writePolicyFileAtomic(filePath: string, content: string, repoRootForExclude?: string, io: AtomicWriteIo = NODE_ATOMIC_WRITE_IO): void {
  mkdirSync(dirname(filePath), { recursive: true });
  let mode: number | null = null;
  if (existsSync(filePath)) {
    if (process.platform !== "win32") try { mode = statSync(filePath).mode & 0o777; } catch {}
    copyFileSync(filePath, `${filePath}.bak`); tryChmod(`${filePath}.bak`, mode);
    if (repoRootForExclude) ensureRepoBackupExcluded(repoRootForExclude);
  }
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    io.writeFile(tmpPath, content, mode); tryChmod(tmpPath, mode);
    // Windows virus scanners and indexers briefly hold freshly written files; give them time to let go.
    for (let attempt = 0; ; attempt++) {
      try { io.rename(tmpPath, filePath); return; }
      catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if ((code !== "EPERM" && code !== "EBUSY") || attempt >= RENAME_RETRY_WAITS_MS.length) throw err;
        io.sleepMs(RENAME_RETRY_WAITS_MS[attempt]!);
      }
    }
  } catch (err) { try { rmSync(tmpPath, { force: true }); } catch {} throw err; }
}
