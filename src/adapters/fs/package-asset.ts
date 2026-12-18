import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

declare const __OWLGATE_EMBEDDED_ASSETS__: Readonly<Record<string, string>> | undefined;

const CURRENT_FILE = fileURLToPath(import.meta.url);
const CURRENT_DIR = dirname(CURRENT_FILE);
const PACKAGE_ROOT = CURRENT_FILE.endsWith(".ts")
  ? resolve(CURRENT_DIR, "..", "..", "..")
  : resolve(CURRENT_DIR, "..");

export const BUILTIN_RUBRIC_ASSET_REL_PATHS = [
  "policy/rubrics/reviewer-behavior.md",
  "policy/rubrics/reviewer-lean-diff.md",
  "policy/rubrics/reviewer-new-comments.md",
  "policy/rubrics/oracle-plan-sharpen.md",
  "policy/rubrics/oracle-decide-premortem.md",
  "policy/rubrics/responsibility-ledger.md",
] as const;

export const SKILL_ASSET_PREFIX = "skills/owlgate/";

export const PACKAGED_ASSET_REL_PATHS = [
  "policy/default.yaml",
  "policy/l2-rules.yaml",
  "prompts/reviewer.md",
  "prompts/oracle-plan.md",
  "prompts/oracle-decide.md",
  "prompts/oracle-arbitrate.md",
  ...BUILTIN_RUBRIC_ASSET_REL_PATHS,
] as const;

export function resolvePackagedAsset(...segments: readonly string[]): string | null {
  const candidate = join(PACKAGE_ROOT, ...segments);
  return existsSync(candidate) ? candidate : null;
}

let cachedDiskAssets: Readonly<Record<string, string>> | null = null;

export function getEmbeddedPackagedAssets(): Readonly<Record<string, string>> {
  if (typeof __OWLGATE_EMBEDDED_ASSETS__ !== "undefined" && __OWLGATE_EMBEDDED_ASSETS__) {
    return __OWLGATE_EMBEDDED_ASSETS__;
  }
  if (cachedDiskAssets) return cachedDiskAssets;
  const assets: Record<string, string> = {};
  for (const rel of PACKAGED_ASSET_REL_PATHS) {
    const abs = join(PACKAGE_ROOT, ...rel.split("/"));
    if (existsSync(abs)) assets[rel] = readFileSync(abs, "utf8");
  }
  const skillRoot = join(PACKAGE_ROOT, SKILL_ASSET_PREFIX);
  for (const e of existsSync(skillRoot) ? readdirSync(skillRoot, { withFileTypes: true, recursive: true }) : []) {
    const abs = join(e.parentPath, e.name);
    if (e.isFile()) assets[SKILL_ASSET_PREFIX + relative(skillRoot, abs).replaceAll("\\", "/")] = readFileSync(abs, "utf8");
  }
  return (cachedDiskAssets = Object.freeze(assets));
}
