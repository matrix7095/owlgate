import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getEmbeddedPackagedAssets, PACKAGED_ASSET_REL_PATHS } from "../../../adapters/fs/package-asset.js";
import type { CliOutput } from "../../../contracts/index.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*))?$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const GITHUB_RELEASE_BASE = "https://github.com/matrix7095/owlgate/releases/download";
const GITHUB_LATEST_RELEASE_API = "https://api.github.com/repos/matrix7095/owlgate/releases/latest";
const UNIX_SHIM_MARKER = "# owlgate-plugin-shim";
const WIN_SHIM_MARKER = "rem owlgate-plugin-shim";
const LOCK_STALE_MS = 10 * 60_000;
const ALLOWED_SYNC_ASSETS = new Set<string>(PACKAGED_ASSET_REL_PATHS);

export interface UpgradeCommandDeps {
  readonly fetcher?: typeof fetch;
  readonly spawnSyncFn?: (
    command: string,
    args: readonly string[],
    opts: { readonly encoding: "utf8"; readonly timeout?: number; readonly env?: NodeJS.ProcessEnv },
  ) => Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr" | "error">;
  readonly platform?: NodeJS.Platform;
  readonly nodeBin?: string;
  readonly currentModulePath?: string;
  readonly installRoot?: string;
  readonly shimDir?: string;
  readonly releaseBaseUrl?: string;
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
    const localAppData = env["LOCALAPPDATA"]?.trim() || join(env["USERPROFILE"]?.trim() || homedir(), "AppData", "Local");
    return join(localAppData, "owlgate");
  }
  const home = env["HOME"]?.trim() || homedir();
  return join(home, ".local", "share", "owlgate");
}

function resolveDefaultShimDir(
  platform: NodeJS.Platform,
  installRoot: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (platform === "win32") return installRoot;
  const home = env["HOME"]?.trim() || homedir();
  return join(home, ".local", "bin");
}

