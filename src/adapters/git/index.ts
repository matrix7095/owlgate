import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import picomatch from "picomatch";
import type { Attestation } from "../../contracts/index.js";
import { ATTESTATION_TAG_PREFIX, attestationTagForSha } from "../../kernel/attestation.js";
import type { WorktreeQuad } from "../../kernel/ports.js";

const GIT_MAX_BUFFER = 64 * 1024 * 1024;

export function runGit(cwd: string, args: readonly string[], input?: string): string {
  return execFileSync("git", [...args], {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: GIT_MAX_BUFFER,
    stdio: [input !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
  }).trim();
}

export function runGitRaw(cwd: string, args: readonly string[], input?: string): string {
  return execFileSync("git", [...args], {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: GIT_MAX_BUFFER,
    stdio: [input !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
  });
}

export function resolveGitDir(cwd: string): string {
  return runGit(cwd, ["rev-parse", "--absolute-git-dir"]);
}

function isBareGitDir(dir: string): boolean {
  return existsSync(join(dir, "HEAD")) && existsSync(join(dir, "objects"));
}

export function resolveRepoRoot(cwd: string): string {
  if (!process.env["GIT_DIR"] && !process.env["GIT_WORK_TREE"]) {
    let cur = resolve(cwd);
    while (true) {
      if (basename(cur) === ".git") break;
      if (existsSync(join(cur, ".git"))) {
        return cur;
      }
      if (isBareGitDir(cur)) {
        break;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return runGit(cwd, ["rev-parse", "--show-toplevel"]);
}

export function resolveDefaultBranch(cwd: string): string {
  try {
    const sym = runGit(cwd, ["symbolic-ref", "refs/remotes/origin/HEAD"]);
    const name = sym.replace(/^refs\/remotes\/origin\//, "");
    if (name) return name;
  } catch {
  }
  for (const candidate of ["main", "master"]) {
    try {
      runGit(cwd, ["rev-parse", "--verify", "-q", `refs/heads/${candidate}`]);
      return candidate;
    } catch {
    }
  }
  for (const candidate of ["main", "master"]) {
    try {
      runGit(cwd, ["rev-parse", "--verify", "-q", `refs/remotes/origin/${candidate}`]);
      return candidate;
    } catch {
    }
  }
  try {
    return runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]) || "main";
  } catch {
    return "main";
  }
}

export function resolveCurrentBranch(cwd: string): string {
  return runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
}

function readLinkedGitDirs(repoRoot: string): { readonly gitDir: string; readonly commonDir: string } | null {
  const dotGit = join(repoRoot, ".git");
  try {
    if (!existsSync(dotGit)) return null;
    const st = statSync(dotGit);
    if (!st.isFile()) return null;
    const content = readFileSync(dotGit, "utf8");
    const m = /^gitdir:\s*(.+)$/m.exec(content);
    if (!m?.[1]) return null;
    const gitDir = resolve(repoRoot, m[1].trim());
    const commonDirFile = join(gitDir, "commondir");
    const commonDir = existsSync(commonDirFile)
      ? resolve(gitDir, readFileSync(commonDirFile, "utf8").trim())
      : gitDir;
    return { gitDir, commonDir };
  } catch {
    return null;
  }
}

export function resolvePrimaryWorktreeRoot(repoRoot: string): string | null {
  const linked = readLinkedGitDirs(repoRoot);
  if (!linked) return null;
  // Require strict linked-worktree geometry (`<primary>/.git/worktrees/<id>` with commondir `<primary>/.git`)
  // so submodules (`modules/<name>`) and bare repos never inherit an unrelated checkout's config.
  if (
    basename(linked.commonDir) === ".git" &&
    basename(dirname(linked.gitDir)) === "worktrees" &&
    resolve(dirname(dirname(linked.gitDir))) === linked.commonDir
  ) {
    return dirname(linked.commonDir);
  }
  return null;
}

function resolveGitConfigPath(cwd: string): string | null {
  const dotGit = join(cwd, ".git");
  if (existsSync(dotGit)) {
    const st = statSync(dotGit);
    if (st.isDirectory()) {
      const cfg = join(dotGit, "config");
      return existsSync(cfg) ? cfg : null;
    }
    if (st.isFile()) {
      const linked = readLinkedGitDirs(cwd);
      if (!linked) return null;
      const cfg = join(linked.commonDir, "config");
      return existsSync(cfg) ? cfg : null;
    }
  }
  if (existsSync(join(cwd, "HEAD")) && existsSync(join(cwd, "config"))) {
    return join(cwd, "config");
  }
  return null;
}

function readOriginUrlFromConfigFile(
  configPath: string,
): { readonly found: boolean; readonly url: string | null } {
  const raw = readFileSync(configPath, "utf8");
  if (/^\s*\[(?:include|includeIf)\b/im.test(raw) || /\b(?:insteadOf|pushInsteadOf)\b/i.test(raw)) {
    return { found: false, url: null };
  }
  let inOrigin = false;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    if (trimmed.startsWith("[")) {
      inOrigin = /^\[remote\s+"origin"\]$/i.test(trimmed);
      continue;
    }
    if (inOrigin) {
      const m = /^url\s*=\s*(.+)$/i.exec(trimmed);
      if (m?.[1]) {
        const val = m[1].trim();
        if (val.startsWith('"') && val.endsWith('"')) {
          if (val.includes("\\")) return { found: false, url: null };
          return { found: true, url: val.slice(1, -1) };
        }
        return { found: true, url: val };
      }
    }
  }
  return { found: false, url: null };
}

export function resolvePrimaryRepoName(repoRoot: string): string {
  const dotGit = join(repoRoot, ".git");
  try {
    if (existsSync(dotGit)) {
      const linked = readLinkedGitDirs(repoRoot);
      if (linked) {
        const base = basename(linked.commonDir);
        if (base === ".git") return basename(dirname(linked.commonDir)) || basename(repoRoot);
        if (base.toLowerCase().endsWith(".git") && base.length > 4) return base.slice(0, -4);
        return base || basename(repoRoot);
      }
    } else {
      const base = basename(repoRoot);
      if (base === ".git") return basename(dirname(repoRoot)) || base;
      if (base.toLowerCase().endsWith(".git") && base.length > 4) return base.slice(0, -4);
    }
  } catch {
  }
  return basename(repoRoot);
}

export function resolveOriginUrl(cwd: string): string | null {
  if (
    !process.env["GIT_DIR"] &&
    !process.env["GIT_CONFIG_GLOBAL"] &&
    !process.env["GIT_CONFIG_PARAMETERS"]
  ) {
    try {
      const cfg = resolveGitConfigPath(cwd);
      if (cfg) {
        const parsed = readOriginUrlFromConfigFile(cfg);
        if (parsed.found) return parsed.url;
      }
    } catch {
    }
  }
  try {
    return runGit(cwd, ["remote", "get-url", "origin"]);
  } catch {
    return null;
  }
}

export type CanonicalRepoId = string & { readonly __brand: "CanonicalRepoId" };

export function resolveCanonicalRepoId(remoteUrl: string | null, fallbackName: string): CanonicalRepoId {
  if (!remoteUrl) return `local/${fallbackName.toLowerCase()}` as CanonicalRepoId;
  const cleaned = remoteUrl.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  const scp = /^[^@]+@([^:]+):(.+)$/.exec(cleaned);
  if (scp?.[1] && scp[2]) {
    const host = scp[1].toLowerCase();
    const path = scp[2].replace(/^\/+/, "").toLowerCase();
    return `${host}/${path}` as CanonicalRepoId;
  }
  try {
    const u = new URL(cleaned);
    const host = u.hostname.toLowerCase();
    const path = u.pathname.replace(/^\/+/, "").toLowerCase();
    if (host && path) {
      return `${host}/${path}` as CanonicalRepoId;
    }
  } catch {
  }
  return `local/${fallbackName.toLowerCase()}` as CanonicalRepoId;
}

export function parseRepoSlugFromUrl(remoteUrl: string | null, fallbackName: string): string {
  if (!remoteUrl) return `local/${fallbackName}`;
  const cleaned = remoteUrl.replace(/\.git$/, "").replace(/\/+$/, "");
  const ssh = /^[^@]+@[^:]+:(.+)$/.exec(cleaned);
  if (ssh?.[1]) return ssh[1];
  try {
    const u = new URL(cleaned);
    const parts = u.pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    if (parts.length >= 2) {
      return parts.slice(-2).join("/");
    }
  } catch {
  }
  return `local/${fallbackName}`;
}

export function computeWorktreeQuad(repoRoot: string): WorktreeQuad {
  const head_sha = runGit(repoRoot, ["rev-parse", "HEAD"]);
  const tree_sha = runGit(repoRoot, ["rev-parse", "HEAD^{tree}"]);
  const statusOut = runGitRaw(repoRoot, ["status", "--porcelain=v2"]);
  const status_hash = createHash("sha256").update(statusOut, "utf8").digest("hex");
  let stashOut = "";
  try {
    stashOut = runGitRaw(repoRoot, ["stash", "list", "--format=%H"]);
  } catch {
    stashOut = "";
  }
  const stash_hash = createHash("sha256").update(stashOut, "utf8").digest("hex");
  return { head_sha, tree_sha, status_hash, stash_hash };
}

export function computePatchId(repoRoot: string, baseSha: string, headSha: string): string {
  const diff = runGitRaw(repoRoot, ["diff", baseSha, headSha]);
  if (diff.trim().length === 0) {
    return "0".repeat(40);
  }
  const out = runGit(repoRoot, ["patch-id", "--stable"], diff);
  return out.split(/\s+/)[0] ?? "0".repeat(40);
}

export function isCleanMergeCommit(gitDir: string, commitSha: string, parentShas: readonly string[]): boolean {
  if (parentShas.length !== 2) return false;
  try {
    const merged = runGit(gitDir, ["merge-tree", "--write-tree", parentShas[0]!, parentShas[1]!]).split("\n")[0];
    return merged === runGit(gitDir, ["rev-parse", `${commitSha}^{tree}`]);
  } catch {
    // Conflicted merge (exit 1) or old git: the resolution was hand-made, so it is not covered by the second parent's proof.
    return false;
  }
}

export function computeCommitFirstParentPatchId(gitDir: string, commitSha: string): string | null {
  try {
    const parents = runGit(gitDir, ["rev-list", "--parents", "-n", "1", commitSha])
      .split(/\s+/)
      .slice(1);
    const firstParent = parents[0];
    if (!firstParent) return null;
    const diff = runGitRaw(gitDir, ["diff", firstParent, commitSha]);
    if (!diff.trim()) return null;
    const out = runGit(gitDir, ["patch-id", "--stable"], diff);
    return out.split(/\s+/)[0] ?? null;
  } catch {
    return null;
  }
}

export function isCommitAncestor(repoRoot: string, ancestorRef: string, descendantRef: string): boolean {
  try {
    runGit(repoRoot, ["merge-base", "--is-ancestor", ancestorRef, descendantRef]);
    return true;
  } catch {
    return false;
  }
}

export function resolveDefaultTargetRef(repoRoot: string, targetRef: string): string {
  if (targetRef.includes("/")) return targetRef;
  const remoteRef = `refs/remotes/origin/${targetRef}`;
  const shortRemoteRef = `origin/${targetRef}`;
  let localSha: string | null = null;
  let remoteSha: string | null = null;
  try {
    localSha = runGit(repoRoot, ["rev-parse", "--verify", `refs/heads/${targetRef}^{commit}`]);
  } catch {
    try {
      localSha = runGit(repoRoot, ["rev-parse", "--verify", `${targetRef}^{commit}`]);
    } catch {
    }
  }
  try {
    remoteSha = runGit(repoRoot, ["rev-parse", "--verify", `${remoteRef}^{commit}`]);
  } catch {
  }
  if (localSha && remoteSha) {
    if (localSha === remoteSha) return targetRef;
    if (isCommitAncestor(repoRoot, localSha, remoteSha)) return shortRemoteRef;
    if (isCommitAncestor(repoRoot, remoteSha, localSha)) return targetRef;
    // When local and origin default branches have diverged, prefer origin so PRs align with the remote target.
    return shortRemoteRef;
  }
  if (remoteSha) return shortRemoteRef;
  return targetRef;
}

export function getMergeBase(repoRoot: string, targetRef: string, headRef = "HEAD"): string {
  if (targetRef.includes("/")) {
    try {
      return runGit(repoRoot, ["merge-base", targetRef, headRef]);
    } catch {
      throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef}; fetch the default branch first.`);
    }
  }
  const remoteRef = `refs/remotes/origin/${targetRef}`;
  let localMb: string | null = null;
  let remoteMb: string | null = null;
  try {
    localMb = runGit(repoRoot, ["merge-base", targetRef, headRef]);
  } catch {
  }
  try {
    remoteMb = runGit(repoRoot, ["merge-base", remoteRef, headRef]);
  } catch {
  }
  if (localMb && remoteMb) {
    if (localMb === remoteMb) return localMb;
    if (isCommitAncestor(repoRoot, localMb, remoteMb)) return remoteMb;
    if (isCommitAncestor(repoRoot, remoteMb, localMb)) return localMb;
    // When local and origin default branches have diverged, prefer origin so PRs align with the remote target.
    return remoteMb;
  }
  if (remoteMb) return remoteMb;
  if (localMb) return localMb;
  throw new Error(`Cannot find the merge-base of ${headRef} with ${targetRef} or ${remoteRef}; fetch the default branch first.`);
}

const TEST_FILE_RE = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[jt]sx?$/i;
// Restrict comment-only code shortcut to non-JSX TypeScript files (.ts/.mts/.cts) where JSX child text like `// text` is syntactically impossible.
const SLASH_COMMENT_EXT_RE = /\.(?:[cm]?ts)$/i;

const DIRECTIVE_COMMENT_RE = /@ts-|\/\/\/\s*<|eslint|biome-ignore|istanbul|c8\s|v8\s|webpack|vite-ignore|sourceMappingURL|pragma|jsx/i;

// Lexically strip JS/TS comments while preserving exact string/template content (including internal newlines/whitespace)
// and refusing files where compiler/lint directives appear inside comments.
export function stripJsTsComments(source: string): string | null {
  let out = "";
  let i = 0;
  let state: "code" | "sq" | "dq" | "tpl" | "line" | "block" = "code";
  let commentBuf = "";
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1] ?? "";
    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line";
        commentBuf = "//";
        i += 2;
        continue;
      }
      if (ch === "/" && next === "*") {
        state = "block";
        commentBuf = "/*";
        i += 2;
        continue;
      }
      if (ch === "'") state = "sq";
      else if (ch === '"') state = "dq";
      else if (ch === "`") state = "tpl";
      out += ch;
      i += 1;
    } else if (state === "line") {
      if (ch === "\n") {
        if (DIRECTIVE_COMMENT_RE.test(commentBuf)) return null;
        state = "code";
        commentBuf = "";
        out += "\n";
      } else {
        commentBuf += ch;
      }
      i += 1;
    } else if (state === "block") {
      if (ch === "*" && next === "/") {
        commentBuf += "*/";
        if (DIRECTIVE_COMMENT_RE.test(commentBuf)) return null;
        state = "code";
        commentBuf = "";
        i += 2;
      } else {
        commentBuf += ch;
        if (ch === "\n") out += "\n";
        i += 1;
      }
    } else {
      if (ch === "\\" && i + 1 < source.length) {
        out += ch + next;
        i += 2;
        continue;
      }
      if ((state === "sq" && ch === "'") || (state === "dq" && ch === '"') || (state === "tpl" && ch === "`")) {
        state = "code";
      }
      out += ch;
      i += 1;
    }
  }
  if (state === "line" && DIRECTIVE_COMMENT_RE.test(commentBuf)) return null;
  if (state === "block") return null;
  return out;
}

function normalizeCodeOutsideStrings(stripped: string): string {
  // Collapse whitespace-only lines outside string/template literals while preserving literal internals verbatim.
  let out = "";
  let i = 0;
  let state: "code" | "sq" | "dq" | "tpl" = "code";
  let lineBuf = "";
  let lineHasLiteral = false;
  const flushLine = () => {
    if (lineHasLiteral || lineBuf.trim().length > 0) {
      out += `${lineHasLiteral ? lineBuf : lineBuf.trim()}\n`;
    }
    lineBuf = "";
    lineHasLiteral = false;
  };
  while (i < stripped.length) {
    const ch = stripped[i]!;
    const next = stripped[i + 1] ?? "";
    if (state === "code") {
      if (ch === "\r") {
        i += 1;
        continue;
      }
      if (ch === "\n") {
        flushLine();
        i += 1;
        continue;
      }
      if (ch === "'") {
        state = "sq";
        lineHasLiteral = true;
      } else if (ch === '"') {
        state = "dq";
        lineHasLiteral = true;
      } else if (ch === "`") {
        state = "tpl";
        lineHasLiteral = true;
      }
      lineBuf += ch;
      i += 1;
    } else {
      lineHasLiteral = true;
      if (ch === "\\" && i + 1 < stripped.length) {
        lineBuf += ch + next;
        i += 2;
        continue;
      }
      if (ch === "\n") {
        lineBuf += "\n";
        i += 1;
        continue;
      }
      if ((state === "sq" && ch === "'") || (state === "dq" && ch === '"') || (state === "tpl" && ch === "`")) {
        state = "code";
      }
      lineBuf += ch;
      i += 1;
    }
  }
  if (lineBuf.length > 0) flushLine();
  return out;
}

function readGitFileAtRef(repoRoot: string, ref: string, relPath: string): string | null {
  try {
    return runGitRaw(repoRoot, ["show", `${ref}:${relPath}`]);
  } catch {
    return null;
  }
}

export function isCommentOnlyCodeDiff(
  diffText: string,
  fileEntries: readonly { readonly status: string; readonly path: string }[],
): boolean {
  if (fileEntries.length === 0) return false;
  for (const entry of fileEntries) {
    if (entry.status !== "M") return false;
    if (AGENT_INSTRUCTION_DIR.test(entry.path) || AGENT_INSTRUCTION_FILE.test(entry.path)) return false;
    if (!SLASH_COMMENT_EXT_RE.test(entry.path)) return false;
  }
  let currentPath = "";
  let sawChangeLine = false;
  for (const line of diffText.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = /^diff --git a\/.+ b\/(.+)$/.exec(line);
      currentPath = m?.[1] ?? "";
      continue;
    }
    if (line.startsWith("Binary files ") || line.startsWith("old mode ") || line.startsWith("new mode ")) return false;
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (!line.startsWith("+") && !line.startsWith("-")) continue;
    sawChangeLine = true;
    const body = line.slice(1).trim();
    if (body.length === 0) continue;
    if (DIRECTIVE_COMMENT_RE.test(body)) return false;
    if (SLASH_COMMENT_EXT_RE.test(currentPath)) {
      if (!body.startsWith("//") && !body.startsWith("/*") && !body.startsWith("*") && body !== "*/") return false;
    } else {
      return false;
    }
  }
  return sawChangeLine;
}

export function getDiffStats(
  repoRoot: string,
  baseSha: string,
  headSha: string,
): {
  readonly changedPaths: readonly string[];
  readonly changedLines: number;
  readonly nonTestChangedLines: number;
  readonly hasNewNonTestFiles: boolean;
  readonly docsOrCommentsOnly: boolean;
} {
  // -z: raw NUL-separated paths. Line output C-quotes non-ASCII names ("auth/\347...") so globs would miss them.
  const tokens = runGitRaw(repoRoot, ["diff", "-z", "--name-status", baseSha, headSha]).split("\0");
  const changedPaths: string[] = [];
  const fileEntries: { readonly status: string; readonly path: string }[] = [];
  let hasNewNonTestFiles = false;
  for (let i = 0; i < tokens.length; ) {
    const status = tokens[i++];
    if (!status) continue;
    // Renames/copies carry "src\0dst": both sides count, or moving a protected/instruction file away escapes review.
    const paths = /^[RC]/.test(status) ? [tokens[i++], tokens[i++]] : [tokens[i++]];
    const file = paths[paths.length - 1];
    if (!file) continue;
    changedPaths.push(...paths.filter((x): x is string => Boolean(x)));
    fileEntries.push({ status, path: file });
    if (status.startsWith("A") && !TEST_FILE_RE.test(file)) {
      hasNewNonTestFiles = true;
    }
  }

  const numstat = runGit(repoRoot, ["diff", "--numstat", baseSha, headSha])
    .split("\n")
    .filter(Boolean);
  let changedLines = 0;
  let nonTestChangedLines = 0;
  for (const line of numstat) {
    const [a, d, filePath] = line.split("\t");
    const ai = Number.parseInt(a ?? "0", 10);
    const di = Number.parseInt(d ?? "0", 10);
    const delta = (Number.isNaN(ai) ? 0 : ai) + (Number.isNaN(di) ? 0 : di);
    changedLines += delta;
    if (!filePath || !TEST_FILE_RE.test(filePath)) {
      nonTestChangedLines += delta;
    }
  }

  let docsOrCommentsOnly = changedPaths.length > 0 && changedPaths.every(isPlainDocPath);
  if (!docsOrCommentsOnly && fileEntries.length > 0 && fileEntries.every((e) => e.status === "M")) {
    const nonDocEntries = fileEntries.filter((e) => !isPlainDocPath(e.path));
    if (
      nonDocEntries.length > 0 &&
      nonDocEntries.every(
        (e) =>
          !AGENT_INSTRUCTION_DIR.test(e.path) &&
          !AGENT_INSTRUCTION_FILE.test(e.path) &&
          SLASH_COMMENT_EXT_RE.test(e.path),
      )
    ) {
      const zeroCtxDiff = runGitRaw(repoRoot, ["diff", "-U0", baseSha, headSha, "--", ...nonDocEntries.map((e) => e.path)]);
      const lineLevelCommentsOnly = isCommentOnlyCodeDiff(zeroCtxDiff, nonDocEntries);
      if (lineLevelCommentsOnly) {
        // Double-lock per file: require both line-level comment syntax (blocks regex literals containing // and mode changes)
        // and directive-aware lexical equivalence (blocks template strings, directives, and /* uncommenting).
        docsOrCommentsOnly = nonDocEntries.every((e) => {
          const baseContent = readGitFileAtRef(repoRoot, baseSha, e.path);
          const headContent = readGitFileAtRef(repoRoot, headSha, e.path);
          if (baseContent === null || headContent === null) return false;
          const baseStripped = stripJsTsComments(baseContent);
          const headStripped = stripJsTsComments(headContent);
          if (baseStripped === null || headStripped === null) return false;
          return normalizeCodeOutsideStrings(baseStripped) === normalizeCodeOutsideStrings(headStripped);
        });
      }
    }
  }

  return { changedPaths, changedLines, nonTestChangedLines, hasNewNonTestFiles, docsOrCommentsOnly };
}

const AGENT_INSTRUCTION_DIR = /(^|\/)(prompts|skills|templates|policy|\.github|\.claude|\.cursor|\.codex|\.agents?)\//i;
const AGENT_INSTRUCTION_FILE = /(^|\/)(CLAUDE|AGENTS|GEMINI|SKILL)\.md$/i;

export function isPlainDocPath(path: string): boolean {
  return /\.(md|txt|rst)$/i.test(path) && !AGENT_INSTRUCTION_DIR.test(path) && !AGENT_INSTRUCTION_FILE.test(path);
}

export function isTestFilePath(path: string): boolean {
  const norm = path.replace(/\\/g, "/");
  return TEST_FILE_RE.test(norm) && !AGENT_INSTRUCTION_DIR.test(norm) && !AGENT_INSTRUCTION_FILE.test(norm);
}

const LOCKFILE_OR_CHANGELOG_RE = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|CHANGELOG\.md)$|^\.changeset\//i;
const GITATTRIBUTES_RE = /(^|\/)\.gitattributes$/i;

