import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseGitConfigSection } from "../../kernel/git-output.js";
import { remoteIdentity } from "../../kernel/remote-url.js";
import { canonicalDiskPath, findGitDirs, resolveGitConfigPath } from "./checkout.js";
import { hasGitConfigEnv, runGit, tryRunGit } from "./run.js";

const EXTERNAL_ORIGIN_RISK_RE = /(?:^\s*\[(?:include|includeIf)\b|^\s*\[remote\s+"?origin"?\s*\]|\b(?:insteadOf|pushInsteadOf)\b)/im;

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

const REWRITES_ORIGIN = /\b(?:insteadOf|pushInsteadOf|worktreeconfig)\b/i;

/** The URL in the config file, null for no such remote, or undefined when only Git can tell. */
function originFromConfig(cwd: string): string | null | undefined {
  if (hasGitConfigEnv() || hasExternalOriginOrUrlRewriteConfig()) return undefined;
  const dirs = findGitDirs(cwd), path = dirs ? join(dirs.commonDir, "config") : resolveGitConfigPath(cwd);
  if (!path || !existsSync(path) || (dirs && existsSync(join(dirs.gitDir, "config.worktree")))) return undefined;
  const section = parseGitConfigSection(readFileSync(path, "utf8"), "remote", "origin", REWRITES_ORIGIN, true);
  if (!section) return undefined;
  const oldStyle = !dirs || ["remotes", "branches"].some((d) => existsSync(join(dirs.commonDir, d, "origin")));
  return section.get("url") ?? (oldStyle ? undefined : null);
}

export function resolveOriginUrl(cwd: string): string | null {
  try {
    const url = originFromConfig(cwd);
    if (url !== undefined) return url;
  } catch {}
  return tryRunGit(cwd, ["remote", "get-url", "origin"]);
}

/** What identifies this project in a stored plan round: the remote, and the shared Git directory for a project without one. */
export const readProjectSource = (repoRoot: string): { readonly origin: string | null; readonly common_dir: string } => ({
  origin: remoteIdentity(resolveOriginUrl(repoRoot)), common_dir: canonicalDiskPath(resolve(repoRoot, runGit(repoRoot, ["rev-parse", "--git-common-dir"]))),
});
