import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import AjvModule from "ajv";
import standaloneCodeModule from "ajv/dist/standalone/index.js";
import * as esbuild from "esbuild";
import { compile } from "json-schema-to-typescript";
import ts from "typescript";

interface AjvLike {
  addSchema(schema: Record<string, unknown>, key: string): void;
}
type AjvConstructor = new (opts: Record<string, unknown>) => AjvLike;
type StandaloneCodeFn = (ajv: AjvLike, map: Record<string, string>) => string;

const Ajv =
  ((AjvModule as unknown as { default?: AjvConstructor }).default ??
    (AjvModule as unknown as AjvConstructor));
const standaloneCode =
  ((standaloneCodeModule as unknown as { default?: StandaloneCodeFn }).default ??
    (standaloneCodeModule as unknown as StandaloneCodeFn));

const ROOT = resolve(import.meta.dirname, "..");
const SCHEMAS_DIR = join(ROOT, "contracts", "schemas");
const OUT_DIR = join(ROOT, "src", "contracts");

const HEADER = [
  "// AUTO-GENERATED FROM contracts/schemas/*.schema.json",
  "// DO NOT EDIT BY HAND. Run `npm run contracts:generate` instead.",
  "",
].join("\n");

interface SchemaEntry {
  file: string;
  key: string;
  typeName: string;
  validatorName: string;
  schema: Record<string, unknown>;
}

function toExportNames(file: string, schema: Record<string, unknown>): {
  key: string;
  typeName: string;
  validatorName: string;
} {
  const key = file.replace(/\.schema\.json$/, "");
  const title = typeof schema["title"] === "string" ? schema["title"] : key;
  const typeName = title.replace(/[^A-Za-z0-9]/g, "");
  return {
    key,
    typeName,
    validatorName: `validate${typeName}`,
  };
}

