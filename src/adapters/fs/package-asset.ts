import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CURRENT_FILE = fileURLToPath(import.meta.url);
const CURRENT_DIR = dirname(CURRENT_FILE);
const PACKAGE_ROOT = CURRENT_FILE.endsWith(".ts")
  ? resolve(CURRENT_DIR, "..", "..", "..")
  : resolve(CURRENT_DIR, "..");

export function resolvePackagedAsset(...segments: readonly string[]): string | null {
  const candidate = join(PACKAGE_ROOT, ...segments);
  return existsSync(candidate) ? candidate : null;
}
