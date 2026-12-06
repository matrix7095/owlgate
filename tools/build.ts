import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import * as esbuild from "esbuild";

const ROOT = resolve(import.meta.dirname, "..");

const BANNER = [
  "// owlgate single-file CLI bundle (Node >= 24)",
  'import { createRequire as __owlgateCreateRequire } from "node:module";',
  "const require = __owlgateCreateRequire(import.meta.url);",
].join("\n");

async function main(): Promise<void> {
  const outDir = join(ROOT, "dist");
  mkdirSync(outDir, { recursive: true });

  const common: esbuild.BuildOptions = {
    entryPoints: [join(ROOT, "src", "apps", "cli", "index.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node24",
    external: ["node:*"],
    mainFields: ["module", "main"],
    sourcemap: false,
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

  console.log("Built dist/owlgate.mjs and bin/owlgate.bundle.mjs");
}

await main();
