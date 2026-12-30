import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";
import { resolvePrimaryRepoRoot } from "../git/index.js";
import { getEmbeddedPackagedAssets, resolvePackagedAsset } from "./package-asset.js";

/** Where the layers of the policy are on disk. */

export const POLICY_REL_PATH = ".owlgate/policy.yaml";
export const EMBEDDED_DEFAULT_POLICY_PATH = "<embedded:policy/default.yaml>";

/** A linked worktree without its own policy uses the one of the primary checkout. */
export const resolveEffectiveRepoPolicyRoot = (repoRoot: string): string => existsSync(join(repoRoot, POLICY_REL_PATH)) ? repoRoot : (resolvePrimaryRepoRoot(repoRoot) ?? repoRoot);
export const resolveEffectiveRepoPolicyPath = (repoRoot: string): string => join(resolveEffectiveRepoPolicyRoot(repoRoot), POLICY_REL_PATH);
export const getEmbeddedDefaultPolicyRaw = (): string | null => getEmbeddedPackagedAssets()["policy/default.yaml"] ?? null;

export function resolveGlobalPolicyPath(env?: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string | null {
  const active = env ?? process.env, override = active["OWLGATE_GLOBAL_POLICY_PATH"]?.trim();
  if (override) return override;
  const isWin = platform === "win32", pathMod = isWin ? win32 : posix, baseEnv = active[isWin ? "APPDATA" : "XDG_CONFIG_HOME"]?.trim();
  if (baseEnv && pathMod.isAbsolute(baseEnv)) return pathMod.join(baseEnv, "owlgate", "policy.yaml");
  const home = active[isWin ? "USERPROFILE" : "HOME"]?.trim() || (env === undefined ? homedir() : "");
  if (!home || !pathMod.isAbsolute(home)) return null;
  return isWin ? win32.join(home, "AppData", "Roaming", "owlgate", "policy.yaml") : posix.join(home, ".config", "owlgate", "policy.yaml");
}

export function computePolicyFileHash(filePath: string | null): string | null {
  if (!filePath || !existsSync(filePath)) return null;
  try { return createHash("sha256").update(readFileSync(filePath)).digest("hex"); } catch { return null; }
}

export function isOwlgateDevCheckout(repoRoot: string): boolean {
  const pkgPath = join(repoRoot, "package.json");
  if (!existsSync(pkgPath)) return false;
  try { return (JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: unknown }).name === "owlgate"; } catch { return false; }
}

export function resolveDefaultPolicyPath(repoRoot: string | null): string | null {
  if (repoRoot !== null && isOwlgateDevCheckout(repoRoot)) { const p = join(repoRoot, "policy", "default.yaml"); if (existsSync(p)) return p; }
  return resolvePackagedAsset("policy", "default.yaml");
}
