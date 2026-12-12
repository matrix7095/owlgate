import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { findExternalImports } from "./generate-contracts.js";

const ROOT = resolve(import.meta.dirname, "..");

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

const VALID_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf"]);
const PLACEHOLDER_RE = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function extractPlaceholders(value: string): string[] {
  const names = new Set<string>();
  const re = new RegExp(PLACEHOLDER_RE.source, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(value)) !== null) {
    if (match[1]) names.add(match[1]);
  }
  return [...names].sort();
}

function hasUnsupportedBraceSyntax(value: string): boolean {
  const stripped = value.replace(PLACEHOLDER_RE, "");
  return stripped.includes("{") || stripped.includes("}");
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
    if (!VALID_KEY_RE.test(key) || FORBIDDEN_KEYS.has(key)) errors.push(`Invalid message key "${key}" in ${baseLocale}.json.`);
    if (!targetSet.has(key)) errors.push(`Missing key "${key}" in ${targetLocale}.json.`);
  }
  for (const key of targetKeys) {
    if (!VALID_KEY_RE.test(key) || FORBIDDEN_KEYS.has(key)) errors.push(`Invalid message key "${key}" in ${targetLocale}.json.`);
    if (!baseSet.has(key)) errors.push(`Extra key "${key}" in ${targetLocale}.json (missing in ${baseLocale}.json).`);
  }

  for (const key of baseKeys) {
    const baseVal = baseCatalog[key];
    const targetVal = targetCatalog[key];
    if (typeof baseVal !== "string" || baseVal.trim().length === 0) {
      errors.push(`Key "${key}" in ${baseLocale}.json must be a non-empty string.`);
      continue;
    }
    if (hasUnsupportedBraceSyntax(baseVal)) {
      errors.push(`Unsupported brace or ICU syntax in "${key}" (${baseLocale}.json): only flat {param} placeholders are supported.`);
    }
    if (!targetSet.has(key)) continue;
    if (typeof targetVal !== "string" || targetVal.trim().length === 0) {
      errors.push(`Key "${key}" in ${targetLocale}.json must be a non-empty string.`);
      continue;
    }
    if (hasUnsupportedBraceSyntax(targetVal)) {
      errors.push(`Unsupported brace or ICU syntax in "${key}" (${targetLocale}.json): only flat {param} placeholders are supported.`);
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

function loadCatalogPair(repoRoot: string): { en: Record<string, unknown>; zh: Record<string, unknown> } {
  const enPath = join(repoRoot, I18N_MESSAGES_DIR_REL, "en.json");
  const zhPath = join(repoRoot, I18N_MESSAGES_DIR_REL, "zh-CN.json");
  return {
    en: JSON.parse(readFileSync(enPath, "utf8")) as Record<string, unknown>,
    zh: JSON.parse(readFileSync(zhPath, "utf8")) as Record<string, unknown>,
  };
}

export async function compileI18nToDir(repoRoot: string, outdir: string): Promise<void> {
  const { en, zh } = loadCatalogPair(repoRoot);
  const keys = Object.keys(en).filter((k) => k !== "$schema").sort();

  const jsLines: string[] = [
    "// AUTO-GENERATED FROM messages/*.json — DO NOT EDIT BY HAND.",
    "// Run `pnpm run i18n:compile` to regenerate.",
    "const fmt = (tpl, params) =>",
    "  params ? tpl.replace(/\\{([A-Za-z_][A-Za-z0-9_]*)\\}/g, (orig, k) => (Object.prototype.hasOwnProperty.call(params, k) && params[k] !== undefined ? String(params[k]) : orig)) : tpl;",
    "const CATALOG = {",
  ];
  const dtsLines: string[] = [
    "// AUTO-GENERATED FROM messages/*.json — DO NOT EDIT BY HAND.",
    "// Run `pnpm run i18n:compile` to regenerate.",
    'export type I18nLocale = "en" | "zh-CN";',
    "export type I18nOptions = { readonly locale?: I18nLocale };",
    "export declare const m: {",
  ];

  for (const key of keys) {
    const enVal = String(en[key] ?? "");
    const zhVal = String(zh[key] ?? "");
    const params = extractPlaceholders(enVal);
    jsLines.push(`  ${key}: [${JSON.stringify(enVal)}, ${JSON.stringify(zhVal)}],`);
    if (params.length === 0) {
      dtsLines.push(`  readonly ${key}: (params?: Record<string, never>, opts?: I18nOptions) => string;`);
    } else {
      const fields = params.map((p) => `readonly ${p}: string | number`).join("; ");
      dtsLines.push(`  readonly ${key}: (params: { ${fields} }, opts?: I18nOptions) => string;`);
    }
  }

  jsLines.push(
    "};",
    "export const m = Object.fromEntries(",
    '  Object.entries(CATALOG).map(([k, [enStr, zhStr]]) => [k, (params, opts) => fmt(opts?.locale === "zh-CN" ? zhStr : enStr, params)]),',
    ");",
    "",
  );
  dtsLines.push("};", "");

  rmSync(outdir, { recursive: true, force: true });
  mkdirSync(outdir, { recursive: true });
  writeFileSync(join(outdir, "messages.js"), jsLines.join("\n"), "utf8");
  writeFileSync(join(outdir, "messages.d.ts"), dtsLines.join("\n"), "utf8");
}

export async function checkI18nCatalogs(repoRoot: string = ROOT): Promise<I18nCheckResult> {
  const root = resolve(repoRoot);
  const enPath = join(root, I18N_MESSAGES_DIR_REL, "en.json");
  const zhPath = join(root, I18N_MESSAGES_DIR_REL, "zh-CN.json");
  const errors: string[] = [];

  if (!existsSync(enPath)) errors.push(`Missing catalog: ${enPath}`);
  if (!existsSync(zhPath)) errors.push(`Missing catalog: ${zhPath}`);
  if (errors.length > 0) return { ok: false, keyCount: 0, checkedFiles: 0, errors };

  const { en: enCatalog, zh: zhCatalog } = loadCatalogPair(root);
  const pairRes = validateMessageCatalogPair(enCatalog, zhCatalog, "en", "zh-CN");
  errors.push(...pairRes.errors);

  const genDir = join(root, I18N_GENERATED_REL);
  if (!existsSync(genDir)) {
    errors.push(`Missing generated directory: ${I18N_GENERATED_REL}. Run "pnpm run i18n:compile".`);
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
        errors.push(`Missing generated i18n file: ${I18N_GENERATED_REL}/${rel}. Run "pnpm run i18n:compile".`);
        continue;
      }
      checkedFiles += 1;
      const expectedText = readFileSync(join(tmpOut, rel), "utf8").replace(/\r\n/g, "\n");
      const actualText = readFileSync(join(genDir, rel), "utf8").replace(/\r\n/g, "\n");
      if (expectedText !== actualText) {
        errors.push(`Stale generated i18n file: ${I18N_GENERATED_REL}/${rel}. Run "pnpm run i18n:compile".`);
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
        errors.push(`Unexpected extra file in generated i18n dir: ${I18N_GENERATED_REL}/${rel}. Run "pnpm run i18n:compile".`);
      }
    }
  } finally {
    rmSync(tmpOut, { recursive: true, force: true });
  }

  return { ok: errors.length === 0, keyCount: pairRes.keyCount, checkedFiles, errors };
}

async function main(): Promise<void> {
  if (process.argv.includes("--check")) {
    const res = await checkI18nCatalogs(ROOT);
    if (!res.ok) {
      console.error("ERROR: i18n catalog / generated output check failed:");
      for (const err of res.errors) console.error(`  - ${err}`);
      process.exit(1);
    }
    console.log(`OK: i18n catalogs (${res.keyCount} keys) and ${res.checkedFiles} generated file(s) are in sync with zero external imports.`);
    return;
  }

  const { en: enCatalog, zh: zhCatalog } = loadCatalogPair(ROOT);
  const pairRes = validateMessageCatalogPair(enCatalog, zhCatalog, "en", "zh-CN");
  if (!pairRes.ok) {
    console.error("ERROR: i18n catalog validation failed:");
    for (const err of pairRes.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  await compileI18nToDir(ROOT, join(ROOT, I18N_GENERATED_REL));
  console.log(`Compiled ${pairRes.keyCount} i18n keys into ${I18N_GENERATED_REL}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