export function classifyReviewDiffTier(relPath: string): 0 | 1 | 2 | 3 {
  const norm = relPath.replace(/\\/g, "/");
  if (GITATTRIBUTES_RE.test(norm)) return 0;
  if (TEST_FILE_RE.test(norm)) return 2;
  if (isPlainDocPath(norm) || LOCKFILE_OR_CHANGELOG_RE.test(norm)) return 3;
  return 1;
}

type ParsedAttrLine =
  | { readonly kind: "macro"; readonly name: string; readonly tokens: readonly string[] }
  | { readonly kind: "rule"; readonly pattern: string; readonly tokens: readonly string[] };

function parseGitattributesRawLine(line: string): ParsedAttrLine | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("!")) {
    return null;
  }
  if (trimmed.startsWith("[attr]")) {
    const body = trimmed.slice("[attr]".length);
    const ws = /\s/.exec(body);
    if (!ws || ws.index <= 0) return null;
    const name = body.slice(0, ws.index);
    const rest = body.slice(ws.index).trim();
    if (!name || !rest) return null;
    return { kind: "macro", name, tokens: rest.split(/\s+/).filter(Boolean) };
  }
  let pattern = "";
  let rest = "";
  if (trimmed.startsWith('"')) {
    let i = 1;
    let unescaped = "";
    while (i < trimmed.length) {
      const ch = trimmed[i]!;
      if (ch === "\\" && i + 1 < trimmed.length) {
        unescaped += trimmed[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === '"') {
        i += 1;
        break;
      }
      unescaped += ch;
      i += 1;
    }
    pattern = unescaped;
    rest = trimmed.slice(i).trim();
  } else {
    const ws = /\s/.exec(trimmed);
    if (!ws || ws.index <= 0) return null;
    pattern = trimmed.slice(0, ws.index);
    rest = trimmed.slice(ws.index).trim();
  }
  if (!pattern || !rest) return null;
  return { kind: "rule", pattern, tokens: rest.split(/\s+/).filter(Boolean) };
}

