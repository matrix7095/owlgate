import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const INSTALL_LINE = /^(npm install -g https:\/\/github\.com\/matrix7095\/owlgate\/archive\/refs\/tags\/)v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.tar\.gz$/m;

export interface SyncVersionOptions {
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

function updateJsonVersion(filePath: string, version: string): boolean {
  const before = readFileSync(filePath, "utf8");
  const parsed = JSON.parse(before) as { version?: string };
  if (parsed.version === version) return false;
  parsed.version = version;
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
  const updatedFiles: string[] = [];

  for (const name of ["README.md", "README.zh-CN.md"]) {
    const readme = join(root, name);
    if (existsSync(readme) && replaceExactlyOne(readme, INSTALL_LINE, "$1" + tag + ".tar.gz", "OwlGate install command")) {
      updatedFiles.push(name);
    }
  }

  const orcaManifest = join(root, "orca-plugin.json");
  if (existsSync(orcaManifest) && updateJsonVersion(orcaManifest, version)) {
    updatedFiles.push("orca-plugin.json");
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

  const pluginVersionFile = join(root, "src/apps/plugin/plugin-version.ts");
  const orcaEnvFile = join(root, "src/apps/plugin/orca-env.ts");
  const versionTargetRel = existsSync(pluginVersionFile)
    ? "src/apps/plugin/plugin-version.ts"
    : existsSync(orcaEnvFile)
      ? "src/apps/plugin/orca-env.ts"
      : null;
  if (
    versionTargetRel &&
    replaceExactlyOne(
      join(root, versionTargetRel),
      /export const DEFAULT_RELEASE_TAG = "v[^"]+";/,
      `export const DEFAULT_RELEASE_TAG = "${tag}";`,
      "DEFAULT_RELEASE_TAG",
    )
  ) {
    updatedFiles.push(versionTargetRel);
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

  if (!options.skipBuild) {
    execFileSync(process.execPath, ["--import", "tsx", join(root, "tools/build.ts"), "--shipped"], {
      cwd: root,
      stdio: "inherit",
    });
    const bundleOut = execFileSync(process.execPath, [join(root, "bin/owlgate.bundle.mjs"), "version", "--json"], {
      cwd: root,
      encoding: "utf8",
    });
    const parsed = JSON.parse(bundleOut) as { ok?: boolean; data?: { version?: string } };
    if (!parsed.ok || parsed.data?.version !== version) {
      throw new Error(`Built bundle reported version "${String(parsed.data?.version)}" instead of "${version}".`);
    }
    updatedFiles.push("bin/owlgate.bundle.mjs");
    if (existsSync(join(root, "bin/owlgate-worker.bundle.mjs"))) {
      updatedFiles.push("bin/owlgate-worker.bundle.mjs");
    }
  }

  return { version, tag, updatedFiles };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const skipBuild = process.argv.includes("--skip-build");
  const res = syncVersionFiles(process.cwd(), { skipBuild });
  console.log(`Synced OwlGate release version ${res.version} (${res.tag}): ${res.updatedFiles.join(", ") || "no changes"}`);
}
