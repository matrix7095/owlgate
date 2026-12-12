import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CliOutput } from "../../../contracts/index.js";
import { compareSemver, normalizeVersion as normalizeSemver } from "../../../kernel/utils.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { isPlainRecord } from "../text-format.js";

const GITHUB_LATEST_RELEASE_API = "https://api.github.com/repos/matrix7095/owlgate/releases/latest";
const GITHUB_RELEASE_TAG_BASE = "https://github.com/matrix7095/owlgate/releases/tag";

export interface UpgradeCommandDeps {
  readonly fetcher?: typeof fetch;
  readonly platform?: NodeJS.Platform;
  readonly currentModulePath?: string;
  readonly installRoot?: string;
}

function resolveDefaultInstallRoot(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): string {
  const override = env["OWLGATE_INSTALL_ROOT"]?.trim();
  if (override) return resolve(override);
  if (platform === "win32") {
    const localAppData =
      env["LOCALAPPDATA"]?.trim() || join(env["USERPROFILE"]?.trim() || homedir(), "AppData", "Local");
    return join(localAppData, "owlgate");
  }
  const home = env["HOME"]?.trim() || homedir();
  return join(home, ".local", "share", "owlgate");
}

function isNpmGlobalInstall(modulePath: string, installRoot: string): boolean {
  const normMod = resolve(modulePath).replace(/\\/g, "/").toLowerCase();
  const normRoot = resolve(installRoot).replace(/\\/g, "/").toLowerCase();
  if (normMod === normRoot || normMod.startsWith(`${normRoot}/`)) return false;
  return /\/node_modules\/owlgate\//.test(normMod);
}

async function resolveLatestReleaseVersion(
  fetcher: typeof fetch,
): Promise<{ readonly ok: true; readonly version: string } | { readonly ok: false; readonly error: string }> {
  try {
    const res = await fetcher(GITHUB_LATEST_RELEASE_API, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "owlgate" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { ok: false, error: `GitHub Releases API HTTP ${res.status}` };
    const body: unknown = await res.json();
    const ver = isPlainRecord(body) && typeof body["tag_name"] === "string" ? normalizeSemver(body["tag_name"]) : null;
    if (!ver) return { ok: false, error: "GitHub Releases did not return a valid version" };
    return { ok: true, version: ver };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function formatManualUpgradeText(
  currentVersion: string,
  targetVersion: string,
  npmCommand: string,
  releaseUrl: string,
  cmp: number,
): string {
  const header =
    cmp > 0
      ? `New version v${targetVersion} available (current: v${currentVersion}).`
      : cmp === 0
        ? `Current version is v${currentVersion}; target version is v${targetVersion}.`
        : `Current version v${currentVersion} is newer than target v${targetVersion}.`;
  return [
    header,
    "OwlGate CLI does not auto-download or execute code at runtime. Upgrade manually:",
    '  - Orca plugin users: update the OwlGate plugin in Orca Plugins UI, then click "Install / Reinstall CLI" to sync local or paired hosts.',
    `  - Standalone CLI users: run \`${npmCommand}\``,
    `  - Release page: ${releaseUrl}`,
    "",
  ].join("\n");
}

export async function handleV1Upgrade(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
  currentVersion: string,
  deps: UpgradeCommandDeps = {},
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const env = ctx.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const fetcher = deps.fetcher ?? fetch;

  if (args.flags.has("sync-assets")) {
    const msg =
      'Runtime self-upgrade and asset sync have been removed. Update the OwlGate plugin in Orca Plugins UI and click "Install / Reinstall CLI", or run npm install -g owlgate@latest.';
    return {
      ...errorOutput("upgrade", "UPGRADE_MANUAL_REQUIRED", msg, 1, "npm install -g owlgate@latest", {
        currentVersion,
        manualOnly: true,
        updated: false,
      }),
      plainText: `${msg}\n`,
    };
  }

  const rawSource = (stringFlag(args.flags, "source") ?? "auto").trim().toLowerCase();
  if (rawSource !== "auto" && rawSource !== "github" && rawSource !== "npm") {
    return errorOutput("upgrade", "INVALID_ARGUMENT", `Unsupported --source "${rawSource}". Expected: auto | github | npm.`, 2, "owlgate upgrade --check");
  }
  const sourceMode = rawSource;

  const installRoot = deps.installRoot ? resolve(deps.installRoot) : resolveDefaultInstallRoot(platform, env);
  const modulePath = deps.currentModulePath ?? fileURLToPath(import.meta.url);
  const method: "github" | "npm" =
    sourceMode === "npm"
      ? "npm"
      : sourceMode === "github"
        ? "github"
        : isNpmGlobalInstall(modulePath, installRoot)
          ? "npm"
          : "github";

  const requestedVersionRaw = stringFlag(args.flags, "version");
  let targetVersion: string;
  if (requestedVersionRaw) {
    const norm = normalizeSemver(requestedVersionRaw);
    if (!norm) {
      return errorOutput("upgrade", "INVALID_VERSION", `Invalid version "${requestedVersionRaw}" (expected x.y.z).`, 2, "owlgate upgrade --check");
    }
    targetVersion = norm;
  } else {
    const latest = await resolveLatestReleaseVersion(fetcher);
    if (!latest.ok) {
      return errorOutput("upgrade", "UPGRADE_CHECK_FAILED", `Failed to check latest version: ${latest.error}`, 1);
    }
    targetVersion = latest.version;
  }

  const cmp = compareSemver(targetVersion, currentVersion);
  const force = boolFlag(args.flags, "force");
  const updateAvailable = cmp > 0;
  const upToDate = cmp === 0;
  const downgrade = cmp < 0;
  const npmCommand = `npm install -g owlgate@${targetVersion}`;
  const releaseUrl = `${GITHUB_RELEASE_TAG_BASE}/v${targetVersion}`;
  const commands = {
    npm: npmCommand,
    orcaPlugin: 'Update the OwlGate plugin in Orca Plugins UI and click "Install / Reinstall CLI".',
    releaseUrl,
  };
  const plainText =
    upToDate && !force
      ? `Already on latest version v${currentVersion}.\n`
      : formatManualUpgradeText(currentVersion, targetVersion, npmCommand, releaseUrl, cmp);

  return {
    ...okOutput("upgrade", {
      currentVersion,
      targetVersion,
      updateAvailable,
      upToDate,
      downgrade,
      method,
      manualOnly: true,
      updated: false,
      commands,
    }),
    plainText,
  };
}
