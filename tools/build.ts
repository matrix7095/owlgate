import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import * as esbuild from "esbuild";

const ROOT = resolve(import.meta.dirname, "..");

const BANNER = [
  "// owlgate single-file CLI bundle (Node >= 24)",
  'import { createRequire as __owlgateCreateRequire } from "node:module";',
  "const require = __owlgateCreateRequire(import.meta.url);",
].join("\n");

const WORKER_BANNER = [
  "// owlgate single-file Orca plugin worker bundle (Node >= 24)",
  'import { createRequire as __owlgateCreateRequire } from "node:module";',
  "const require = __owlgateCreateRequire(import.meta.url);",
].join("\n");

async function main(): Promise<void> {
  const outDir = join(ROOT, "dist");
  mkdirSync(outDir, { recursive: true });
  const embeddedDefaultPolicy = readFileSync(join(ROOT, "policy", "default.yaml"), "utf8");
  const define = {
    __OWLGATE_EMBEDDED_DEFAULT_POLICY__: JSON.stringify(embeddedDefaultPolicy),
  };

  const common: esbuild.BuildOptions = {
    entryPoints: [join(ROOT, "src", "apps", "cli", "index.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node24",
    external: ["node:*"],
    mainFields: ["module", "main"],
    sourcemap: false,
    define,
    banner: { js: BANNER },
  };

  await esbuild.build({
    ...common,
    outfile: join(outDir, "owlgate.mjs"),
  });

  // Ship a compact minified zero-dep bundle inside bin/ so Orca plugin Git installs work without npm install.
  await esbuild.build({
    ...common,
    minify: true,
    outfile: join(ROOT, "bin", "owlgate.bundle.mjs"),
  });

  // Ship an unminified zero-dep Orca plugin worker bundle inside bin/
  // so Orca GitHub plugin installs (which do not run npm install) start with zero node_modules
  // while remaining directly auditable for plugin directory review.
  await esbuild.build({
    entryPoints: [join(ROOT, "src", "apps", "plugin", "worker.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node24",
    external: ["node:*", "orca", "orca/*"],
    mainFields: ["module", "main"],
    sourcemap: false,
    minify: false,
    define,
    banner: { js: WORKER_BANNER },
    outfile: join(ROOT, "bin", "owlgate-worker.bundle.mjs"),
  });

  console.log("Built dist/owlgate.mjs, bin/owlgate.bundle.mjs, and bin/owlgate-worker.bundle.mjs");
}

await main();
