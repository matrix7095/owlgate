import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { readLatestRelease, releaseUrl } from "../adapters/forge/latest-release.js";
import { pointsToManagedBundle } from "../adapters/fs/cli-shim.js";
import type { BundleUpgrade } from "../adapters/fs/upgrade-bundle.js";
import { compareSemver, normalizeVersion } from "../kernel/utils.js";

type Env = Readonly<Record<string, string | undefined>>;
export type InstallMethod = "github" | "npm";
export interface UpgradePlan {
  readonly targetVersion: string; readonly method: InstallMethod; readonly releaseUrl: string; readonly npmCommand: string;
  /** Above 0 when the target is newer than the running version. */
  readonly order: number;
  readonly upgrade?: BundleUpgrade;
}
export interface UpgradeQuestion {
  readonly currentVersion: string; readonly wanted?: string; readonly source: InstallMethod | "auto"; readonly modulePath: string;
  readonly installRoot?: string; readonly env: Env; readonly platform: NodeJS.Platform; readonly fetcher: typeof fetch;
}

function defaultInstallRoot(platform: NodeJS.Platform, env: Env): string {
  const named = (name: string) => env[name]?.trim();
  if (platform === "win32") return join(named("LOCALAPPDATA") || join(named("USERPROFILE") || homedir(), "AppData", "Local"), "owlgate");
  return join(named("HOME") || homedir(), ".local", "share", "owlgate");
}

/** A copy inside `node_modules` came from npm, unless the plugin's installer put it there. */
function isNpmInstall(modulePath: string, installRoot: string): boolean {
  const [module, root] = [modulePath, installRoot].map((p) => resolve(p).replace(/\\/g, "/").toLowerCase()) as [string, string];
  return module !== root && !module.startsWith(`${root}/`) && module.includes("/node_modules/owlgate/");
}

export async function planUpgrade({ currentVersion, wanted, source, modulePath, installRoot, env, platform, fetcher }: UpgradeQuestion): Promise<UpgradePlan | { readonly problem: "INVALID_VERSION" | "UPGRADE_CHECK_FAILED"; readonly message: string }> {
  const root = defaultInstallRoot(platform, env), named = wanted ? normalizeVersion(wanted) : null;
  const method = source === "auto" ? (isNpmInstall(modulePath, installRoot ?? env["OWLGATE_INSTALL_ROOT"] ?? root) ? "npm" : "github") : source;
  if (wanted && !named) return { problem: "INVALID_VERSION", message: `Invalid version "${wanted}" (expected x.y.z).` };
  const latest = named ? { ok: true as const, version: named } : await readLatestRelease(fetcher);
  if (!latest.ok) return { problem: "UPGRADE_CHECK_FAILED", message: `Failed to check latest version: ${latest.error}` };
  const { version: targetVersion } = latest;
  const order = compareSemver(targetVersion, currentVersion), path = join(root, "bin", "owlgate.bundle.mjs");
  const home = (platform === "win32" ? env["USERPROFILE"] : env["HOME"]) || homedir();
  const upgrade = method === "github" && order >= 0 && "asset" in latest && latest.asset && modulePath === path && pointsToManagedBundle(home, platform, path)
    ? { path, asset: latest.asset, currentVersion, targetVersion } : undefined;
  return { targetVersion, method, order, ...(upgrade ? { upgrade } : {}), releaseUrl: releaseUrl(targetVersion), npmCommand: `npm install -g owlgate@${targetVersion}` };
}
