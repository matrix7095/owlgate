import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compile } from "@inlang/paraglide-js";
import { findExternalImports } from "./generate-contracts.js";

const ROOT = resolve(import.meta.dirname, "..");

export const I18N_PROJECT_REL = "project.inlang";
export const I18N_MESSAGES_DIR_REL = "messages";
export const I18N_GENERATED_REL = join("src", "apps", "plugin", "i18n", "generated");
export const I18N_LOCALES = ["en", "zh-CN"] as const;

export interface I18nCatalogValidationResult {
  readonly ok: boolean;
  readonly keyCount: number;
  readonly errors: readonly string[];
}

export interface I18nCheckResult {
  readonly ok: boolean;
  readonly keyCount: number;
  readonly checkedFiles: number;
  readonly errors: readonly string[];
}

function extractPlaceholders(value: string): string[] {
  const names = new Set<string>();
  const re = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(value)) !== null) {
    if (match[1]) names.add(match[1]);
  }
  return [...names].sort();
}

export function validateMessageCatalogPair(
  baseCatalog: Readonly<Record<string, unknown>>,
  targetCatalog: Readonly<Record<string, unknown>>,
  baseLocale = "en",
  targetLocale = "zh-CN",
): I18nCatalogValidationResult {
  const errors: string[] = [];
  const baseKeys = Object.keys(baseCatalog).filter((k) => k !== "$schema").sort();
  const targetKeys = Object.keys(targetCatalog).filter((k) => k !== "$schema").sort();
  const baseSet = new Set(baseKeys);
  const targetSet = new Set(targetKeys);

  for (const key of baseKeys) {
    if (!targetSet.has(key)) {
      errors.push(`Missing key "${key}" in ${targetLocale}.json.`);
    }
  }
  for (const key of targetKeys) {
    if (!baseSet.has(key)) {
      errors.push(`Extra key "${key}" in ${targetLocale}.json (missing in ${baseLocale}.json).`);
    }
  }

  for (const key of baseKeys) {
    const baseVal = baseCatalog[key];
    const targetVal = targetCatalog[key];
    if (typeof baseVal !== "string" || baseVal.trim().length === 0) {
      errors.push(`Key "${key}" in ${baseLocale}.json must be a non-empty string.`);
      continue;
    }
    if (!targetSet.has(key)) continue;
    if (typeof targetVal !== "string" || targetVal.trim().length === 0) {
      errors.push(`Key "${key}" in ${targetLocale}.json must be a non-empty string.`);
      continue;
    }
    const baseParams = extractPlaceholders(baseVal);
    const targetParams = extractPlaceholders(targetVal);
    if (baseParams.join(",") !== targetParams.join(",")) {
      errors.push(
        `Placeholder mismatch for "${key}": ${baseLocale}=[${baseParams.join(", ")}] vs ${targetLocale}=[${targetParams.join(", ")}].`,
      );
    }
  }

  return { ok: errors.length === 0, keyCount: baseKeys.length, errors };
}

function collectFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (cur: string): void => {
    for (const name of readdirSync(cur).sort()) {
      const full = join(cur, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full).replace(/\\/g, "/"));
    }
  };
  walk(dir);
  return out;
}

export async function compileI18nToDir(repoRoot: string, outdir: string): Promise<void> {
  await compile({
    project: join(repoRoot, I18N_PROJECT_REL),
    outdir,
    strategy: ["globalVariable", "baseLocale"],
    outputStructure: "locale-modules",
    disableAsyncLocalStorage: true,
    emitGitIgnore: false,
    emitPrettierIgnore: false,
    emitReadme: false,
    emitTsDeclarations: true,
    cleanOutdir: true,
  });
}

