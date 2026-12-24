import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { readSliceUtf8 } from "./session-token-parsers.js";
import { defaultTrustedGitRoots, filterTrustedDirs, filterTrustedPath, findExecutable, findSkippedGitRoot, hasUntrustedExecutable, type TrustedRoots } from "./trusted-executables.js";

/** Finds the Codex to start, also when a desktop app has a short PATH. */

export const resolveCodexExecutable = (trustedPath: readonly string[], trusted?: TrustedRoots): string | null => findExecutable(trustedPath, "codex", trusted)?.invoked ?? null;

const versionOf = (name: string): readonly number[] | null => /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(name)?.slice(1).map((part) => Number(part ?? 0)) ?? null;
/** The newest version first, and names without a version last. */
function byVersion(a: string, b: string): number {
  const left = versionOf(a), right = versionOf(b);
  if (left && right) return right.map((n, i) => n - left[i]!).find((diff) => diff !== 0) ?? b.localeCompare(a);
  return left || right ? Number(!left) - Number(!right) : b.localeCompare(a);
}
function nvmBins(homeDir: string): string[] {
  const versions = join(homeDir, ".nvm", "versions", "node");
  try { return readdirSync(versions).sort(byVersion).map((name) => join(versions, name, "bin")); } catch { return []; }
}

export function defaultCodexFallbackDirs(platform: NodeJS.Platform, homeDir: string): string[] {
  if (platform === "win32") return [];
  const inHome = [".local/bin", ".local/share/mise/shims", ".volta/bin", ".npm-global/bin", ".bun/bin", ".asdf/shims"].map((dir) => join(homeDir, dir)), app = "Applications/Codex.app/Contents/Resources";
  return [...(platform === "darwin" ? [`/${app}`, join(homeDir, app), "/opt/homebrew/bin", "/usr/local/bin"] : ["/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin"]), ...inHome, ...nvmBins(homeDir)];
}

const ENV_NODE_RE = /^#!\s*\/(?:usr\/)?bin\/env\b(?:\s+-\S+)*\s+node(?:\s|$)/;
const isEnvNodeScript = (path: string): boolean => { try { return ENV_NODE_RE.test(readSliceUtf8(path, 0, 256).split(/\r?\n/, 1)[0]!); } catch { return false; } };

export interface CodexLaunchSpec { readonly codexPath: string; readonly trustedPath: readonly string[] }
interface CodexLaunchInput { readonly pathEnv: string | undefined; readonly platform: NodeJS.Platform; readonly homeDir: string; readonly trustedGitRoots?: readonly string[]; readonly fallbackDirs?: readonly string[] }

export function resolveCodexLaunchSpec(input: CodexLaunchInput): { readonly ok: true; readonly spec: CodexLaunchSpec } | { readonly ok: false; readonly reason: string } {
  const trusted = defaultTrustedGitRoots(input.homeDir, input.trustedGitRoots), fallback = input.fallbackDirs ?? defaultCodexFallbackDirs(input.platform, input.homeDir);
  const dirs = [...filterTrustedPath(input.pathEnv, trusted), ...filterTrustedDirs(fallback, trusted)], codex = findExecutable(filterTrustedDirs(dirs, trusted), "codex", trusted);
  if (!codex) {
    const skipped = findSkippedGitRoot(input.pathEnv, "codex", trusted);
    return { ok: false, reason: `codex executable not found${skipped ? ` (skipped candidate inside git repository: ${skipped})` : ""}` };
  }
  const trustedPath = filterTrustedDirs([dirname(codex.invoked), ...dirs], trusted).filter((dir) => !hasUntrustedExecutable(dir, "node", trusted));
  if (isEnvNodeScript(codex.real) && !findExecutable(trustedPath, "node", trusted)) return { ok: false, reason: "trusted node executable not found for Codex launcher" };
  return { ok: true, spec: { codexPath: codex.invoked, trustedPath } };
}
