import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export type GithubReleaseState = "missing" | "draft" | "published";

export function isPrereleaseVersion(version: string): boolean {
  return version.includes("-");
}

function isPublicationTime(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const time = Date.parse(value);
  if (!(time > 0 && time <= Date.now())) return false;
  const iso = new Date(time).toISOString();
  return value === iso || value === iso.replace(".000Z", "Z");
}

export function classifyGithubReleaseState(
  view: { readonly tagName?: unknown; readonly isDraft?: unknown; readonly publishedAt?: unknown } | null,
  tag: string,
): GithubReleaseState {
  if (view === null) return "missing";
  if (view.tagName === tag && view.isDraft === true) return "draft";
  if (view.tagName === tag && view.isDraft === false && isPublicationTime(view.publishedAt)) return "published";
  throw new Error(`Invalid GitHub release response for ${tag}.`);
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

// Changesets passes publishing credentials and action inputs to its publish script.
export function releaseCheckEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const keys = ["PATH", "HOME", "CI", "LANG", "TMPDIR", "TEMP", "TMP", "SYSTEMROOT", "USERPROFILE", "VITEST_MAX_WORKERS"];
  return Object.fromEntries(Object.entries(env).filter(([key]) => keys.includes(key.toUpperCase())));
}

function runReleaseChecks(cwd: string): void {
  const env = releaseCheckEnv(process.env);
  for (const script of ["verify", "check:install"]) {
    execFileSync("pnpm", ["run", script], { cwd, env, stdio: "inherit", shell: process.platform === "win32" });
  }
}

function assertBundleReportsVersion(bundlePath: string, expectedVersion: string, cwd: string): void {
  const bundleOut = execFileSync(process.execPath, [bundlePath, "version", "--json"], {
    cwd,
    env: releaseCheckEnv(process.env),
    encoding: "utf8",
  });
  const parsed = JSON.parse(bundleOut) as { ok?: boolean; data?: { version?: string } };
  if (parsed.ok !== true || parsed.data?.version !== expectedVersion) {
    throw new Error(`${bundlePath} reported "${String(parsed.data?.version)}" instead of "${expectedVersion}".`);
  }
}