export async function buildContractArtifacts(
  schemasDir: string = SCHEMAS_DIR,
): Promise<{ files: Map<string, string>; runtimeImportViolations: string[] }> {
  const schemaFiles = readdirSync(schemasDir)
    .filter((f) => f.endsWith(".schema.json"))
    .sort();

  if (schemaFiles.length === 0) {
    throw new Error(`No *.schema.json files found in ${schemasDir}`);
  }

  const entries: SchemaEntry[] = schemaFiles.map((file) => {
    const raw = readFileSync(join(schemasDir, file), "utf8");
    const schema = JSON.parse(raw) as Record<string, unknown>;
    const names = toExportNames(file, schema);
    return { file, ...names, schema };
  });

  const typeChunks: string[] = [HEADER];
  for (const entry of entries) {
    const compiled = await compile(entry.schema, entry.typeName, {
      bannerComment: "",
      additionalProperties: false,
      strictIndexSignatures: true,
      enableConstEnums: false,
      style: {
        singleQuote: false,
        semi: true,
      },
    });
    typeChunks.push(`// Source: contracts/schemas/${entry.file}\n${compiled.trim()}\n`);
  }
  const typesSource = `${typeChunks.join("\n").trimEnd()}\n`;

  const ajv = new Ajv({
    allErrors: true,
    strict: true,
    code: {
      source: true,
      esm: true,
    },
  });

  const exportMap: Record<string, string> = {};
  for (const entry of entries) {
    const id = typeof entry.schema["$id"] === "string" ? entry.schema["$id"] : entry.file;
    ajv.addSchema(entry.schema, id);
    exportMap[entry.validatorName] = id;
  }

  const rawValidators = standaloneCode(ajv, exportMap);
  const bundled = await esbuild.build({
    stdin: {
      contents: rawValidators,
      resolveDir: ROOT,
      loader: "js",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    packages: "bundle",
    target: "es2024",
    write: false,
  });
  const bundledCode = bundled.outputFiles[0]?.text;
  if (!bundledCode) {
    throw new Error("esbuild produced no output for standalone validators");
  }
  const validatorsSource = `${HEADER}${bundledCode.trimEnd()}\n`;

  const runtimeImportViolations = findExternalImports(validatorsSource);

  const dtsLines: string[] = [
    HEADER,
    `import type { ${entries.map((e) => e.typeName).join(", ")} } from "./types.generated.js";`,
    "",
    "export interface RawValidationError {",
    "  instancePath: string;",
    "  schemaPath: string;",
    "  keyword: string;",
    "  params: Record<string, unknown>;",
    "  message?: string;",
    "}",
    "",
    "export interface RawValidator<T> {",
    "  (data: unknown): data is T;",
    "  errors?: RawValidationError[] | null;",
    "}",
    "",
  ];
  for (const entry of entries) {
    dtsLines.push(
      `export declare const ${entry.validatorName}: RawValidator<${entry.typeName}>;`,
    );
  }
  const dtsSource = `${dtsLines.join("\n")}\n`;

  const indexLines: string[] = [
    HEADER,
    `export * from "./types.generated.js";`,
    "import {",
    ...entries.map((e) => `  ${e.validatorName} as raw_${e.validatorName},`),
    `  type RawValidationError,`,
    `  type RawValidator,`,
    `} from "./validators.generated.mjs";`,
    `import type { ${entries.map((e) => e.typeName).join(", ")} } from "./types.generated.js";`,
    "",
    "export interface ContractValidationIssue {",
    "  readonly path: string;",
    "  readonly keyword: string;",
    "  readonly message: string;",
    "}",
    "",
    "export type ContractValidationResult<T> =",
    "  | { readonly ok: true; readonly value: T }",
    "  | { readonly ok: false; readonly issues: readonly ContractValidationIssue[] };",
    "",
    "function runValidator<T>(",
    "  validator: RawValidator<T>,",
    "  input: unknown,",
    "): ContractValidationResult<T> {",
    "  if (validator(input)) {",
    "    return { ok: true, value: input };",
    "  }",
    "  const rawErrors: readonly RawValidationError[] = validator.errors ?? [];",
    "  return {",
    "    ok: false,",
    "    issues: rawErrors.map((err) => {",
    '      const extraProp =',
    '        typeof err.params["additionalProperty"] === "string"',
    '          ? ` (additionalProperty: "${err.params["additionalProperty"]}")`',
    '          : typeof err.params["missingProperty"] === "string"',
    '            ? ` (missingProperty: "${err.params["missingProperty"]}")`',
    '            : "";',
    "      return {",
    '        path: err.instancePath || "/",',
    "        keyword: err.keyword,",
    '        message: `${err.message ?? "validation failed"}${extraProp}`,',
    "      };",
    "    }),",
    "  };",
    "}",
    "",
  ];
  for (const entry of entries) {
    indexLines.push(
      `export function ${entry.validatorName}(input: unknown): ContractValidationResult<${entry.typeName}> {`,
      `  return runValidator(raw_${entry.validatorName}, input);`,
      "}",
      "",
    );
  }
  const schemaDigest = createHash("sha256")
    .update(entries.map((e) => `${e.file}:${JSON.stringify(e.schema)}`).join("\n"))
    .digest("hex");
  const verdictEntry = entries.find((e) => e.file === "verdict.schema.json");
  const verdictSchemaJson = verdictEntry ? JSON.stringify(verdictEntry.schema, null, 2) : "{}";
  indexLines.push(`export const CONTRACTS_SCHEMA_DIGEST = "${schemaDigest}";`);
  indexLines.push(`export const VERDICT_SCHEMA_JSON = ${JSON.stringify(verdictSchemaJson)};`);
  const indexSource = `${indexLines.join("\n")}\n`;

  const files = new Map<string, string>([
    ["types.generated.ts", typesSource],
    ["validators.generated.mjs", validatorsSource],
    ["validators.generated.d.mts", dtsSource],
    ["index.ts", indexSource],
  ]);

  return { files, runtimeImportViolations };
}

export function findExternalImports(source: string): string[] {
  const sf = ts.createSourceFile(
    "validators.generated.mjs",
    source,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.JS,
  );
  const violations: string[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      violations.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      violations.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const arg = node.arguments[0];
        violations.push(arg && ts.isStringLiteral(arg) ? arg.text : "<dynamic-import>");
      } else if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "require"
      ) {
        const arg = node.arguments[0];
        violations.push(arg && ts.isStringLiteral(arg) ? arg.text : "<dynamic-require>");
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return violations;
}

async function main(): Promise<void> {
  const checkOnly = process.argv.includes("--check");
  const { files, runtimeImportViolations } = await buildContractArtifacts();

  if (runtimeImportViolations.length > 0) {
    console.error(
      "ERROR: Generated standalone validators import runtime packages (forbidden by 4.5):",
    );
    for (const v of runtimeImportViolations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }

  if (checkOnly) {
    const diffs: string[] = [];
    for (const [name, expected] of files) {
      const fullPath = join(OUT_DIR, name);
      let actual: string | null = null;
      try {
        actual = readFileSync(fullPath, "utf8");
      } catch {
        actual = null;
      }
      if (actual !== expected) {
        diffs.push(name);
      }
    }
    if (diffs.length > 0) {
      console.error("ERROR: Generated contract files in src/contracts/ are out of date:");
      for (const name of diffs) {
        console.error(`  - src/contracts/${name}`);
      }
      console.error("Run `npm run contracts:generate` and commit the result.");
      process.exit(1);
    }
    console.log(
      `OK: src/contracts/ matches contracts/schemas/ (${files.size} files, 0 runtime imports).`,
    );
    return;
  }

  mkdirSync(OUT_DIR, { recursive: true });
  for (const [name, content] of files) {
    writeFileSync(join(OUT_DIR, name), content, "utf8");
  }
  console.log(`Generated ${files.size} files in src/contracts/ (0 runtime imports).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
