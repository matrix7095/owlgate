import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "../..");
/** True under `pnpm run test:next`. */
export const TESTS_NEXT = process.env["OWLGATE_TEST_TREE"] === "next";
const nextBundle = (name: string) => join(ROOT, "dist", "next", `${name}.mjs`);

/** The CLI for tests that start it as a separate process. */
export const CLI_BUNDLE = TESTS_NEXT ? nextBundle("owlgate") : join(ROOT, "bin", "owlgate.bundle.mjs");
/** Arguments for Node that run the CLI of the code under test, without a build step in src/. */
export const CLI_ARGS: readonly string[] = TESTS_NEXT ? [CLI_BUNDLE] : ["--import", pathToFileURL(join(ROOT, "node_modules/tsx/dist/loader.mjs")).href, join(ROOT, "src/apps/cli/index.ts")];

/** The last build of the code under test, or else the shipped one. */
export function latestBundle(name: "owlgate" | "owlgate-worker"): string {
  const built = join(ROOT, "dist", `${name}.mjs`);
  return TESTS_NEXT ? nextBundle(name) : existsSync(built) ? built : join(ROOT, "bin", `${name}.bundle.mjs`);
}
