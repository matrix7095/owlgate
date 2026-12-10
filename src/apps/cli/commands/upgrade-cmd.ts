import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CliOutput } from "../../../contracts/index.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;
const GITHUB_LATEST_RELEASE_API = "https://api.github.com/repos/matrix7095/owlgate/releases/latest";
const GITHUB_RELEASE_TAG_BASE = "https://github.com/matrix7095/owlgate/releases/tag";

export interface UpgradeCommandDeps {
  readonly fetcher?: typeof fetch;
  readonly platform?: NodeJS.Platform;
  readonly currentModulePath?: string;
  readonly installRoot?: string;
}

interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly string[];
}

function parseSemver(raw: string): ParsedSemver | null {
  const m = VERSION_RE.exec(raw.trim());
  if (!m) return null;
  return {
    major: Number.parseInt(m[1]!, 10),
    minor: Number.parseInt(m[2]!, 10),
    patch: Number.parseInt(m[3]!, 10),
    prerelease: m[4] ? m[4].split(".") : [],
  };
}

function normalizeSemver(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!VERSION_RE.test(trimmed)) return null;
  return trimmed.replace(/^v/, "");
}

function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const ai = pa.prerelease[i];
    const bi = pb.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) return Number.parseInt(ai, 10) - Number.parseInt(bi, 10);
    if (aNum) return -1;
    if (bNum) return 1;
    return ai.localeCompare(bi);
  }
  return 0;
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
    const body = (await res.json()) as { readonly tag_name?: unknown };
    const ver = typeof body?.tag_name === "string" ? normalizeSemver(body.tag_name) : null;
    if (!ver) return { ok: false, error: "GitHub Releases 未返回有效版本号" };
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
      ? `发现新版本 v${targetVersion}（当前 v${currentVersion}）。`
      : cmp === 0
        ? `当前版本为 v${currentVersion}，目标版本为 v${targetVersion}。`
        : `当前版本 v${currentVersion} 高于目标版本 v${targetVersion}。`;
  return [
    header,
    "OwlGate CLI 不在运行时自动下载或执行代码，请手动升级：",
    `  - Orca 插件用户：在 Orca 插件管理中更新 OwlGate 插件，再点击「安装 / 重装 CLI」同步本机或配对主机。`,
    `  - 独立 CLI 用户：运行 \`${npmCommand}\``,
    `  - Release 页面：${releaseUrl}`,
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
      "运行时自升级与资产写入已移除。请在 Orca 插件管理中更新 OwlGate 插件后点击「安装 / 重装 CLI」，或手动运行 npm install -g owlgate@latest。";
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
    return errorOutput("upgrade", "INVALID_ARGUMENT", `不支持的 --source "${rawSource}"，仅支持 auto | github | npm。`, 2);
  }
  const sourceMode = rawSource as "auto" | "github" | "npm";
  const checkOnly = boolFlag(args.flags, "check");
  const force = boolFlag(args.flags, "force");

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
      return errorOutput("upgrade", "INVALID_VERSION", `无效版本号 "${requestedVersionRaw}"（需要 x.y.z 格式）。`, 2);
    }
    targetVersion = norm;
  } else {
    const latest = await resolveLatestReleaseVersion(fetcher);
    if (!latest.ok) {
      return errorOutput("upgrade", "UPGRADE_CHECK_FAILED", `查询最新版本失败：${latest.error}`, 1);
    }
    targetVersion = latest.version;
  }

  const cmp = compareSemver(targetVersion, currentVersion);
  const downgradeBlocked = cmp < 0 && !force;
  const upToDate = cmp === 0 && !force;
  const npmCommand = `npm install -g owlgate@${targetVersion}`;
  const releaseUrl = `${GITHUB_RELEASE_TAG_BASE}/v${targetVersion}`;
  const commands = {
    npm: npmCommand,
    orcaPlugin: 'Update the OwlGate plugin in Orca Plugins UI and click "Install / Reinstall CLI".',
    releaseUrl,
  };

  if (checkOnly) {
    const plainText =
      cmp > 0
        ? formatManualUpgradeText(currentVersion, targetVersion, npmCommand, releaseUrl, cmp)
        : cmp === 0
          ? `当前已是最新版本 v${currentVersion}。\n`
          : `当前版本 v${currentVersion} 高于目标版本 v${targetVersion}。\n`;
    return {
      ...okOutput("upgrade", {
        currentVersion,
        targetVersion,
        updateAvailable: cmp > 0,
        downgradeBlocked,
        upToDate: cmp === 0,
        method,
        manualOnly: true,
        updated: false,
        commands,
      }),
      plainText,
    };
  }

  if (downgradeBlocked) {
    const msg = `当前版本 v${currentVersion} 高于目标版本 v${targetVersion}，如需手动安装旧版本请运行 ${npmCommand}。`;
    return {
      ...errorOutput("upgrade", "DOWNGRADE_BLOCKED", msg, 1, npmCommand, {
        currentVersion,
        targetVersion,
        downgradeBlocked: true,
        manualOnly: true,
        updated: false,
        commands,
      }),
      plainText: `${msg}\n`,
    };
  }

  if (upToDate) {
    const msg = `当前已是 v${currentVersion}，无需升级。`;
    return {
      ...okOutput("upgrade", {
        previousVersion: currentVersion,
        currentVersion,
        targetVersion,
        installedVersion: currentVersion,
        method,
        upToDate: true,
        manualOnly: true,
        updated: false,
        commands,
      }),
      plainText: `${msg}\n`,
    };
  }

  const msg = `OwlGate CLI 不在运行时自动下载或执行升级包，请手动运行 ${npmCommand} 或通过 Orca 插件面板同步 CLI。`;
  return {
    ...errorOutput("upgrade", "UPGRADE_MANUAL_REQUIRED", msg, 1, npmCommand, {
      currentVersion,
      targetVersion,
      updateAvailable: cmp > 0,
      method,
      manualOnly: true,
      updated: false,
      commands,
    }),
    plainText: formatManualUpgradeText(currentVersion, targetVersion, npmCommand, releaseUrl, cmp),
  };
}