function resolveLinguistGeneratedFromTokens(
  tokens: readonly string[],
  macros: ReadonlyMap<string, readonly string[]>,
  visited: ReadonlySet<string> = new Set(),
): boolean | null {
  let generated: boolean | null = null;
  for (const token of tokens) {
    if (token === "linguist-generated" || token === "linguist-generated=true") {
      generated = true;
      continue;
    }
    if (
      token === "-linguist-generated" ||
      token === "!linguist-generated" ||
      token === "linguist-generated=false"
    ) {
      generated = false;
      continue;
    }
    // Per gitattributes(5), only positive macro references expand; -macro and !macro affect only the macro attribute itself (F7).
    if (token.startsWith("-") || token.startsWith("!")) continue;
    const expansion = macros.get(token);
    if (!expansion || visited.has(token)) continue;
    const nextVisited = new Set(visited);
    nextVisited.add(token);
    const nested = resolveLinguistGeneratedFromTokens(expansion, macros, nextVisited);
    if (nested !== null) generated = nested;
  }
  return generated;
}

export function listBaseLinguistGeneratedPaths(
  repoRoot: string,
  baseSha: string,
  paths: readonly string[],
): ReadonlySet<string> {
  if (paths.length === 0) return new Set();
  try {
    // Read committed .gitattributes strictly from baseSha's Git tree so neither head working tree
    // nor host/repo-local info/attributes or global core.attributesFile can influence review visibility.
    const treeOut = runGitRaw(repoRoot, ["ls-tree", "-r", "-z", "--name-only", baseSha]);
    const attrFiles = treeOut
      .split("\0")
      .filter((p) => p === ".gitattributes" || p.endsWith("/.gitattributes"))
      .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
    if (attrFiles.length === 0) return new Set();

    const parsedFiles = attrFiles
      .map((attrFile) => {
        const content = readGitFileAtRef(repoRoot, baseSha, attrFile);
        if (content === null) return null;
        const lines = content
          .split(/\r?\n/)
          .map(parseGitattributesRawLine)
          .filter((x): x is ParsedAttrLine => x !== null);
        return { attrFile, isRootAttr: attrFile === ".gitattributes", lines };
      })
      .filter((x): x is { attrFile: string; isRootAttr: boolean; lines: ParsedAttrLine[] } => x !== null);

    // Pass 1: collect all top-level [attr] macro definitions before evaluating any rules (supports forward references, F4).
    const macros = new Map<string, readonly string[]>();
    for (const file of parsedFiles) {
      if (!file.isRootAttr) continue;
      for (const parsed of file.lines) {
        if (parsed.kind === "macro") {
          macros.set(parsed.name, parsed.tokens);
        }
      }
    }

    // Pass 2: evaluate attribute rules from shallowest to deepest .gitattributes.
    const state = new Map<string, boolean>();
    const normalizedPaths = paths.map((p) => ({ raw: p, norm: p.replace(/\\/g, "/") }));
    for (const file of parsedFiles) {
      const dirPrefix = file.isRootAttr ? "" : file.attrFile.slice(0, -".gitattributes".length);
      for (const parsed of file.lines) {
        if (parsed.kind !== "rule") continue;
        const generated = resolveLinguistGeneratedFromTokens(parsed.tokens, macros);
        if (generated === null) continue;
        const hasSlash = parsed.pattern.includes("/");
        const pat = parsed.pattern.startsWith("/") ? parsed.pattern.slice(1) : parsed.pattern;
        if (!pat) continue;
        const matcher = picomatch(pat, { dot: true });
        for (const item of normalizedPaths) {
          if (dirPrefix && !item.norm.startsWith(dirPrefix)) continue;
          const rel = dirPrefix ? item.norm.slice(dirPrefix.length) : item.norm;
          const target = hasSlash ? rel : basename(rel);
          if (matcher(target)) {
            state.set(item.raw, generated);
          }
        }
      }
    }
    const generated = new Set<string>();
    for (const [p, isGen] of state) {
      if (isGen) generated.add(p);
    }
    return generated;
  } catch {
    // Fail closed toward reviewer visibility when base tree lookup fails.
    return new Set();
  }
}