export function verifyCommittedBundle(ref: string, expectedVersion: string, cwd: string): void {
  if (ref !== "HEAD") {
    if (spawnSync("git", ["merge-base", "--is-ancestor", ref, "HEAD"], { cwd }).status !== 0) {
      throw new Error(`Tagged commit ${ref} is not an ancestor of HEAD.`);
    }
    const bundles = (tree: string) => execFileSync(
      "git", ["ls-tree", tree, "--", "bin/owlgate.bundle.mjs", "bin/owlgate-worker.bundle.mjs"],
      { cwd, encoding: "utf8" },
    ).trim();
    const tagged = bundles(ref);
    if (tagged.split("\n").length !== 2 || tagged !== bundles("HEAD")) {
      throw new Error(`Tagged bundles differ from HEAD at ${ref}.`);
    }
  }
  const content = execFileSync("git", ["show", "HEAD:bin/owlgate.bundle.mjs"], {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  const scratchDir = mkdtempSync(join(tmpdir(), "owlgate-release-verify-"));
  try {
    const tmpBundle = join(scratchDir, "owlgate.bundle.mjs");
    writeFileSync(tmpBundle, content, "utf8");
    assertBundleReportsVersion(tmpBundle, expectedVersion, scratchDir);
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

export function resolveRemoteTagCommit(tag: string, cwd: string): string | null {
  const ref = `refs/tags/${tag}`;
  const out = execFileSync("git", ["ls-remote", "--refs", "--tags", "origin", ref], {
    cwd,
    encoding: "utf8",
  }).trim();
  if (!out) return null;
  const [oid, name, extra] = out.split("\t");
  if (!oid || !/^[0-9a-f]{40}$/.test(oid) || name !== ref || extra !== undefined) {
    throw new Error(`Ambiguous remote tag ${tag}.`);
  }
  execFileSync("git", ["fetch", "--no-tags", "origin", ref], {
    cwd,
    stdio: "inherit",
  });
  const [fetched, commit] = execFileSync("git", ["rev-parse", "FETCH_HEAD", "FETCH_HEAD^{commit}"], {
    cwd,
    encoding: "utf8",
  }).trim().split(/\r?\n/);
  if (!commit || fetched !== oid) throw new Error(`Remote tag ${tag} changed while fetching.`);
  return commit;
}

function getGithubReleaseState(tag: string, cwd: string): GithubReleaseState {
  let out: string;
  try {
    out = execFileSync("gh", ["release", "view", tag, "--json", "tagName,isDraft,publishedAt"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "missing";
  }
  return classifyGithubReleaseState(JSON.parse(out), tag);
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

function readNpmVersion(pkgName: string, version: string, cwd: string): string | null {
  try {
    const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
    return execFileSync(npmBin, ["view", `${pkgName}@${version}`, "version"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      shell: process.platform === "win32",
    }).trim();
  } catch {
    return null;
  }
}

export function npmEnabled(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env["NPM_TOKEN"]?.trim()) || env["OWLGATE_NPM_TRUSTED"] === "true";
}

function publishToNpmIfConfigured(pkgName: string, version: string, cwd: string): void {
  if (!npmEnabled(process.env)) {
    console.log("Npm publication not configured; skipping npm publish (GitHub Release published).");
    return;
  }
  if (readNpmVersion(pkgName, version, cwd) === version) {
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

interface TaggedPublication {
  readonly tagCommit: string;
  readonly releaseState: GithubReleaseState;
  readonly npmEnabled: boolean;
  readonly npmVersion: string | null;
}

export function isPublicationComplete(state: TaggedPublication | null, version: string): boolean {
  return Boolean(state?.tagCommit) && state?.releaseState === "published" &&
    (state.npmEnabled === false || state.npmVersion === version);
}

function inspectPublication(pkgName: string, version: string, root: string): TaggedPublication | null {
  const tag = `v${version}`;
  const tagCommit = resolveRemoteTagCommit(tag, root);
  if (!tagCommit) return null;
  verifyCommittedBundle(tagCommit, version, root);
  const releaseState = getGithubReleaseState(tag, root);
  const enabled = npmEnabled(process.env);
  const npmVersion = enabled && releaseState === "published" ? readNpmVersion(pkgName, version, root) : null;
  return { tagCommit, releaseState, npmEnabled: enabled, npmVersion };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  if (process.argv.length > 2 && (process.argv.length !== 3 || process.argv[2] !== "--verify")) {
    throw new Error("Expected only the optional --verify argument.");
  }
  const root = process.cwd();
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: string; version?: string };
  const pkgName = typeof pkg.name === "string" && pkg.name.trim() ? pkg.name.trim() : "owlgate";
  const version = typeof pkg.version === "string" ? pkg.version.trim() : "";
  if (!version) throw new Error("Missing package.json version.");
  const tag = `v${version}`;
  let state = inspectPublication(pkgName, version, root);
  if (process.argv[2] === "--verify" && !isPublicationComplete(state, version)) {
    runReleaseChecks(root);
    const current = inspectPublication(pkgName, version, root);
    if (state && state.tagCommit !== current?.tagCommit) {
      throw new Error(`Remote tag ${tag} changed during verification.`);
    }
    state = current;
  }
  if (state && isPublicationComplete(state, version)) {
    console.log(`Tag ${tag} (${state.tagCommit}) and GitHub release already published with verified bundle; skipping.`);
    process.exit(0);
  }
  const headCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const tagCommit = state?.tagCommit;
  const releaseState = state?.releaseState ?? getGithubReleaseState(tag, root);
  if (releaseState === "published") {
    if (!tagCommit) throw new Error(`GitHub release ${tag} exists without its remote tag.`);
    if (tagCommit !== headCommit) {
      throw new Error(`Remote tag ${tag} points to ${tagCommit}, which does not match HEAD ${headCommit} for npm retry.`);
    }
    buildOfflineReleaseAssets(root, version);
    publishToNpmIfConfigured(pkgName, version, root);
    process.exit(0);
  }
  if (tagCommit && tagCommit !== headCommit) {
    throw new Error(`Remote tag ${tag} points to ${tagCommit}, which does not match HEAD ${headCommit}.`);
  }
  if (!tagCommit) {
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