export async function checkI18nCatalogs(repoRoot: string = ROOT): Promise<I18nCheckResult> {
  const root = resolve(repoRoot);
  const enPath = join(root, I18N_MESSAGES_DIR_REL, "en.json");
  const zhPath = join(root, I18N_MESSAGES_DIR_REL, "zh-CN.json");
  const errors: string[] = [];

  if (!existsSync(enPath)) errors.push(`Missing catalog: ${enPath}`);
  if (!existsSync(zhPath)) errors.push(`Missing catalog: ${zhPath}`);
  if (errors.length > 0) return { ok: false, keyCount: 0, checkedFiles: 0, errors };

  const enCatalog = JSON.parse(readFileSync(enPath, "utf8")) as Record<string, unknown>;
  const zhCatalog = JSON.parse(readFileSync(zhPath, "utf8")) as Record<string, unknown>;
  const pairRes = validateMessageCatalogPair(enCatalog, zhCatalog, "en", "zh-CN");
  errors.push(...pairRes.errors);

  const genDir = join(root, I18N_GENERATED_REL);
  if (!existsSync(genDir)) {
    errors.push(`Missing generated directory: ${I18N_GENERATED_REL}. Run "npm run i18n:compile".`);
    return { ok: false, keyCount: pairRes.keyCount, checkedFiles: 0, errors };
  }

  const tmpOut = mkdtempSync(join(tmpdir(), "owlgate-i18n-check-"));
  let checkedFiles = 0;
  try {
    await compileI18nToDir(root, tmpOut);
    const expectedFiles = collectFilesRecursive(tmpOut);
    const actualFiles = collectFilesRecursive(genDir);
    const expectedSet = new Set(expectedFiles);
    const actualSet = new Set(actualFiles);

    for (const rel of expectedFiles) {
      if (!actualSet.has(rel)) {
        errors.push(`Missing generated i18n file: ${I18N_GENERATED_REL}/${rel}. Run "npm run i18n:compile".`);
        continue;
      }
      checkedFiles += 1;
      const expectedText = readFileSync(join(tmpOut, rel), "utf8").replace(/\r\n/g, "\n");
      const actualText = readFileSync(join(genDir, rel), "utf8").replace(/\r\n/g, "\n");
      if (expectedText !== actualText) {
        errors.push(`Stale generated i18n file: ${I18N_GENERATED_REL}/${rel}. Run "npm run i18n:compile".`);
      }
      if (rel.endsWith(".js") || rel.endsWith(".mjs")) {
        const extImports = findExternalImports(actualText).filter((spec) => !spec.startsWith("."));
        if (extImports.length > 0) {
          errors.push(`Generated i18n file ${rel} contains forbidden external imports: ${extImports.join(", ")}.`);
        }
      }
    }
    for (const rel of actualFiles) {
      if (!expectedSet.has(rel)) {
        errors.push(`Unexpected extra file in generated i18n dir: ${I18N_GENERATED_REL}/${rel}. Run "npm run i18n:compile".`);
      }
    }
  } finally {
    rmSync(tmpOut, { recursive: true, force: true });
  }

  return { ok: errors.length === 0, keyCount: pairRes.keyCount, checkedFiles, errors };
}

async function main(): Promise<void> {
  const checkMode = process.argv.includes("--check");
  if (checkMode) {
    const res = await checkI18nCatalogs(ROOT);
    if (!res.ok) {
      console.error("ERROR: i18n catalog / generated output check failed:");
      for (const err of res.errors) console.error(`  - ${err}`);
      process.exit(1);
    }
    console.log(`OK: i18n catalogs (${res.keyCount} keys) and ${res.checkedFiles} generated file(s) are in sync with zero external imports.`);
    return;
  }

  const enCatalog = JSON.parse(readFileSync(join(ROOT, I18N_MESSAGES_DIR_REL, "en.json"), "utf8")) as Record<string, unknown>;
  const zhCatalog = JSON.parse(readFileSync(join(ROOT, I18N_MESSAGES_DIR_REL, "zh-CN.json"), "utf8")) as Record<string, unknown>;
  const pairRes = validateMessageCatalogPair(enCatalog, zhCatalog, "en", "zh-CN");
  if (!pairRes.ok) {
    console.error("ERROR: i18n catalog validation failed:");
    for (const err of pairRes.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  const outDir = join(ROOT, I18N_GENERATED_REL);
  await compileI18nToDir(ROOT, outDir);
  console.log(`Compiled ${pairRes.keyCount} i18n keys into ${I18N_GENERATED_REL}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