function diffPathsInChunks(
  repoRoot: string,
  fromSha: string,
  toSha: string,
  paths: readonly string[],
): string {
  if (paths.length === 0) return "";
  const chunks: string[] = [];
  const CHUNK_SIZE = 100;
  for (let i = 0; i < paths.length; i += CHUNK_SIZE) {
    const slice = paths.slice(i, i + CHUNK_SIZE);
    // --literal-pathspecs prevents POSIX filenames like `:(draft).ts` or `[id].ts` from triggering Git pathspec magic/globs (F5).
    const part = runGitRaw(repoRoot, ["--literal-pathspecs", "diff", fromSha, toSha, "--", ...slice]);
    if (part.length > 0) chunks.push(part);
  }
  return chunks.join("");
}

function formatBoundedExcludedList(excluded: readonly string[], baseSha: string, maxChars: number): string {
  const MAX_LISTED = 20;
  const prefix = `Excluded ${excluded.length} linguist-generated file(s) from inline diff (resolved from base ${baseSha.slice(0, 12)}): `;
  const shown: string[] = [];
  let used = prefix.length;
  for (const p of excluded.slice(0, MAX_LISTED)) {
    const sep = shown.length > 0 ? ", " : "";
    if (shown.length > 0 && used + sep.length + p.length + 48 > maxChars) break;
    shown.push(p);
    used += sep.length + p.length;
  }
  const omitted = excluded.length - shown.length;
  const suffix = omitted > 0 ? `, ... (+${omitted} more).` : ".";
  const line = `${prefix}${shown.join(", ")}${suffix}`;
  return line.length > maxChars ? `${line.slice(0, Math.max(0, maxChars - 3))}...` : line;
}

