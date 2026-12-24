import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import * as esbuild from "esbuild";
import { resolveOverlay } from "./overlay.ts";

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
  const buildShipped = process.argv.includes("--shipped");
  const next = process.argv.includes("--next");
  if (next && buildShipped) throw new Error("The rewrite in next/ cannot be shipped before the switch.");
  const outDir = join(ROOT, "dist", next ? "next" : "");
  const plugins: esbuild.Plugin[] = next ? [{ name: "owlgate-next", setup: (build) => build.onResolve({ filter: /^\.|[\\/](src|next)[\\/]/ }, ({ path, importer }) => {
    const found = resolveOverlay(path, importer);
    return found ? { path: found } : undefined;
  }) }] : [];
  mkdirSync(outDir, { recursive: true });
  const embeddedDefaultPolicy = readFileSync(join(ROOT, "policy", "default.yaml"), "utf8");
  const embeddedAssets: Record<string, string> = {
    "policy/default.yaml": embeddedDefaultPolicy,
    "policy/l2-rules.yaml": readFileSync(join(ROOT, "policy", "l2-rules.yaml"), "utf8"),
    "prompts/reviewer.md": readFileSync(join(ROOT, "prompts", "reviewer.md"), "utf8"),
    "prompts/oracle-plan.md": readFileSync(join(ROOT, "prompts", "oracle-plan.md"), "utf8"),
    "prompts/oracle-decide.md": readFileSync(join(ROOT, "prompts", "oracle-decide.md"), "utf8"),
    "prompts/oracle-arbitrate.md": readFileSync(join(ROOT, "prompts", "oracle-arbitrate.md"), "utf8"),
    "policy/rubrics/reviewer-behavior.md": readFileSync(join(ROOT, "policy", "rubrics", "reviewer-behavior.md"), "utf8"),
    "policy/rubrics/reviewer-lean-diff.md": readFileSync(join(ROOT, "policy", "rubrics", "reviewer-lean-diff.md"), "utf8"),
    "policy/rubrics/reviewer-new-comments.md": readFileSync(join(ROOT, "policy", "rubrics", "reviewer-new-comments.md"), "utf8"),
    "policy/rubrics/oracle-plan-sharpen.md": readFileSync(join(ROOT, "policy", "rubrics", "oracle-plan-sharpen.md"), "utf8"),
    "policy/rubrics/oracle-decide-premortem.md": readFileSync(join(ROOT, "policy", "rubrics", "oracle-decide-premortem.md"), "utf8"),
    "policy/rubrics/responsibility-ledger.md": readFileSync(join(ROOT, "policy", "rubrics", "responsibility-ledger.md"), "utf8"),
    ...Object.fromEntries(readdirSync(join(ROOT, "skills", "owlgate"), { withFileTypes: true, recursive: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .sort()
      .map((abs) => [relative(ROOT, abs).replaceAll("\\", "/"), readFileSync(abs, "utf8")])),
  };
  const define = {
    __OWLGATE_EMBEDDED_ASSETS__: JSON.stringify(embeddedAssets),
  };

  const common: esbuild.BuildOptions = {
    entryPoints: [join(ROOT, "src", "apps", "cli", "index.ts")],
    bundle: true,
    plugins,
    format: "esm",
    platform: "node",
    target: "node24",
    external: ["node:*"],
    mainFields: ["module", "main"],
    sourcemap: false,
    define,
    banner: { js: BANNER },
  };

  const workerCommon: esbuild.BuildOptions = {
    entryPoints: [join(ROOT, "src", "apps", "plugin", "worker.ts")],
    bundle: true,
    plugins,
    format: "esm",
    platform: "node",
    target: "node24",
    external: ["node:*", "orca", "orca/*"],
    mainFields: ["module", "main"],
    sourcemap: false,
    minifyWhitespace: false,
    minifySyntax: true,
    minifyIdentifiers: false,
    legalComments: "none",
    preserveSymlinks: true, // Keep pnpm store paths out of the checked-in worker.
    define,
    banner: { js: WORKER_BANNER },
  };

  const tasks: Promise<esbuild.BuildResult>[] = [
    esbuild.build({ ...common, outfile: join(outDir, "owlgate.mjs") }),
    esbuild.build({ ...workerCommon, outfile: join(outDir, "owlgate-worker.mjs") }),
  ];

  if (buildShipped) {
    // Ship compact zero-dep bundles inside bin/ for release tags and zero-node_modules Orca plugin installs.
    tasks.push(
      esbuild.build({ ...common, minify: true, outfile: join(ROOT, "bin", "owlgate.bundle.mjs") }),
      esbuild.build({ ...workerCommon, outfile: join(ROOT, "bin", "owlgate-worker.bundle.mjs") }),
    );
  }

  await Promise.all(tasks);

  console.log(
    buildShipped
      ? "Built dist/owlgate.mjs, dist/owlgate-worker.mjs, bin/owlgate.bundle.mjs, and bin/owlgate-worker.bundle.mjs"
      : `Built ${relative(ROOT, outDir).replaceAll("\\", "/")}/owlgate.mjs and owlgate-worker.mjs`,
  );
}

await main();
