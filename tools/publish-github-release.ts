import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export type GithubReleaseState = "missing" | "draft" | "published";

export function isPrereleaseVersion(version: string): boolean {
  return version.includes("-");
}

export function classifyGithubReleaseState(
  view: { readonly tagName?: string; readonly isDraft?: boolean } | null,
): GithubReleaseState {
  if (!view?.tagName) return "missing";
  return view.isDraft ? "draft" : "published";
}

export function extractChangelogSection(changelog: string, version: string): string {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const startRe = new RegExp(`^## ${escaped}(?: \\([^)]+\\))?\\s*$`, "m");
  const startMatch = startRe.exec(changelog);
  if (!startMatch || startMatch.index === undefined) {
    return `Release v${version}`;
  }
  const rest = changelog.slice(startMatch.index + startMatch[0].length);
  const nextHeading = /^## /m.exec(rest);
  const body = (nextHeading ? rest.slice(0, nextHeading.index) : rest).trim();
  return body || `Release v${version}`;
}

function assertBundleReportsVersion(bundlePath: string, expectedVersion: string, cwd: string): void {
  const bundleOut = execFileSync(process.execPath, [bundlePath, "version", "--json"], {
    cwd,
    encoding: "utf8",
  });
  const parsed = JSON.parse(bundleOut) as { ok?: boolean; data?: { version?: string } };
  if (!parsed.ok || parsed.data?.version !== expectedVersion) {
    throw new Error(`${bundlePath} reported "${String(parsed.data?.version)}" instead of "${expectedVersion}".`);
  }
}

