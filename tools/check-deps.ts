import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");
export const MAX_RUNTIME_DEPENDENCIES = 3;

export interface DepPolicyResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly runtimeCount: number;
}

export function checkDependenciesPolicy(
  pkg: {
    readonly dependencies?: Record<string, string>;
    readonly devDependencies?: Record<string, string>;
    readonly scripts?: Record<string, string>;
  },
  depsDocMarkdown: string,
): DepPolicyResult {
  const errors: string[] = [];
  const runtimeDeps = pkg.dependencies ?? {};
  const devDeps = pkg.devDependencies ?? {};
  const scripts = pkg.scripts ?? {};

  const runtimeNames = Object.keys(runtimeDeps);
  if (runtimeNames.length > MAX_RUNTIME_DEPENDENCIES) {
    errors.push(
      `Runtime dependencies count (${runtimeNames.length}) exceeds allowlist limit ${MAX_RUNTIME_DEPENDENCIES}.`,
    );
  }

  for (const [name, version] of Object.entries(runtimeDeps)) {
    if (/^[\^~><=*]/.test(version)) {
      errors.push(
        `Runtime dependency "${name}" must pin an exact version (found "${version}").`,
      );
    }
    if (!depsDocMarkdown.includes(`\`${name}\``)) {
      errors.push(`Runtime dependency "${name}" is not documented in docs/dependencies.md.`);
    }
  }

  for (const name of Object.keys(devDeps)) {
    if (!depsDocMarkdown.includes(`\`${name}\``)) {
      errors.push(`Dev dependency "${name}" is not documented in docs/dependencies.md.`);
    }
  }

  if ("postinstall" in scripts || "preinstall" in scripts || "install" in scripts) {
    errors.push("Lifecycle install scripts (preinstall/install/postinstall) are forbidden by 4.5.");
  }

  return { ok: errors.length === 0, errors, runtimeCount: runtimeNames.length };
}

export function runDependenciesCheck(repoRoot: string = ROOT): DepPolicyResult {
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
  };
  const doc = readFileSync(join(repoRoot, "docs", "dependencies.md"), "utf8");
  return checkDependenciesPolicy(pkg, doc);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const res = runDependenciesCheck(ROOT);
  if (!res.ok) {
    console.error("ERROR: Dependency policy check failed:");
    for (const err of res.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `OK: Dependency policy passed (${res.runtimeCount}/${MAX_RUNTIME_DEPENDENCIES} runtime deps, 0 install scripts).`,
  );
}
