import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";

const REFUSAL = "preview build: the CLI on other hosts stays";
const ROOT = join(import.meta.dirname, "../..");
async function bundle(isPreview: boolean): Promise<string> {
  const { outputFiles } = await build({
    entryPoints: [join(ROOT, "src/apps/plugin/hosts/install.ts")], bundle: true, write: false, format: "esm", platform: "node", minifySyntax: true,
    define: { __OWLGATE_PREVIEW__: String(isPreview) }, banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  });
  return outputFiles[0]!.text;
}

it("does not change the CLI on another host from a preview build", async () => {
  const dir = mkdtempSync(join(tmpdir(), "owlgate-preview-")), file = join(dir, "install.mjs");
  try {
    writeFileSync(file, await bundle(true));
    const { installCliOnPairedEnv } = await import(pathToFileURL(file).href) as typeof import("../../src/apps/plugin/hosts/install.js");
    // Any call would fail on this path with another message.
    expect(await installCliOnPairedEnv("box", { orcaBin: join(ROOT, "no-such-orca"), pluginRoot: ROOT })).toEqual({ ok: false, message: expect.stringContaining(REFUSAL) });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("ships no preview build", async () => {
  expect(await bundle(false)).not.toContain(REFUSAL);
  expect(readFileSync(join(ROOT, "bin/owlgate-worker.bundle.mjs"), "utf8")).not.toContain(REFUSAL);
});
