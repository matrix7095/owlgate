import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export interface SyncVersionOptions {
  readonly date?: string;
  readonly skipBuild?: boolean;
}

export interface SyncVersionResult {
  readonly version: string;
  readonly tag: string;
  readonly updatedFiles: readonly string[];
}

function replaceExactlyOne(
  filePath: string,
  pattern: RegExp,
  replacement: string,
  label: string,
): boolean {
  const before = readFileSync(filePath, "utf8");
  const matches = before.match(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`));
  if (!matches || matches.length !== 1) {
    throw new Error(`Expected exactly 1 ${label} match in ${filePath}, found ${matches?.length ?? 0}.`);
  }
  const after = before.replace(pattern, replacement);
  if (after === before) return false;
  writeFileSync(filePath, after, "utf8");
  return true;
}

function updateJsonVersion(filePath: string, version: string, includeRootPackage = false): boolean {
  const before = readFileSync(filePath, "utf8");
  const parsed = JSON.parse(before) as {
    version?: string;
    packages?: Record<string, { version?: string }>;
  };
  let changed = false;
  if (parsed.version !== version) {
    parsed.version = version;
    changed = true;
  }
  if (includeRootPackage && parsed.packages?.[""] && parsed.packages[""].version !== version) {
    parsed.packages[""].version = version;
    changed = true;
  }
  if (!changed) return false;
  writeFileSync(filePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  return true;
}

export function syncVersionFiles(rootDir: string, options: SyncVersionOptions = {}): SyncVersionResult {
  const root = resolve(rootDir);
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: string };
  const version = typeof pkg.version === "string" ? pkg.version.trim() : "";
  if (!SEMVER_RE.test(version)) {
    throw new Error(`Invalid package.json version: "${version}"`);
  }
  const tag = `v${version}`;
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  const updatedFiles: string[] = [];

  const orcaManifest = join(root, "orca-plugin.json");
  if (existsSync(orcaManifest) && updateJsonVersion(orcaManifest, version)) {
    updatedFiles.push("orca-plugin.json");
  }

  const lockFile = join(root, "package-lock.json");
  if (existsSync(lockFile) && updateJsonVersion(lockFile, version, true)) {
    updatedFiles.push("package-lock.json");
  }

  const dispatchFile = join(root, "src/apps/cli/dispatch.ts");
  if (
    existsSync(dispatchFile) &&
    replaceExactlyOne(
      dispatchFile,
      /export const CLI_VERSION = "[^"]+";/,
      `export const CLI_VERSION = "${version}";`,
      "CLI_VERSION",
    )
  ) {
    updatedFiles.push("src/apps/cli/dispatch.ts");
  }

  const orcaEnvFile = join(root, "src/apps/plugin/orca-env.ts");
  if (
    existsSync(orcaEnvFile) &&
    replaceExactlyOne(
      orcaEnvFile,
      /export const DEFAULT_RELEASE_TAG = "v[^"]+";/,
      `export const DEFAULT_RELEASE_TAG = "${tag}";`,
      "DEFAULT_RELEASE_TAG",
    )
  ) {
    updatedFiles.push("src/apps/plugin/orca-env.ts");
  }

  const goldenTest = join(root, "tests/contract/cli-golden.test.ts");
  if (
    existsSync(goldenTest) &&
    replaceExactlyOne(
      goldenTest,
      /version: "\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?",/,
      `version: "${version}",`,
      "golden CLI version",
    )
  ) {
    updatedFiles.push("tests/contract/cli-golden.test.ts");
  }

  const changelogPath = join(root, "CHANGELOG.md");
  if (existsSync(changelogPath)) {
    const before = readFileSync(changelogPath, "utf8");
    const headingRe = new RegExp(`^## ${version.replace(/\./g, "\\.")}(?! \\(\\d{4}-\\d{2}-\\d{2}\\))$`, "m");
    if (headingRe.test(before)) {
      writeFileSync(changelogPath, before.replace(headingRe, `## ${version} (${date})`), "utf8");
      updatedFiles.push("CHANGELOG.md");
    }
  }

  if (!options.skipBuild) {
    const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
    execFileSync(npmBin, ["run", "build"], { cwd: root, stdio: "inherit" });
    const bundleOut = execFileSync(process.execPath, [join(root, "bin/owlgate.bundle.mjs"), "version", "--json"], {
      cwd: root,
      encoding: "utf8",
    });
    const parsed = JSON.parse(bundleOut) as { ok?: boolean; data?: { version?: string } };
    if (!parsed.ok || parsed.data?.version !== version) {
      throw new Error(`Built bundle reported version "${String(parsed.data?.version)}" instead of "${version}".`);
    }
    updatedFiles.push("bin/owlgate.bundle.mjs");
  }

  return { version, tag, updatedFiles };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const skipBuild = process.argv.includes("--skip-build");
  const res = syncVersionFiles(process.cwd(), { skipBuild });
  console.log(`Synced OwlGate release version ${res.version} (${res.tag}): ${res.updatedFiles.join(", ") || "no changes"}`);
}
