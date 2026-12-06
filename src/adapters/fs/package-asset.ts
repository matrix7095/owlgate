import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_ROOT = fileURLToPath(import.meta.url).endsWith(".ts")
  ? resolve(import.meta.dirname, "..", "..", "..")
  : resolve(import.meta.dirname, "..");

export function resolvePackagedAsset(...segments: readonly string[]): string | null {
  const candidate = join(PACKAGE_ROOT, ...segments);
  return existsSync(candidate) ? candidate : null;
}
