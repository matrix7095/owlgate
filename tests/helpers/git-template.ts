import { execFileSync } from "node:child_process";
import {
  appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync,
  rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export interface GitRepoTemplateOptions {
  readonly prefix?: string;
  readonly branch?: string;
  readonly email?: string;
  readonly name?: string;
  readonly files?: Readonly<Record<string, string>>;
  readonly commitMessage?: string;
  readonly setup?: (dir: string) => void;
}

export interface GitRepoTemplate {
  readonly dir: string;
  readonly headSha: string | null;
  readonly cleanup: () => void;
}

function resolveTestGitDirs(repoDir: string): { gitDir: string; commonDir: string } | null {
  const dotGit = join(repoDir, ".git");
  if (!existsSync(dotGit)) return null;
  if (statSync(dotGit).isDirectory()) return { gitDir: dotGit, commonDir: dotGit };
  const match = /^gitdir:\s*(.+)$/i.exec(readFileSync(dotGit, "utf8").trim());
  if (!match?.[1]) return null;
  const gitDir = resolve(repoDir, match[1].trim());
  const commonFile = join(gitDir, "commondir");
  const commonDir = existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, "utf8").trim()) : gitDir;
  return { gitDir, commonDir };
}

/** Independent test-only HEAD SHA reader (returns null for unborn repos). */
export function readHeadSha(repoDir: string): string | null {
  const dirs = resolveTestGitDirs(repoDir);
  if (!dirs) return null;
  const headPath = join(dirs.gitDir, "HEAD");
  if (!existsSync(headPath)) return null;
  const head = readFileSync(headPath, "utf8").trim();
  if (/^[0-9a-f]{40}$/i.test(head)) return head;
  if (!head.startsWith("ref:")) return null;
  const refName = head.slice(4).trim();
  const loosePath = join(dirs.commonDir, refName);
  if (existsSync(loosePath)) {
    const sha = readFileSync(loosePath, "utf8").trim();
    return /^[0-9a-f]{40}$/i.test(sha) ? sha : null;
  }
  const packedPath = join(dirs.commonDir, "packed-refs");
  if (existsSync(packedPath)) {
    for (const line of readFileSync(packedPath, "utf8").split(/\r?\n/)) {
      if (!line || line.startsWith("#") || line.startsWith("^")) continue;
      if (line.indexOf(" ") === 40 && line.slice(41).trim() === refName) return line.slice(0, 40);
    }
  }
  return null;
}

export function createGitRepoTemplate(options: GitRepoTemplateOptions = {}): GitRepoTemplate {
  const dir = mkdtempSync(join(tmpdir(), options.prefix ?? "owlgate-git-tpl-"));
  execFileSync("git", ["init", "--template=", "-b", options.branch ?? "main"], { cwd: dir, stdio: "ignore" });
  appendFileSync(
    join(dir, ".git", "config"),
    `\n[user]\n\temail = ${options.email ?? "test@example.com"}\n\tname = ${options.name ?? "Test"}\n[gc]\n\tauto = 0\n[commit]\n\tgpgsign = false\n`,
    "utf8",
  );
  if (options.files && Object.keys(options.files).length > 0) {
    for (const [relPath, content] of Object.entries(options.files)) {
      const fullPath = join(dir, relPath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, "utf8");
    }
    execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", options.commitMessage ?? "init"], { cwd: dir, stdio: "ignore" });
  }
  options.setup?.(dir);
  const headSha = readHeadSha(dir);
  let cleaned = false;
  return {
    dir,
    headSha,
    cleanup: () => {
      if (cleaned) return;
      cleaned = true;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function copyDirectoryRecursiveSync(srcDir: string, destDir: string): void {
  mkdirSync(destDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = join(srcDir, entry.name);
    const destPath = join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryRecursiveSync(srcPath, destPath);
    } else if (entry.isSymbolicLink()) {
      symlinkSync(readlinkSync(srcPath), destPath);
    } else if (entry.isFile()) {
      copyFileSync(srcPath, destPath);
    } else {
      throw new Error(`Unsupported directory entry type while copying "${srcPath}".`);
    }
  }
}

export function cloneGitRepoTemplate(
  template: GitRepoTemplate,
  targetOrOptions?: string | { readonly prefix?: string },
): string {
  const dir = typeof targetOrOptions === "string"
    ? (mkdirSync(dirname(targetOrOptions), { recursive: true }), targetOrOptions)
    : mkdtempSync(join(tmpdir(), targetOrOptions?.prefix ?? "owlgate-git-clone-"));
  copyDirectoryRecursiveSync(template.dir, dir);
  return dir;
}

export function commitTracked(repoDir: string, message: string): string {
  execFileSync("git", ["commit", "-am", message], { cwd: repoDir, stdio: "ignore" });
  const sha = readHeadSha(repoDir);
  if (!sha) throw new Error(`Failed to read HEAD SHA after commitTracked in ${repoDir}`);
  return sha;
}

export function commitAll(repoDir: string, message: string): string {
  execFileSync("git", ["add", "-A"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", message], { cwd: repoDir, stdio: "ignore" });
  const sha = readHeadSha(repoDir);
  if (!sha) throw new Error(`Failed to read HEAD SHA after commitAll in ${repoDir}`);
  return sha;
}
