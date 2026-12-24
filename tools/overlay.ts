import { existsSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const SRC = resolve(ROOT, "src"), NEXT = resolve(ROOT, "next");

/** While the rewrite is in progress, `next/` holds only the modules that changed. Everything else still comes from `src/`. */
export function resolveOverlay(specifier: string, importer: string | undefined): string | null {
  const wanted = specifier.startsWith(".") && importer ? resolve(dirname(importer), specifier) : specifier;
  const tree = [NEXT, SRC].find((dir) => wanted.startsWith(dir + sep));
  if (!tree) return null;
  const path = relative(tree, wanted), names = [path, path.replace(/\.js$/, ".ts"), path.replace(/\.js$/, ".tsx")];
  for (const dir of [NEXT, SRC]) for (const name of names) if (existsSync(resolve(dir, name))) return resolve(dir, name);
  return null;
}