export function buildPrioritizedReviewDiff(input: {
  readonly repoRoot: string;
  readonly baseSha: string;
  readonly fromSha: string;
  readonly toSha: string;
  readonly maxChars: number;
}): {
  readonly content: string;
  readonly truncated: boolean;
  readonly totalChars: number;
  readonly excludedGenerated: readonly string[];
  readonly gitattributesChanged: boolean;
} {
  const rawNames = runGitRaw(input.repoRoot, ["diff", "-z", "--no-renames", "--name-only", input.fromSha, input.toSha]);
  const changedPaths = [...new Set(rawNames.split("\0").filter(Boolean))];
  if (changedPaths.length === 0) {
    return { content: "", truncated: false, totalChars: 0, excludedGenerated: [], gitattributesChanged: false };
  }

  const gitattributesChanged = changedPaths.some((p) => GITATTRIBUTES_RE.test(p.replace(/\\/g, "/")));
  const generatedSet = listBaseLinguistGeneratedPaths(input.repoRoot, input.baseSha, changedPaths);
  const excludedGenerated: string[] = [];
  const tierBuckets: [string[], string[], string[], string[]] = [[], [], [], []];
  for (const p of changedPaths) {
    if (generatedSet.has(p) && !GITATTRIBUTES_RE.test(p.replace(/\\/g, "/"))) {
      excludedGenerated.push(p);
    } else {
      tierBuckets[classifyReviewDiffTier(p)].push(p);
    }
  }

  const bodyParts: string[] = [];
  for (const bucket of tierBuckets) {
    if (bucket.length === 0) continue;
    const part = diffPathsInChunks(input.repoRoot, input.fromSha, input.toSha, bucket);
    if (part.length > 0) bodyParts.push(part);
  }
  const body = bodyParts.join("");

  const headerBudget = Math.min(4_000, Math.floor(input.maxChars * 0.25));
  const headerLines: string[] = [];
  let headerClipped = false;
  if (body.length > input.maxChars || excludedGenerated.length > 0 || gitattributesChanged) {
    const stat = runGitRaw(input.repoRoot, ["diff", "--stat", input.fromSha, input.toSha]).trim();
    if (stat) {
      const statBudget = Math.max(256, Math.floor(headerBudget * 0.6));
      if (stat.length > statBudget) {
        const lines = stat.split("\n");
        const summaryLine = lines[lines.length - 1] ?? "";
        const headBudget = Math.max(0, statBudget - summaryLine.length - 32);
        headerLines.push(`${stat.slice(0, headBudget).trimEnd()}\n... (--stat truncated)\n${summaryLine}`);
        headerClipped = true;
      } else {
        headerLines.push(stat);
      }
    }
  }
  if (gitattributesChanged) {
    headerLines.push(
      `Note: .gitattributes changed in this diff; linguist-generated exclusions were resolved strictly from trusted base ${input.baseSha.slice(0, 12)}.`,
    );
  }
  if (excludedGenerated.length > 0) {
    const excludedLine = formatBoundedExcludedList(
      excludedGenerated,
      input.baseSha,
      Math.max(200, Math.floor(headerBudget * 0.4)),
    );
    if (excludedGenerated.length > 20 || excludedLine.includes("(+")) {
      headerClipped = true;
    }
    headerLines.push(excludedLine);
  }

  let headerText = headerLines.join("\n");
  if (headerText.length > input.maxChars) {
    headerText = headerText.slice(0, input.maxChars);
    headerClipped = true;
  }
  const sep = headerText.length > 0 && body.length > 0 ? "\n\n" : "";
  const bodyBudget = Math.max(0, input.maxChars - headerText.length - sep.length);
  const bodyTruncated = body.length > bodyBudget;
  const clippedBody = bodyTruncated ? body.slice(0, bodyBudget) : body;
  const content = headerText.length > 0 ? `${headerText}${sep}${clippedBody}` : clippedBody;
  const totalChars = headerText.length + sep.length + body.length;
  return {
    content,
    truncated: bodyTruncated || headerClipped,
    totalChars,
    excludedGenerated,
    gitattributesChanged,
  };
}