function verifyCommittedBundle(ref: string, expectedVersion: string, cwd: string): void {
  const content = execFileSync("git", ["show", `${ref}:bin/owlgate.bundle.mjs`], {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  const scratchDir = mkdtempSync(join(tmpdir(), "owlgate-release-verify-"));
  try {
    const tmpBundle = join(scratchDir, "owlgate.bundle.mjs");
    writeFileSync(tmpBundle, content, "utf8");
    assertBundleReportsVersion(tmpBundle, expectedVersion, cwd);
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }
}

function assertCleanReleaseFiles(cwd: string): void {
  const dirty = execFileSync(
    "git",
    ["status", "--porcelain", "--", "bin/owlgate.bundle.mjs", "bin/owlgate-worker.bundle.mjs", "package.json", "orca-plugin.json"],
    { cwd, encoding: "utf8" },
  ).trim();
  if (dirty) {
    throw new Error(`Committed release files diverge from working tree:\n${dirty}`);
  }
}

function remoteTagExists(tag: string, cwd: string): boolean {
  const out = execFileSync("git", ["ls-remote", "--tags", "origin", `refs/tags/${tag}`], {
    cwd,
    encoding: "utf8",
  }).trim();
  return out.length > 0;
}

function fetchAndResolveRemoteTagCommit(tag: string, cwd: string): string {
  execFileSync("git", ["fetch", "--no-tags", "origin", `refs/tags/${tag}`], {
    cwd,
    stdio: "inherit",
  });
  return execFileSync("git", ["rev-parse", "FETCH_HEAD^{commit}"], {
    cwd,
    encoding: "utf8",
  }).trim();
}

function getGithubReleaseState(tag: string, cwd: string): GithubReleaseState {
  try {
    const out = execFileSync("gh", ["release", "view", tag, "--json", "tagName,isDraft,publishedAt"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const parsed = JSON.parse(out) as { tagName?: string; isDraft?: boolean };
    return classifyGithubReleaseState(parsed);
  } catch {
    return "missing";
  }
}

export function buildOfflineReleaseAssets(root: string, version: string): { readonly bundlePath: string; readonly shaPath: string } {
  const builtDist = join(root, "dist/owlgate.mjs");
  if (!existsSync(builtDist)) {
    execFileSync(process.execPath, ["--import", "tsx", join(root, "tools/build.ts")], {
      cwd: root,
      stdio: "inherit",
    });
  }
  assertBundleReportsVersion(builtDist, version, root);
  const versionedBundle = join(root, `dist/owlgate-${version}.mjs`);
  copyFileSync(builtDist, versionedBundle);
  const digest = createHash("sha256").update(readFileSync(versionedBundle)).digest("hex");
  const shaPath = `${versionedBundle}.sha256`;
  writeFileSync(shaPath, `${digest}  ${basename(versionedBundle)}\n`, "utf8");
  return { bundlePath: versionedBundle, shaPath };
}

function getGitIdentityArgs(cwd: string): readonly string[] {
  const readConfig = (key: string): string => {
    try {
      return execFileSync("git", ["config", "--get", key], {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return "";
    }
  };
  const args: string[] = [];
  if (!readConfig("user.name")) {
    args.push("-c", "user.name=github-actions[bot]");
  }
  if (!readConfig("user.email")) {
    args.push("-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com");
  }
  return args;
}

function isNpmVersionPublished(pkgName: string, version: string, cwd: string): boolean {
  try {
    const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
    const out = execFileSync(npmBin, ["view", `${pkgName}@${version}`, "version"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      shell: process.platform === "win32",
    }).trim();
    return out === version;
  } catch {
    return false;
  }
}

const npmEnabled = () => Boolean(process.env["NPM_TOKEN"]?.trim()) || process.env["OWLGATE_NPM_TRUSTED"] === "true";

function publishToNpmIfConfigured(pkgName: string, version: string, cwd: string): void {
  if (!npmEnabled()) {
    console.log("Npm publication not configured; skipping npm publish (GitHub Release published).");
    return;
  }
  if (isNpmVersionPublished(pkgName, version, cwd)) {
    console.log(`npm package ${pkgName}@${version} is already published; skipping.`);
    return;
  }
  const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
  execFileSync(npmBin, ["publish", "--provenance"], {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const root = process.cwd();
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: string; version?: string };
  const pkgName = typeof pkg.name === "string" && pkg.name.trim() ? pkg.name.trim() : "owlgate";
  const version = typeof pkg.version === "string" ? pkg.version.trim() : "";
  if (!version) throw new Error("Missing package.json version.");
  const tag = `v${version}`;
  const headCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();

  const hasTag = remoteTagExists(tag, root);
  const releaseState = getGithubReleaseState(tag, root);

  if (hasTag) {
    const tagCommit = fetchAndResolveRemoteTagCommit(tag, root);
    verifyCommittedBundle("FETCH_HEAD", version, root);
    if (releaseState === "published") {
      if (npmEnabled() && !isNpmVersionPublished(pkgName, version, root)) {
        if (tagCommit !== headCommit) {
          throw new Error(`Remote tag ${tag} points to ${tagCommit}, which does not match HEAD ${headCommit} for npm retry.`);
        }
        buildOfflineReleaseAssets(root, version);
        publishToNpmIfConfigured(pkgName, version, root);
        process.exit(0);
      }
      console.log(`Tag ${tag} (${tagCommit}) and GitHub release already published with verified bundle; skipping.`);
      process.exit(0);
    }
    if (tagCommit !== headCommit) {
      throw new Error(`Remote tag ${tag} points to ${tagCommit}, which does not match HEAD ${headCommit}.`);
    }
  } else {
    assertCleanReleaseFiles(root);
    verifyCommittedBundle("HEAD", version, root);
    const identityArgs = getGitIdentityArgs(root);
    execFileSync("git", [...identityArgs, "tag", "-a", tag, "HEAD", "-m", tag], { cwd: root, stdio: "inherit" });
    execFileSync("git", ["push", "origin", tag], { cwd: root, stdio: "inherit" });
  }

  const assets = buildOfflineReleaseAssets(root, version);
  const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  const notes = extractChangelogSection(changelog, version);
  const prereleaseArgs = isPrereleaseVersion(version) ? ["--prerelease"] : [];

  if (releaseState === "draft") {
    execFileSync("gh", ["release", "upload", tag, assets.bundlePath, assets.shaPath, "--clobber"], {
      cwd: root,
      stdio: "inherit",
    });
    execFileSync(
      "gh",
      ["release", "edit", tag, "--draft=false", "--title", tag, "--notes", notes, ...prereleaseArgs],
      { cwd: root, stdio: "inherit" },
    );
  } else {
    execFileSync(
      "gh",
      [
        "release",
        "create",
        tag,
        assets.bundlePath,
        assets.shaPath,
        "--title",
        tag,
        "--notes",
        notes,
        ...prereleaseArgs,
      ],
      { cwd: root, stdio: "inherit" },
    );
  }

  publishToNpmIfConfigured(pkgName, version, root);
  console.log(`Published GitHub release ${tag}.`);
}
