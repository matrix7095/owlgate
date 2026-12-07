import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function extractChangelogSection(changelog: string, version: string): string {
  const escaped = version.replace(/\./g, "\\.");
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

function remoteTagExists(tag: string, cwd: string): boolean {
  const out = execFileSync("git", ["ls-remote", "--tags", "origin", `refs/tags/${tag}`], {
    cwd,
    encoding: "utf8",
  }).trim();
  return out.length > 0;
}

function githubReleaseExists(tag: string, cwd: string): boolean {
  try {
    execFileSync("gh", ["release", "view", tag, "--json", "tagName"], { cwd, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const root = process.cwd();
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: string };
  const version = typeof pkg.version === "string" ? pkg.version.trim() : "";
  if (!version) throw new Error("Missing package.json version.");
  const tag = `v${version}`;

  const bundleOut = execFileSync(process.execPath, [join(root, "bin/owlgate.bundle.mjs"), "version", "--json"], {
    cwd: root,
    encoding: "utf8",
  });
  const parsed = JSON.parse(bundleOut) as { ok?: boolean; data?: { version?: string } };
  if (!parsed.ok || parsed.data?.version !== version) {
    throw new Error(`bin/owlgate.bundle.mjs reported "${String(parsed.data?.version)}" instead of "${version}".`);
  }

  const hasTag = remoteTagExists(tag, root);
  const hasRelease = githubReleaseExists(tag, root);
  if (hasTag && hasRelease) {
    console.log(`Tag ${tag} and GitHub release already exist; skipping.`);
    process.exit(0);
  }

  if (!hasTag) {
    execFileSync("git", ["tag", "-a", tag, "HEAD", "-m", tag], { cwd: root, stdio: "inherit" });
    execFileSync("git", ["push", "origin", tag], { cwd: root, stdio: "inherit" });
  }
  if (!hasRelease) {
    const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    const notes = extractChangelogSection(changelog, version);
    execFileSync("gh", ["release", "create", tag, "--title", tag, "--notes", notes], {
      cwd: root,
      stdio: "inherit",
    });
  }
  console.log(`Published GitHub release ${tag}.`);
}