export function readCommitIntentSummary(
  repoRoot: string,
  baseSha: string,
  headSha: string,
  maxChars = 4_000,
): string {
  try {
    let raw = runGitRaw(repoRoot, ["log", "--no-merges", "--format=- %s%n%b", `${baseSha}..${headSha}`]).trim();
    if (!raw) {
      raw = runGitRaw(repoRoot, ["log", "--format=- %s%n%b", `${baseSha}..${headSha}`]).trim();
    }
    const normalized = raw.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    return normalized.length > maxChars ? `${normalized.slice(0, maxChars)}\n...` : normalized;
  } catch {
    return "";
  }
}

export function listTrackedFiles(repoRoot: string): ReadonlySet<string> {
  const out = runGitRaw(repoRoot, ["ls-files", "-z"]);
  return new Set(out.split("\0").filter(Boolean));
}

export function writeAttestationTag(
  repoRoot: string,
  headSha: string,
  attestation: Attestation,
): string {
  const fullRef = attestationTagForSha(headSha);
  const shortTag = fullRef.replace(/^refs\/tags\//, "");
  runGit(repoRoot, ["tag", "-f", "-a", shortTag, headSha, "-m", JSON.stringify(attestation)]);
  return fullRef;
}

export function readAttestationTag(
  gitDirOrRepo: string,
  headSha: string,
): { readonly tagName: string; readonly tagTargetSha: string; readonly attestation: Attestation } | null {
  const tagName = attestationTagForSha(headSha);
  try {
    const out = runGitRaw(gitDirOrRepo, [
      "for-each-ref",
      "--format=%(*objectname)%0a%(contents)",
      tagName,
    ]);
    if (!out) return null;
    const nl = out.indexOf("\n");
    if (nl === -1) return null;
    const tagTargetSha = out.slice(0, nl).trim();
    const rawMsg = out.slice(nl + 1).trim();
    if (!/^[0-9a-f]{40}$/.test(tagTargetSha) || !rawMsg) return null;
    const attestation = JSON.parse(rawMsg) as Attestation;
    return { tagName, tagTargetSha, attestation };
  } catch {
    return null;
  }
}

export function pushAttestationTag(repoRoot: string, remote: string, headSha: string): void {
  const tagName = attestationTagForSha(headSha);
  runGit(repoRoot, ["push", "--no-verify", remote, tagName]);
}

export function listLocalAttestationShas(gitDirOrRepo: string): readonly string[] {
  const out = runGit(gitDirOrRepo, [
    "for-each-ref",
    "--format=%(refname)",
    `${ATTESTATION_TAG_PREFIX}*`,
  ]);
  return out
    .split("\n")
    .filter(Boolean)
    .map((ref) => ref.slice(ATTESTATION_TAG_PREFIX.length))
    .filter((sha) => /^[0-9a-f]{40}$/.test(sha));
}

export function ensureGitInfoExclude(repoRoot: string, entry = ".owlgate/"): boolean {
  const gitDir = resolveGitDir(repoRoot);
  const excludePath = join(gitDir, "info", "exclude");
  mkdirSync(join(gitDir, "info"), { recursive: true });
  const existing = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
  if (existing.split("\n").some((l) => l.trim() === entry)) {
    return false;
  }
  const sep = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  writeFileSync(excludePath, `${existing}${sep}${entry}\n`, "utf8");
  return true;
}

export function installPrePushHook(repoRoot: string): {
  readonly mode: "lefthook" | "git-hook";
  readonly path: string;
} {
  const lefthookPath = join(repoRoot, "lefthook.yml");
  if (existsSync(lefthookPath)) {
    const raw = readFileSync(lefthookPath, "utf8");
    if (!raw.includes("owlgate verify-push")) {
      const addition = `\npre-push:\n  commands:\n    owlgate:\n      run: owlgate verify-push --stdin\n`;
      writeFileSync(lefthookPath, `${raw.trimEnd()}${addition}`, "utf8");
    }
    return { mode: "lefthook", path: lefthookPath };
  }

  const gitDir = resolveGitDir(repoRoot);
  const hooksDir = join(gitDir, "hooks");
  mkdirSync(hooksDir, { recursive: true });
  const hookPath = join(hooksDir, "pre-push");
  const script = `#!/bin/sh\nexec owlgate verify-push --stdin "$@"\n`;
  writeFileSync(hookPath, script, { encoding: "utf8", mode: 0o755 });
  chmodSync(hookPath, 0o755);
  return { mode: "git-hook", path: hookPath };
}