function assertNotSymlink(target: string, kind: "dir" | "file", msg: string): void {
  try {
    const st = lstatSync(target);
    if (st.isSymbolicLink() || (kind === "dir" ? !st.isDirectory() : !st.isFile())) {
      throw new Error(msg);
    }
  } catch (err) {
    if (!err || (err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

function acquireInstallLock(lockFile: string): boolean {
  if (existsSync(lockFile)) {
    let stale = false;
    try {
      const rawPid = readFileSync(lockFile, "utf8").trim();
      const lp = Number.parseInt(rawPid, 10);
      if (!rawPid || !Number.isFinite(lp) || lp <= 0) {
        stale = true;
      } else {
        try {
          process.kill(lp, 0);
        } catch (ke) {
          if (ke && (ke as NodeJS.ErrnoException).code === "ESRCH") stale = true;
        }
      }
      if (!stale) {
        const lst = lstatSync(lockFile);
        if (Date.now() - lst.mtimeMs > LOCK_STALE_MS) stale = true;
      }
    } catch {
      stale = true;
    }
    if (stale) {
      rmSync(lockFile, { force: true });
    } else {
      return false;
    }
  }
  try {
    writeFileSync(lockFile, String(process.pid), { encoding: "utf8", flag: "wx" });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "EEXIST") return false;
    throw err;
  }
}

function parseSha256File(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const token = line.trim().split(/\s+/)[0] ?? "";
    if (SHA256_HEX_RE.test(token)) return token.toLowerCase();
  }
  return null;
}

function hasExactShimMarker(content: string, marker: string, caseInsensitive: boolean): boolean {
  const expected = caseInsensitive ? marker.toLowerCase() : marker;
  return content
    .split(/\r?\n/)
    .some((l) => (caseInsensitive ? l.trim().toLowerCase() : l.trim()) === expected);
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

function syncAssetsIntoDir(targetDir: string): { readonly ok: true; readonly files: readonly string[] } | { readonly ok: false; readonly error: string } {
  const absDir = resolve(targetDir);
  try {
    assertNotSymlink(absDir, "dir", `Asset target root is not a directory: ${absDir}`);
    mkdirSync(absDir, { recursive: true });
    const assets = getEmbeddedPackagedAssets();
    const written: string[] = [];
    const suffix = `${process.pid}-${randomBytes(4).toString("hex")}`;
    for (const [rel, content] of Object.entries(assets)) {
      if (!ALLOWED_SYNC_ASSETS.has(rel)) continue;
      const parts = rel.split("/");
      const subDir = join(absDir, parts[0]!);
      assertNotSymlink(subDir, "dir", `Target path is not a directory: ${subDir}`);
      mkdirSync(subDir, { recursive: true });
      const dst = join(absDir, ...parts);
      assertNotSymlink(dst, "file", `Target file is not a regular file: ${dst}`);
      const tmp = join(dirname(dst), `.${parts[parts.length - 1]!.replace(/[^A-Za-z0-9._-]/g, "_")}.tmp-${suffix}`);
      writeFileSync(tmp, content, "utf8");
      try {
        renameSync(tmp, dst);
      } catch (err) {
        rmSync(tmp, { force: true });
        throw err;
      }
      written.push(rel);
    }
    return { ok: true, files: written };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function buildNpmUpgradeInvocation(
  platform: NodeJS.Platform,
  targetVersion: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { readonly command: string; readonly args: readonly string[] } {
  const pkgSpec = `owlgate@${targetVersion}`;
  if (platform === "win32") {
    const comspec = env["ComSpec"]?.trim() || env["COMSPEC"]?.trim() || "cmd.exe";
    return { command: comspec, args: ["/d", "/s", "/c", "npm.cmd", "install", "-g", pkgSpec] };
  }
  return { command: "npm", args: ["install", "-g", pkgSpec] };
}

export function buildActiveCliVersionInvocation(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { readonly command: string; readonly args: readonly string[] } {
  if (platform === "win32") {
    const comspec = env["ComSpec"]?.trim() || env["COMSPEC"]?.trim() || "cmd.exe";
    return { command: comspec, args: ["/d", "/s", "/c", "owlgate", "version", "--json"] };
  }
  return { command: "owlgate", args: ["version", "--json"] };
}

const NPM_LOCAL_INSTALL_ERR_RE = /\b(?:EACCES|EPERM|EROFS|ENOSPC|EBUSY|EEXIST|EISDIR|ENOTEMPTY|permission denied|access is denied)\b/i;
const NPM_CONFIRMED_NETWORK_ERR_RE =
  /\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPROTO|ERR_SOCKET|E404|ETARGET|E502|E503|E504|getaddrinfo|fetch failed|network request|socket hang up|request to https?:\/\/|CERT_[A-Z_]+|UNABLE_TO_VERIFY_LEAF_SIGNATURE)\b/i;

export function classifyNpmUpgradeFailure(
  npmRes: Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr" | "error">,
): "UPGRADE_DOWNLOAD_FAILED" | "UPGRADE_INSTALL_FAILED" {
  if (npmRes.error) return "UPGRADE_INSTALL_FAILED";
  const combined = `${npmRes.stderr ?? ""}\n${npmRes.stdout ?? ""}`;
  if (NPM_LOCAL_INSTALL_ERR_RE.test(combined)) return "UPGRADE_INSTALL_FAILED";
  if (NPM_CONFIRMED_NETWORK_ERR_RE.test(combined)) return "UPGRADE_DOWNLOAD_FAILED";
  return "UPGRADE_INSTALL_FAILED";
}

function parseVersionProbeOutput(stdout: string | null | undefined): string | null {
  if (!stdout) return null;
  try {
    const parsed = JSON.parse(stdout.trim()) as { readonly ok?: boolean; readonly data?: { readonly version?: unknown } };
    if (parsed?.ok && typeof parsed.data?.version === "string") {
      return normalizeSemver(parsed.data.version);
    }
  } catch {
    // Caller treats null as failed probe.
  }
  return null;
}

function swapFileAtomic(src: string, dst: string, bak: string): { readonly hadPrev: boolean } {
  let hadPrev = false;
  if (existsSync(dst)) {
    renameSync(dst, bak);
    hadPrev = true;
  }
  try {
    renameSync(src, dst);
    return { hadPrev };
  } catch (err) {
    if (hadPrev) {
      try {
        renameSync(bak, dst);
      } catch {
        // Leave backup on disk if restore also fails.
      }
    }
    throw err;
  }
}

export async function handleV1Upgrade(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
  currentVersion: string,
  deps: UpgradeCommandDeps = {},
): Promise<{ readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }> {
  const syncAssetsDir = stringFlag(args.flags, "sync-assets");
  if (syncAssetsDir) {
    const synced = syncAssetsIntoDir(syncAssetsDir);
    if (!synced.ok) {
      return errorOutput("upgrade", "ASSET_SYNC_FAILED", synced.error, 1);
    }
    return okOutput("upgrade", { synced: true, files: synced.files });
  }

  const env = ctx.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const isWin = platform === "win32";
  const nodeBin = deps.nodeBin ?? process.execPath;
  const fetcher = deps.fetcher ?? fetch;
  const runSpawn =
    deps.spawnSyncFn ??
    ((cmd, cmdArgs, opts) =>
      spawnSync(cmd, [...cmdArgs], {
        encoding: opts.encoding,
        timeout: opts.timeout,
        env: opts.env,
        windowsHide: true,
      }));

  const rawSource = (stringFlag(args.flags, "source") ?? "auto").trim().toLowerCase();
  if (rawSource !== "auto" && rawSource !== "github" && rawSource !== "npm") {
    return errorOutput("upgrade", "INVALID_ARGUMENT", `不支持的 --source "${rawSource}"，仅支持 auto | github | npm。`, 2);
  }
  const sourceMode = rawSource as "auto" | "github" | "npm";
  const checkOnly = boolFlag(args.flags, "check");
  const force = boolFlag(args.flags, "force");

  const installRoot = deps.installRoot ? resolve(deps.installRoot) : resolveDefaultInstallRoot(platform, env);
  const shimDir = deps.shimDir ? resolve(deps.shimDir) : resolveDefaultShimDir(platform, installRoot, env);
  const modulePath = deps.currentModulePath ?? fileURLToPath(import.meta.url);
  const method: "github" | "npm" =
    sourceMode === "npm" ? "npm" : sourceMode === "github" ? "github" : isNpmGlobalInstall(modulePath, installRoot) ? "npm" : "github";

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
      return errorOutput("upgrade", "UPGRADE_DOWNLOAD_FAILED", `查询最新版本失败：${latest.error}`, 1);
    }
    targetVersion = latest.version;
  }

  const cmp = compareSemver(targetVersion, currentVersion);
  const downgradeBlocked = cmp < 0 && !force;
  const upToDate = cmp === 0 && !force;

  if (checkOnly) {
    const plainText =
      cmp > 0
        ? `发现新版本 v${targetVersion}（当前 v${currentVersion}，方式：${method}）。\n`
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
      }),
      plainText,
    };
  }

  if (downgradeBlocked) {
    const msg = `当前版本 v${currentVersion} 高于目标版本 v${targetVersion}，如需降级请传入 --force。`;
    return {
      ...errorOutput("upgrade", "DOWNGRADE_BLOCKED", msg, 1, `owlgate upgrade --version ${targetVersion} --force`),
      plainText: `${msg}\n`,
    };
  }

  if (upToDate) {
    const msg = `当前已是 v${currentVersion}，无需升级。`;
    return {
      ...okOutput("upgrade", {
        previousVersion: currentVersion,
        targetVersion,
        installedVersion: currentVersion,
        method,
        updated: false,
      }),
      plainText: `${msg}\n`,
    };
  }

  if (method === "npm") {
    const npmInv = buildNpmUpgradeInvocation(platform, targetVersion, env);
    const npmRes = runSpawn(npmInv.command, npmInv.args, {
      encoding: "utf8",
      timeout: 120_000,
      env: { ...process.env, ...env },
    });
    if (npmRes.error || npmRes.status !== 0) {
      const detail = (npmRes.stderr || npmRes.stdout || npmRes.error?.message || "npm install failed").trim();
      const errCode = classifyNpmUpgradeFailure(npmRes);
      return errorOutput("upgrade", errCode, `npm 升级失败：${detail}`, 1);
    }
    const activeInv = buildActiveCliVersionInvocation(platform, env);
    const activeProbe = runSpawn(activeInv.command, activeInv.args, {
      encoding: "utf8",
      timeout: 15_000,
      env: { ...process.env, ...env, NODE_USE_ENV_PROXY: "1" },
    });
    const activeVersion = !activeProbe.error && activeProbe.status === 0 ? parseVersionProbeOutput(activeProbe.stdout) : null;
    if (activeVersion !== targetVersion) {
      return errorOutput(
        "upgrade",
        "UPGRADE_VERIFY_FAILED",
        `npm 安装已退出，但当前生效的 owlgate CLI 版本不匹配（预期 v${targetVersion}，实际 ${activeVersion ? `v${activeVersion}` : "无法解析"}）。请检查 PATH 中是否被其他 shim 覆盖。`,
        1,
      );
    }
    const msg = `已通过 npm 升级至 v${targetVersion}。`;
    return {
      ...okOutput("upgrade", {
        previousVersion: currentVersion,
        targetVersion,
        installedVersion: activeVersion,
        method: "npm",
        updated: true,
      }),
      plainText: `${msg}\n`,
    };
  }

  const releaseBase = (deps.releaseBaseUrl ?? GITHUB_RELEASE_BASE).replace(/\/+$/, "");
  const bundleUrl = `${releaseBase}/v${targetVersion}/owlgate-${targetVersion}.mjs`;
  const shaUrl = `${bundleUrl}.sha256`;

  let bundleBuf: Buffer;
  let expectedSha: string;
  try {
    const [bundleRes, shaRes] = await Promise.all([
      fetcher(bundleUrl, { headers: { "User-Agent": "owlgate" }, signal: AbortSignal.timeout(45_000) }),
      fetcher(shaUrl, { headers: { "User-Agent": "owlgate" }, signal: AbortSignal.timeout(15_000) }),
    ]);
    if (!bundleRes.ok) {
      return errorOutput("upgrade", "UPGRADE_DOWNLOAD_FAILED", `下载 v${targetVersion} 失败（HTTP ${bundleRes.status}）。`, 1);
    }
    if (!shaRes.ok) {
      return errorOutput("upgrade", "UPGRADE_VERIFY_FAILED", `下载 v${targetVersion} 校验文件失败（HTTP ${shaRes.status}）。`, 1);
    }
    const parsedSha = parseSha256File(await shaRes.text());
    if (!parsedSha) {
      return errorOutput("upgrade", "UPGRADE_VERIFY_FAILED", `v${targetVersion} 的 .sha256 校验文件格式无效。`, 1);
    }
    expectedSha = parsedSha;
    bundleBuf = Buffer.from(await bundleRes.arrayBuffer());
  } catch (err) {
    return errorOutput(
      "upgrade",
      "UPGRADE_DOWNLOAD_FAILED",
      `下载 v${targetVersion} 失败：${err instanceof Error ? err.message : String(err)}`,
      1,
    );
  }

  const actualSha = createHash("sha256").update(bundleBuf).digest("hex");
  if (actualSha !== expectedSha) {
    return errorOutput(
      "upgrade",
      "UPGRADE_VERIFY_FAILED",
      `SHA-256 校验失败（预期 ${expectedSha.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…）。`,
      1,
    );
  }

  try {
    assertNotSymlink(installRoot, "dir", `安装目录不是普通目录：${installRoot}`);
    mkdirSync(installRoot, { recursive: true });
  } catch (err) {
    return errorOutput("upgrade", "UPGRADE_INSTALL_FAILED", err instanceof Error ? err.message : String(err), 1);
  }

  const lockFile = join(installRoot, ".install.lock");
  if (!acquireInstallLock(lockFile)) {
    return errorOutput("upgrade", "INSTALL_LOCKED", "Another OwlGate install is already in progress", 1);
  }

  const suffix = `${process.pid}-${randomBytes(4).toString("hex")}`;
  const binDir = join(installRoot, "bin");
  const bundleDst = join(binDir, "owlgate.bundle.mjs");
  const bundleTmp = join(binDir, `.owlgate.tmp-${suffix}.mjs`);
  const bundleBak = join(binDir, `.owlgate.bak-${suffix}.mjs`);
  const shimTmp = join(shimDir, `.owlgate-shim-${suffix}`);
  const shimBak = join(shimDir, `.owlgate-shim-bak-${suffix}`);
  const swappedSteps: Array<{ readonly dst: string; readonly bak: string; readonly hadPrev: boolean }> = [];
  let committed = false;
  let restoreFailed = false;
  let shimPreserved = false;

  try {
    assertNotSymlink(binDir, "dir", `目标目录不是普通目录：${binDir}`);
    mkdirSync(binDir, { recursive: true });
    assertNotSymlink(bundleDst, "file", `目标文件不是普通文件：${bundleDst}`);

    const shimPath = join(shimDir, isWin ? "owlgate.cmd" : "owlgate");
    const marker = isWin ? WIN_SHIM_MARKER : UNIX_SHIM_MARKER;
    let shimExists = false;
    let shimManaged = true;
    let existingShimContent = "";
    try {
      const st = lstatSync(shimPath);
      shimExists = true;
      if (!st.isSymbolicLink() && st.isFile()) {
        existingShimContent = readFileSync(shimPath, "utf8");
        shimManaged = hasExactShimMarker(existingShimContent, marker, isWin);
      } else {
        shimManaged = false;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        shimExists = true;
        shimManaged = false;
      }
    }
    const preserveElectronNodeMode =
      isWin ||
      env["ELECTRON_RUN_AS_NODE"] === "1" ||
      process.env["ELECTRON_RUN_AS_NODE"] === "1" ||
      /\bELECTRON_RUN_AS_NODE=1\b/i.test(existingShimContent);

    writeFileSync(bundleTmp, bundleBuf);

    const probeEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...env,
      NODE_USE_ENV_PROXY: "1",
      ...(preserveElectronNodeMode ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
    };
    const probe = runSpawn(nodeBin, [bundleTmp, "version", "--json"], {
      encoding: "utf8",
      timeout: 15_000,
      env: probeEnv,
    });
    const probedVersion = !probe.error && probe.status === 0 ? parseVersionProbeOutput(probe.stdout) : null;
    if (probedVersion !== targetVersion) {
      return errorOutput(
        "upgrade",
        "UPGRADE_VERIFY_FAILED",
        `下载的包自检版本号不匹配（预期 v${targetVersion}，实际 ${probedVersion ? `v${probedVersion}` : "无法解析"}）。`,
        1,
      );
    }

    const swapped = swapFileAtomic(bundleTmp, bundleDst, bundleBak);
    swappedSteps.push({ dst: bundleDst, bak: bundleBak, hadPrev: swapped.hadPrev });

    if (shimExists && !shimManaged) {
      shimPreserved = true;
    } else {
      if (!isWin) {
        assertNotSymlink(shimDir, "dir", `Shim 目录不是普通目录：${shimDir}`);
        mkdirSync(shimDir, { recursive: true });
      }
      const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
      const unixEnvPrefix = preserveElectronNodeMode ? "ELECTRON_RUN_AS_NODE=1 NODE_USE_ENV_PROXY=1" : "NODE_USE_ENV_PROXY=1";
      const desiredShim = isWin
        ? `@echo off\r\n${marker}\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\nset "NODE_USE_ENV_PROXY=1"\r\n"${nodeBin}" "${bundleDst}" %*\r\n`
        : `#!/bin/sh\n${marker}\n${unixEnvPrefix} exec ${q(nodeBin)} ${q(bundleDst)} "$@"\n`;
      writeFileSync(shimTmp, desiredShim, isWin ? "utf8" : { encoding: "utf8", mode: 0o755 });
      if (!isWin) chmodSync(shimTmp, 0o755);
      const shimSwapped = swapFileAtomic(shimTmp, shimPath, shimBak);
      swappedSteps.push({ dst: shimPath, bak: shimBak, hadPrev: shimSwapped.hadPrev });
    }

    committed = true;
    for (const step of swappedSteps) {
      if (step.hadPrev) rmSync(step.bak, { force: true });
    }

    // Best-effort sync of embedded policy/prompts assets from the newly installed bundle.
    runSpawn(nodeBin, [bundleDst, "upgrade", "--sync-assets", installRoot, "--json"], {
      encoding: "utf8",
      timeout: 15_000,
      env: probeEnv,
    });

    const msg = `已升级至 v${targetVersion}（${bundleDst}）${shimPreserved ? "，已保留现有非插件管理 shim" : ""}。`;
    return {
      ...okOutput("upgrade", {
        previousVersion: currentVersion,
        targetVersion,
        installedVersion: targetVersion,
        method: "github",
        installPath: bundleDst,
        shimPreserved,
        updated: true,
      }),
      plainText: `${msg}\n`,
    };
  } catch (err) {
    if (!committed) {
      for (let i = swappedSteps.length - 1; i >= 0; i -= 1) {
        const step = swappedSteps[i]!;
        if (step.hadPrev) {
          try {
            renameSync(step.bak, step.dst);
          } catch {
            try {
              rmSync(step.dst, { force: true });
              renameSync(step.bak, step.dst);
            } catch {
              restoreFailed = true;
            }
          }
        } else {
          rmSync(step.dst, { force: true });
        }
      }
    }
    const baseMsg = err instanceof Error ? err.message : String(err);
    const msg = restoreFailed ? `${baseMsg}（部分回滚失败，备份保留在原目录）` : baseMsg;
    return errorOutput("upgrade", "UPGRADE_INSTALL_FAILED", msg, 1);
  } finally {
    rmSync(bundleTmp, { force: true });
    rmSync(shimTmp, { force: true });
    if (committed || !restoreFailed) {
      rmSync(bundleBak, { force: true });
      rmSync(shimBak, { force: true });
    }
    rmSync(lockFile, { force: true });
  }
}
