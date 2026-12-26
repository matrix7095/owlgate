import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { runSyncWithStatus } from "../process.js";

export const MIN_ORCA_VERSION = "1.4.290";

export function isOrcaVersionSupported(version: string): boolean {
  const parse = (v: string) => /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim())?.slice(1, 4).map(Number) ?? null;
  const cur = parse(version), min = parse(MIN_ORCA_VERSION);
  if (!cur || !min) return false;
  for (let i = 0; i < 3; i += 1) if (cur[i] !== min[i]) return cur[i]! > min[i]!;
  return true;
}

const ORCA_BIN_CACHE = new Map<string, { readonly bin: string; readonly expiresAt: number }>();
const ORCA_BIN_FOUND_TTL_MS = 30_000, ORCA_BIN_FALLBACK_TTL_MS = 2_000;
export function resetOrcaCliBinCache(): void { ORCA_BIN_CACHE.clear(); }

export function resolveOrcaCliBin(
  platform: NodeJS.Platform = process.platform,
  homeDir = homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const sessionCommand = env["ORCA_CLI_COMMAND"];
  if (sessionCommand?.trim()) return sessionCommand;
  const dataDir = env["ORCA_USER_DATA_PATH"], appDataRaw = env["APPDATA"], localAppDataRaw = env["LOCALAPPDATA"], xdgRaw = env["XDG_CONFIG_HOME"];
  const cacheKey = `${platform}\0${homeDir}\0${dataDir ?? ""}\0${appDataRaw ?? ""}\0${localAppDataRaw ?? ""}\0${xdgRaw ?? ""}`;
  const now = Date.now(), hit = ORCA_BIN_CACHE.get(cacheKey);
  if (hit && now < hit.expiresAt) return hit.bin;
  const candidates: string[] = [];
  if (dataDir) candidates.push(...(platform === "win32" ? [join(dataDir, "cli", "bin", "orca.exe"), join(dataDir, "cli", "bin", "orca.cmd")] : [join(dataDir, "cli", "bin", "orca")]));
  if (platform === "darwin") {
    candidates.push(join(homeDir, "Library", "Application Support", "orca", "cli", "bin", "orca"), "/Applications/Orca.app/Contents/Resources/cli/bin/orca", "/opt/homebrew/bin/orca", "/usr/local/bin/orca", join(homeDir, ".local", "bin", "orca"));
  } else if (platform === "win32") {
    const appData = appDataRaw ?? join(homeDir, "AppData", "Roaming");
    const localAppData = localAppDataRaw ?? join(homeDir, "AppData", "Local");
    candidates.push(join(appData, "orca", "cli", "bin", "orca.exe"), join(appData, "orca", "cli", "bin", "orca.cmd"), join(localAppData, "Programs", "orca", "resources", "bin", "orca.exe"));
  } else {
    candidates.push(join(xdgRaw ?? join(homeDir, ".config"), "orca", "cli", "bin", "orca"), join(homeDir, ".local", "bin", "orca"), "/usr/local/bin/orca");
  }
  const found = candidates.find((p) => existsSync(p)), bin = found ?? "orca";
  if (ORCA_BIN_CACHE.size >= 32) ORCA_BIN_CACHE.delete(ORCA_BIN_CACHE.keys().next().value!);
  ORCA_BIN_CACHE.set(cacheKey, { bin, expiresAt: now + (found ? ORCA_BIN_FOUND_TTL_MS : ORCA_BIN_FALLBACK_TTL_MS) });
  return bin;
}

export interface OrcaExecFn { (args: readonly string[]): string | null; }

export function defaultOrcaExec(args: readonly string[]): string | null {
  const res = runSyncWithStatus(resolveOrcaCliBin(), args, { timeoutMs: 10_000 });
  return res?.status === 0 && res.stdout ? res.stdout.trim() : null;
}

export const getOrcaVersion = (execFn: OrcaExecFn = defaultOrcaExec): string | null => execFn(["--version"]);
