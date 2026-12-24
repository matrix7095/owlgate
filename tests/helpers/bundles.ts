import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "../..");
/** The CLI for tests that start it as a separate process. */
export const CLI_BUNDLE = join(ROOT, "bin", "owlgate.bundle.mjs");
/** Arguments for Node that run the CLI from src/, without a build step. */
export const CLI_ARGS: readonly string[] = ["--import", pathToFileURL(join(ROOT, "node_modules/tsx/dist/loader.mjs")).href, join(ROOT, "src/apps/cli/index.ts")];

/** The last build, or else the shipped one. */
export function latestBundle(name: "owlgate" | "owlgate-worker"): string {
  const built = join(ROOT, "dist", `${name}.mjs`);
  return existsSync(built) ? built : join(ROOT, "bin", `${name}.bundle.mjs`);
}
