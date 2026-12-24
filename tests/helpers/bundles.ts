import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "../..");
/** Arguments for Node that run the CLI from src/, without a build step. */
export const CLI_ARGS: readonly string[] = ["--import", pathToFileURL(join(ROOT, "node_modules/tsx/dist/loader.mjs")).href, join(ROOT, "src/apps/cli/index.ts")];

/** The last build, or else the shipped one. */
export function latestBundle(name: "owlgate" | "owlgate-worker"): string {
  const built = join(ROOT, "dist", `${name}.mjs`);
  return existsSync(built) ? built : join(ROOT, "bin", `${name}.bundle.mjs`);
}
