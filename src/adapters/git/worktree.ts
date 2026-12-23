import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from "yaml";

const EXTERNAL_ORIGIN_RISK_RE = /(?:^\s*\[(?:include|includeIf)\b|^\s*\[remote\s+"?origin"?\s*\]|\b(?:insteadOf|pushInsteadOf)\b)/im;
const OWLGATE_HOOK = '#!/bin/sh\nexec owlgate check-push --stdin "$@"\n';
const DEFAULT_GIT_TIMEOUT_MS = 15_000;

/** Timeout for one git call; `OWLGATE_GIT_TIMEOUT_MS` raises it on slow disks or large repos. */
export const resolveDefaultGitTimeoutMs = (): number => {
  const n = Number.parseInt(process.env["OWLGATE_GIT_TIMEOUT_MS"] ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_GIT_TIMEOUT_MS;
};

export const canonicalDiskPath = (p: string): string => {
  try { return realpathSync.native(p); } catch { return resolve(p); }
};

export function normalizeFsPath(p: string): string {
  let resolved = resolve(p);
  try { resolved = realpathSync.native(resolved); } catch {}
  return process.platform === "win32" ? resolved.replace(/\//g, "\\").toLowerCase() : resolved;
}
export const isSameFsPath = (a: string, b: string): boolean => normalizeFsPath(a) === normalizeFsPath(b);

export function readLinkedGitDirs(repoRoot: string): { readonly gitDir: string; readonly commonDir: string } | null {
  try {
    const dotGit = join(repoRoot, ".git");
    if (!existsSync(dotGit) || !statSync(dotGit).isFile()) return null;
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
    if (!m?.[1]) return null;
    const gitDir = resolve(repoRoot, m[1].trim()), commonFile = join(gitDir, "commondir");
    return { gitDir, commonDir: existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, "utf8").trim()) : gitDir };
  } catch { return null; }
}

export function resolveGitConfigPath(cwd: string): string | null {
  const dotGit = join(cwd, ".git");
  if (existsSync(dotGit)) {
    const st = statSync(dotGit), dir = st.isDirectory() ? dotGit : st.isFile() ? readLinkedGitDirs(cwd)?.commonDir : null;
    const cfg = dir ? join(dir, "config") : null;
    return cfg && existsSync(cfg) ? cfg : null;
  }
  return existsSync(join(cwd, "HEAD")) && existsSync(join(cwd, "config")) ? join(cwd, "config") : null;
}

export function readRegisteredLinkedWorktreePaths(primaryRoot: string): readonly string[] {
  try {
    const wtDir = join(primaryRoot, ".git", "worktrees");
    if (!existsSync(wtDir) || !statSync(wtDir).isDirectory()) return [];
    const out = new Set<string>();
    for (const entry of readdirSync(wtDir)) {
      const entryDir = join(wtDir, entry), gitdirFile = join(entryDir, "gitdir");
      if (!existsSync(gitdirFile) || !statSync(gitdirFile).isFile()) continue;
      const raw = readFileSync(gitdirFile, "utf8").trim();
      if (!raw) continue;
      const resolvedGit = resolve(entryDir, raw);
      const wtPath = basename(resolvedGit) === ".git" ? dirname(resolvedGit) : resolvedGit;
      out.add(wtPath);
      if (existsSync(wtPath)) out.add(canonicalDiskPath(wtPath));
    }
    return [...out];
  } catch { return []; }
}

function stripGitDirName(dirPath: string, fallback: string): string {
  const base = basename(dirPath);
  if (base === ".git") return basename(dirname(dirPath)) || fallback;
  return base.toLowerCase().endsWith(".git") && base.length > 4 ? base.slice(0, -4) : (base || fallback);
}

export function resolvePrimaryRepoName(repoRoot: string): string {
  const fallback = basename(repoRoot);
  try {
    if (existsSync(join(repoRoot, ".git"))) {
      const linked = readLinkedGitDirs(repoRoot);
      if (linked) return stripGitDirName(linked.commonDir, fallback);
    } else return stripGitDirName(repoRoot, fallback);
  } catch {}
  return fallback;
}

export function collectExternalGitConfigCandidates(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): { readonly paths: readonly string[]; readonly indeterminate: boolean } {
  const candidates = new Set<string>();
  const homes = [env["HOME"], env["USERPROFILE"]].filter((h): h is string => Boolean(h));
  if (homes.length === 0) {
    try { const hd = homedir(); if (hd) homes.push(hd); } catch {}
  }
  for (const h of homes) {
    candidates.add(join(h, ".gitconfig"));
    candidates.add(join(h, ".config", "git", "config"));
  }
  if (env["XDG_CONFIG_HOME"]) candidates.add(join(env["XDG_CONFIG_HOME"], "git", "config"));
  if (platform !== "win32") {
    candidates.add("/etc/gitconfig");
    candidates.add("/usr/local/etc/gitconfig");
    candidates.add("/opt/homebrew/etc/gitconfig");
    return { paths: [...candidates], indeterminate: false };
  }
  const programData = env["PROGRAMDATA"] || env["ProgramData"] || "C:\\ProgramData";
  candidates.add(join(programData, "Git", "config"));
  const pathVal = env["PATH"] ?? env["Path"] ?? "";
  let foundGit = false;
  for (const rawDir of pathVal.split(";")) {
    const dir = rawDir.trim().replace(/^"|"$/g, "");
    if (!dir || !existsSync(join(dir, "git.exe"))) continue;
    foundGit = true;
    const baseLower = basename(dir).toLowerCase(), parent = dirname(dir), parentLower = basename(parent).toLowerCase();
    const prefix = (baseLower === "bin" && (parentLower === "mingw64" || parentLower === "mingw32" || parentLower === "usr"))
      ? dirname(parent) : (baseLower === "cmd" || baseLower === "bin") ? parent : dir;
    candidates.add(join(prefix, "etc", "gitconfig"));
    candidates.add(join(prefix, "mingw64", "etc", "gitconfig"));
    candidates.add(join(prefix, "mingw32", "etc", "gitconfig"));
    break;
  }
  return { paths: [...candidates], indeterminate: !foundGit };
}

export function hasExternalOriginOrUrlRewriteConfig(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const { paths, indeterminate } = collectExternalGitConfigCandidates(platform, env);
  if (indeterminate) return true;
  for (const p of paths) {
    if (!existsSync(p)) continue;
    try { if (EXTERNAL_ORIGIN_RISK_RE.test(readFileSync(p, "utf8"))) return true; } catch { return true; }
  }
  return false;
}

export function parseRepoSlugFromUrl(remoteUrl: string | null, fallbackName: string): string {
  if (!remoteUrl) return `local/${fallbackName}`;
  const cleaned = remoteUrl.trim().replace(/\/+$/, "").replace(/\.git$/, ""), ssh = cleaned.includes("://") ? null : /^[^@]+@[^:]+:(.+)$/.exec(cleaned);
  if (ssh?.[1]) return ssh[1];
  try {
    const parts = new URL(cleaned).pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    if (parts.length >= 2) return parts.slice(-2).join("/");
  } catch {}
  return `local/${fallbackName}`;
}

const DEFAULT_PORTS: Readonly<Record<string, string>> = { "https:": "443", "http:": "80", "ssh:": "22", "git:": "9418" };

/** `host[:port]/full/path` of a remote, without user, password and query. Null for a local path or anything else that names no host. */
export function remoteIdentity(remoteUrl: string | null): string | null {
  const raw = remoteUrl?.trim() ?? "", scp = raw.includes("://") ? null : /^(?:[^@/\\]+@)?([^:/\\@]{2,}):(?!\\)(.+)$/.exec(raw);
  try {
    const url = new URL(scp ? `ssh://${scp[1]}/${scp[2]!.replace(/^\/+/, "")}` : raw);
    const path = url.pathname.replace(/\/{2,}/g, "/").replace(/\/+$/, "").replace(/\.git$/, "");
    if (!Object.hasOwn(DEFAULT_PORTS, url.protocol) || !url.hostname || path.length < 2) return null;
    return `${url.hostname.toLowerCase()}${url.port && url.port !== DEFAULT_PORTS[url.protocol] ? `:${url.port}` : ""}${path}`;
  } catch { return null; }
}

const resolvePrePushHook = (repoRoot: string): string =>
  resolve(repoRoot, execFileSync("git", ["rev-parse", "--git-path", "hooks/pre-push"], {
    cwd: repoRoot, encoding: "utf8", timeout: resolveDefaultGitTimeoutMs(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  }).trim());

export function inspectPrePushHook(repoRoot: string): { installed: boolean; path: string } {
  const path = resolvePrePushHook(repoRoot);
  try {
    const hook = readFileSync(path, "utf8");
    const executable = process.platform === "win32" || (statSync(path).mode & 0o111) !== 0;
    const active = (s: string) => s.split(/\r?\n/).filter((line) => !line.trimStart().startsWith("#")).join("\n");
    const invokes = (s: string) => /\bowlgate\s+check-push\b/.test(active(s));
    if (executable && (invokes(hook) || (/\blefthook\b/.test(active(hook)) && lefthookHasOwlgate(repoRoot)))) {
      return { installed: true, path };
    }
  } catch {}
  return { installed: false, path };
}

const LEFTHOOK_CONFIG_NAMES = ["lefthook.yml", "lefthook.yaml", ".lefthook.yml", ".lefthook.yaml"] as const;
const OWLGATE_LEFTHOOK_RUN = "owlgate check-push --stdin";
const OWLGATE_RUN_RE = /\bowlgate\s+check-push\b/;

/** First lefthook main config present in the repo root, in lefthook's own lookup order. */
export function findLefthookConfig(repoRoot: string): string | null {
  for (const name of LEFTHOOK_CONFIG_NAMES) {
    const path = join(repoRoot, name);
    if (existsSync(path)) return path;
  }
  return null;
}

const prePushCommands = (doc: ReturnType<typeof parseDocument>): YAMLMap | null => {
  const prePush = doc.get("pre-push", true);
  if (!isMap(prePush)) return null;
  const commands = prePush.get("commands", true);
  return isMap(commands) ? commands : null;
};

const runsOwlgate = (node: unknown): boolean => {
  if (!isMap(node)) return false;
  const run = node.get("run", true);
  return isScalar(run) && typeof run.value === "string" && OWLGATE_RUN_RE.test(run.value);
};

const commandsInvokeOwlgate = (commands: YAMLMap | null): boolean =>
  commands !== null && commands.items.some((pair) => runsOwlgate(pair.value));

/** lefthook >= 1.10 also accepts a `jobs` list next to (or instead of) `commands`. */
const jobsInvokeOwlgate = (doc: ReturnType<typeof parseDocument>): boolean => {
  const jobs = doc.getIn(["pre-push", "jobs"], true);
  return isSeq(jobs) && jobs.items.some(runsOwlgate);
};

const prePushInvokesOwlgate = (doc: ReturnType<typeof parseDocument>): boolean =>
  commandsInvokeOwlgate(prePushCommands(doc)) || jobsInvokeOwlgate(doc);

function lefthookHasOwlgate(repoRoot: string): boolean {
  const path = findLefthookConfig(repoRoot);
  if (!path) return false;
  const doc = parseDocument(readFileSync(path, "utf8"));
  return doc.errors.length === 0 && prePushInvokesOwlgate(doc);
}

/**
 * Adds the owlgate command to an existing lefthook config. The YAML is edited as a document,
 * so an existing `pre-push` section keeps its other commands and comments instead of being
 * shadowed by a second top-level `pre-push:` key.
 */
export function mergeLefthookPrePush(raw: string): string | null {
  const doc = parseDocument(raw);
  if (doc.errors.length > 0) throw new Error(`Cannot parse lefthook config: ${doc.errors[0]?.message ?? "invalid YAML"}`);
  if (doc.contents !== null && !isMap(doc.contents)) throw new Error("Cannot parse lefthook config: top level is not a mapping");
  if (prePushInvokesOwlgate(doc)) return null;
  const isEmpty = (node: unknown): boolean => node === undefined || node === null || (isScalar(node) && node.value === null);
  const prePush = doc.get("pre-push", true);
  if (!isEmpty(prePush) && !isMap(prePush)) throw new Error("Cannot merge into lefthook config: pre-push is not a mapping");
  const commands = isMap(prePush) ? prePush.get("commands", true) : undefined;
  if (!isEmpty(commands) && !isMap(commands)) throw new Error("Cannot merge into lefthook config: pre-push.commands is not a mapping");
  let key = "owlgate";
  for (let i = 2; isMap(commands) && commands.has(key); i++) key = `owlgate-${i}`;
  const entry = doc.createNode({ run: OWLGATE_LEFTHOOK_RUN });
  if (isMap(commands)) commands.set(key, entry);
  else if (isMap(prePush)) prePush.set("commands", doc.createNode({ [key]: entry }));
  else doc.set("pre-push", doc.createNode({ commands: { [key]: entry } }));
  return doc.toString();
}

export function installPrePushHook(repoRoot: string): { readonly mode: "lefthook" | "git-hook"; readonly path: string } {
  const lefthookPath = findLefthookConfig(repoRoot);
  if (lefthookPath) {
    const merged = mergeLefthookPrePush(readFileSync(lefthookPath, "utf8"));
    if (merged !== null) writeFileSync(lefthookPath, merged, "utf8");
    return { mode: "lefthook", path: lefthookPath };
  }
  const { path: hookPath, installed } = inspectPrePushHook(repoRoot);
  if (!installed) {
    if (existsSync(hookPath)) {
      if (readFileSync(hookPath, "utf8") !== OWLGATE_HOOK) {
        throw new Error(`Existing pre-push hook at ${hookPath}. Integrate owlgate check-push --stdin manually.`);
      }
    } else {
      mkdirSync(dirname(hookPath), { recursive: true });
      writeFileSync(hookPath, OWLGATE_HOOK, { encoding: "utf8", mode: 0o755, flag: "wx" });
    }
    chmodSync(hookPath, 0o755);
  }
  return { mode: "git-hook", path: hookPath };
}
