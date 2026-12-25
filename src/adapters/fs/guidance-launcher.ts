import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type GuidanceHookLauncher } from "../../kernel/guidance-types.js";
import { isPosixSafeLauncherPath } from "../../kernel/guidance-hooks.js";
import { defaultTrustedGitRoots, filterTrustedPath, findExecutable, findUntrustedGitRoot, HOMEBREW_GIT_ROOTS, realFile, realPathOf } from "./trusted-executables.js";

/** Chooses the exact programs that an automatically trusted hook runs, so that a project cannot replace one of them. */

export interface LauncherResolveInput {
  readonly platform: NodeJS.Platform; readonly execPath: string; readonly electron: boolean;
  readonly moduleFile: string; readonly homeDir: string; readonly orcaUserDataDir: string; readonly pathEnv: string | undefined;
  readonly trustedGitRoots?: readonly string[];
}
export type LauncherResolveResult = { readonly ok: true; readonly launcher: GuidanceHookLauncher } | { readonly ok: false; readonly reason: string };


class Refused extends Error {}
const refuse = (reason: string): never => { throw new Refused(reason); };
const isSameDir = (a: string, b: string): boolean => {
  const real = realPathOf(a);
  return real !== null && real === realPathOf(b);
};

function resolveInterpreter(execPath: string, trusted: ReadonlySet<string>): string {
  const interp = realFile(execPath);
  if (!interp || !isPosixSafeLauncherPath(interp)) return refuse("Cannot verify node interpreter path");
  return findUntrustedGitRoot(dirname(interp), trusted) ? refuse("node interpreter resides inside a git repository") : interp;
}

const ENTRY_OF: Readonly<Record<string, string>> = { "owlgate-worker.bundle.mjs": "owlgate.bundle.mjs", "owlgate.bundle.mjs": "owlgate.bundle.mjs", "owlgate.mjs": "owlgate.mjs" };
function resolveEntry(moduleFile: string): string {
  const running = realFile(moduleFile), name = running && Object.hasOwn(ENTRY_OF, basename(running)) ? ENTRY_OF[basename(running)]! : null, entry = running && name && realFile(join(dirname(running), name));
  return entry && isPosixSafeLauncherPath(entry) && ["bin", "dist"].includes(basename(dirname(entry))) ? entry : refuse("Cannot resolve current owlgate entrypoint");
}

function isGlobalNpmInstall(root: string, interp: string, packageRoots: readonly string[]): boolean {
  const modules = dirname(root);
  if (basename(root) !== "owlgate" || basename(modules) !== "node_modules") return false;
  const homebrew = packageRoots.map(realPathOf).filter((prefix) => prefix !== null && interp.startsWith(`${prefix}/`)) as string[];
  if (![dirname(dirname(interp)), ...homebrew].some((prefix) => isSameDir(modules, join(prefix, "lib", "node_modules")))) return false;
  try { return (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown }).name === "owlgate"; } catch { return false; }
}

function isUserInstall(root: string, entry: string, interp: string, input: LauncherResolveInput): boolean {
  const plugins = join(input.orcaUserDataDir, "plugins"), isPlugin = basename(entry) === "owlgate.bundle.mjs" && (isSameDir(dirname(root), plugins) || isSameDir(dirname(dirname(root)), plugins));
  return isPlugin || isSameDir(root, join(input.homeDir, ".local", "share", "owlgate")) || isGlobalNpmInstall(root, interp, [...HOMEBREW_GIT_ROOTS, ...(input.trustedGitRoots ?? [])]);
}

function resolveLauncher(input: LauncherResolveInput): GuidanceHookLauncher {
  if (input.platform === "win32") return refuse("Auto-trust is not supported on Windows yet");
  const trusted = defaultTrustedGitRoots(input.homeDir, input.trustedGitRoots), interp = resolveInterpreter(input.execPath, trusted);
  const entry = resolveEntry(input.moduleFile), root = dirname(dirname(entry));
  if (findUntrustedGitRoot(root, trusted)) return refuse("owlgate entrypoint resides inside a git repository (dev build)");
  if (!isUserInstall(root, entry, interp, input)) return refuse("owlgate is not a user-level install (plugin, managed install, or global npm)");
  const git = findExecutable(filterTrustedPath(input.pathEnv, trusted), "git", trusted)?.real ?? refuse("No git executable found outside git repositories");
  const dirs = [...new Set([dirname(git), "/usr/bin", "/bin"])];
  return dirs.join(":").split(":").every(isPosixSafeLauncherPath) ? { interp, entry, electron: input.electron, path: dirs.join(":") } : refuse("git path cannot be safely quoted");
}

export function resolveGuidanceLauncher(input: LauncherResolveInput): LauncherResolveResult {
  try { return { ok: true, launcher: resolveLauncher(input) }; } catch (err) {
    if (err instanceof Refused) return { ok: false, reason: err.message };
    throw err;
  }
}

export const defaultLauncherInput = (homeDir: string, orcaUserDataDir: string, platform: NodeJS.Platform): LauncherResolveInput => ({
  platform, execPath: process.execPath, electron: Boolean(process.versions["electron"]),
  moduleFile: fileURLToPath(import.meta.url), homeDir, orcaUserDataDir, pathEnv: process.env["PATH"],
});
