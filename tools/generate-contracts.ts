import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

interface AjvLike {
  compile(schema: Record<string, unknown>): unknown;
}
type AjvConstructor = new (opts: Record<string, unknown>) => AjvLike;

function resolveAjvConstructor(mod: unknown): AjvConstructor {
  const d1 = isPlainSchemaObj(mod) ? mod["default"] : undefined;
  const d2 = isPlainSchemaObj(d1) ? d1["default"] : undefined;
  for (const cand of [mod, d1, d2]) if (typeof cand === "function") return cand as AjvConstructor;
  throw new Error("Failed to resolve Ajv constructor from ajv module.");
}

const ROOT = resolve(import.meta.dirname, "..");
const SCHEMAS_DIR = join(ROOT, "contracts", "schemas");
const OUT_DIR = join(ROOT, "src", "contracts");

const HEADER = [
  "// AUTO-GENERATED FROM contracts/schemas/*.schema.json",
  "// DO NOT EDIT BY HAND. Run `pnpm run contracts:generate` instead.",
  "",
].join("\n");

const SUPPORTED_SCHEMA_KEYWORDS = new Set([
  "$schema", "$id", "title", "description", "definitions", "$ref",
  "type", "const", "enum", "required", "properties", "additionalProperties",
  "dependencies", "minProperties", "propertyNames", "items", "minItems",
  "minLength", "maxLength", "minimum", "maximum", "pattern", "oneOf", "anyOf",
]);

const VALID_SCHEMA_TYPES = new Set(["null", "boolean", "string", "number", "integer", "array", "object"]);
const SUPPORTED_REF_RE = /^#\/definitions\/[^/~]+$/;
const NUMERIC_KEYWORDS = new Set(["minLength", "maxLength", "minimum", "maximum", "minItems", "minProperties"]);

const isPlainSchemaObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

export function assertSupportedSchemaKeywords(
  node: unknown,
  schemaFile: string,
  path = "#",
  rootDefs?: Readonly<Record<string, unknown>>,
): void {
  if (!isPlainSchemaObj(node)) {
    throw new Error(`Unsupported non-object schema in ${schemaFile} at ${path}. Extend tools/generate-contracts.ts before using it.`);
  }
  const defs = rootDefs ?? (isPlainSchemaObj(node["definitions"]) ? node["definitions"] : undefined);
  for (const [k, v] of Object.entries(node)) {
    if (!SUPPORTED_SCHEMA_KEYWORDS.has(k)) {
      throw new Error(`Unsupported JSON Schema keyword "${k}" in ${schemaFile} at ${path}. Extend tools/generate-contracts.ts before using it.`);
    }
    if (k === "$ref") {
      if (typeof v !== "string" || !SUPPORTED_REF_RE.test(v)) {
        throw new Error(`Unsupported $ref "${String(v)}" in ${schemaFile} at ${path}. Only flat "#/definitions/<name>" refs are supported.`);
      }
      const targetName = v.slice("#/definitions/".length);
      if (!defs || !Object.prototype.hasOwnProperty.call(defs, targetName)) {
        throw new Error(`Unresolved $ref "${v}" in ${schemaFile} at ${path}.`);
      }
    } else if (k === "type") {
      const types = Array.isArray(v) ? v : [v];
      if (types.length === 0 || !types.every((t) => typeof t === "string" && VALID_SCHEMA_TYPES.has(t))) {
        throw new Error(`Unsupported "type" value in ${schemaFile} at ${path}.`);
      }
    } else if (k === "properties" || k === "definitions") {
      if (!isPlainSchemaObj(v)) {
        throw new Error(`Invalid "${k}" value in ${schemaFile} at ${path}: expected object.`);
      }
      for (const [subKey, subSchema] of Object.entries(v)) {
        assertSupportedSchemaKeywords(subSchema, schemaFile, `${path}/${k}/${subKey}`, defs);
      }
    } else if (k === "dependencies") {
      if (!isPlainSchemaObj(v)) {
        throw new Error(`Invalid "dependencies" value in ${schemaFile} at ${path}: expected object.`);
      }
      for (const [subKey, subVal] of Object.entries(v)) {
        if (Array.isArray(subVal)) {
          if (!subVal.every((s) => typeof s === "string")) {
            throw new Error(`Invalid array dependency "${subKey}" in ${schemaFile} at ${path}.`);
          }
        } else {
          assertSupportedSchemaKeywords(subVal, schemaFile, `${path}/dependencies/${subKey}`, defs);
        }
      }
    } else if (k === "oneOf" || k === "anyOf") {
      if (!Array.isArray(v) || v.length === 0) {
        throw new Error(`Invalid "${k}" value in ${schemaFile} at ${path}: expected non-empty array.`);
      }
      v.forEach((branch, idx) => assertSupportedSchemaKeywords(branch, schemaFile, `${path}/${k}/${idx}`, defs));
    } else if (k === "items" || k === "propertyNames") {
      assertSupportedSchemaKeywords(v, schemaFile, `${path}/${k}`, defs);
    } else if (k === "additionalProperties") {
      if (typeof v !== "boolean") {
        assertSupportedSchemaKeywords(v, schemaFile, `${path}/additionalProperties`, defs);
      }
    } else if (k === "required") {
      if (!Array.isArray(v) || !v.every((s) => typeof s === "string")) {
        throw new Error(`Invalid "required" value in ${schemaFile} at ${path}: expected string[].`);
      }
    } else if (k === "enum") {
      if (!Array.isArray(v)) {
        throw new Error(`Invalid "enum" value in ${schemaFile} at ${path}: expected array.`);
      }
    } else if (k === "pattern") {
      if (typeof v !== "string") {
        throw new Error(`Invalid "pattern" value in ${schemaFile} at ${path}: expected string.`);
      }
      try { new RegExp(v, "u"); } catch (err) {
        throw new Error(`Invalid Unicode regex pattern "${v}" in ${schemaFile} at ${path}: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (NUMERIC_KEYWORDS.has(k)) {
      if (typeof v !== "number" || !Number.isFinite(v)) {
        throw new Error(`Invalid "${k}" value in ${schemaFile} at ${path}: expected finite number.`);
      }
    }
  }
}

function stripMetadata(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripMetadata);
  if (!isPlainSchemaObj(node)) return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === "$schema" || k === "$id" || k === "title" || k === "description") continue;
    if (k === "const" || k === "enum") {
      out[k] = v;
    } else if (k === "properties" || k === "definitions") {
      const mapped: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) mapped[pk] = stripMetadata(pv);
      out[k] = mapped;
    } else if (k === "dependencies") {
      const mapped: Record<string, unknown> = {};
      for (const [dk, dv] of Object.entries(v as Record<string, unknown>)) mapped[dk] = Array.isArray(dv) ? dv : stripMetadata(dv);
      out[k] = mapped;
    } else {
      out[k] = stripMetadata(v);
    }
  }
  return out;
}

const VALIDATOR_ENGINE_SOURCE = `const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const esc = (s) => String(s).replace(/~/g, "~0").replace(/\\//g, "~1");
const rxCache = new Map();
const getRx = (pat) => {
  let r = rxCache.get(pat);
  if (!r) { r = new RegExp(pat, "u"); rxCache.set(pat, r); }
  return r;
};
function deepEq(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => deepEq(x, b[i]));
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => hasOwn(b, k) && deepEq(a[k], b[k]));
}
function cpAtLeast(v, target) {
  if (target <= 1) return target <= 0 || v.length > 0;
  if (v.length < target) return false;
  if (v.length >= target * 2) return true;
  let n = 0;
  for (let i = 0; i < v.length; i += 1) {
    const c = v.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < v.length) {
      const d = v.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i += 1;
    }
    if (++n >= target) return true;
  }
  return false;
}
function matchType(v, t) {
  if (t === "null") return v === null;
  if (t === "boolean") return typeof v === "boolean";
  if (t === "string") return typeof v === "string";
  if (t === "number") return typeof v === "number" && Number.isFinite(v);
  if (t === "integer") return typeof v === "number" && Number.isInteger(v);
  if (t === "array") return Array.isArray(v);
  if (t === "object") return isObj(v);
  return false;
}
function resolveRef(root, ref) {
  if (!ref.startsWith("#/definitions/")) throw new Error("Unsupported $ref: " + ref);
  const name = ref.slice("#/definitions/".length);
  const target = root.definitions && hasOwn(root.definitions, name) ? root.definitions[name] : null;
  if (!target) throw new Error("Missing $ref target: " + ref);
  return target;
}
function checkNode(root, s, v, ip, sp, errs) {
  if (s.$ref) { checkNode(root, resolveRef(root, s.$ref), v, ip, s.$ref, errs); return; }
  if (s.type !== undefined) {
    const ok = typeof s.type === "string" ? matchType(v, s.type) : s.type.some((t) => matchType(v, t));
    if (!ok) {
      errs.push({ instancePath: ip, schemaPath: sp + "/type", keyword: "type", params: { type: s.type }, message: "must be " + (typeof s.type === "string" ? s.type : s.type.join(",")) });
      return;
    }
  }
  if (hasOwn(s, "const") && !deepEq(v, s.const)) {
    errs.push({ instancePath: ip, schemaPath: sp + "/const", keyword: "const", params: { allowedValue: s.const }, message: "must be equal to constant" });
  }
  if (s.enum && !s.enum.some((e) => deepEq(v, e))) {
    errs.push({ instancePath: ip, schemaPath: sp + "/enum", keyword: "enum", params: { allowedValues: s.enum }, message: "must be equal to one of the allowed values" });
  }
  if (typeof v === "string") {
    if (s.minLength !== undefined && !cpAtLeast(v, s.minLength)) {
      errs.push({ instancePath: ip, schemaPath: sp + "/minLength", keyword: "minLength", params: { limit: s.minLength }, message: "must NOT have fewer than " + s.minLength + " characters" });
    }
    if (s.maxLength !== undefined && cpAtLeast(v, s.maxLength + 1)) {
      errs.push({ instancePath: ip, schemaPath: sp + "/maxLength", keyword: "maxLength", params: { limit: s.maxLength }, message: "must NOT have more than " + s.maxLength + " characters" });
    }
    if (s.pattern !== undefined && !getRx(s.pattern).test(v)) {
      errs.push({ instancePath: ip, schemaPath: sp + "/pattern", keyword: "pattern", params: { pattern: s.pattern }, message: 'must match pattern "' + s.pattern + '"' });
    }
  } else if (typeof v === "number") {
    if (s.minimum !== undefined && v < s.minimum) {
      errs.push({ instancePath: ip, schemaPath: sp + "/minimum", keyword: "minimum", params: { comparison: ">=", limit: s.minimum }, message: "must be >= " + s.minimum });
    }
    if (s.maximum !== undefined && v > s.maximum) {
      errs.push({ instancePath: ip, schemaPath: sp + "/maximum", keyword: "maximum", params: { comparison: "<=", limit: s.maximum }, message: "must be <= " + s.maximum });
    }
  } else if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) {
      errs.push({ instancePath: ip, schemaPath: sp + "/minItems", keyword: "minItems", params: { limit: s.minItems }, message: "must NOT have fewer than " + s.minItems + " items" });
    }
    if (s.items && isObj(s.items)) {
      for (let i = 0; i < v.length; i += 1) checkNode(root, s.items, v[i], ip + "/" + i, sp + "/items", errs);
    }
  } else if (isObj(v)) {
    const keys = Object.keys(v);
    if (s.minProperties !== undefined && keys.length < s.minProperties) {
      errs.push({ instancePath: ip, schemaPath: sp + "/minProperties", keyword: "minProperties", params: { limit: s.minProperties }, message: "must NOT have fewer than " + s.minProperties + " properties" });
    }
    if (s.required) {
      for (const req of s.required) {
        if (!hasOwn(v, req) || v[req] === undefined) {
          errs.push({ instancePath: ip, schemaPath: sp + "/required", keyword: "required", params: { missingProperty: req }, message: "must have required property '" + req + "'" });
        }
      }
    }
    if (s.dependencies) {
      for (const [prop, dep] of Object.entries(s.dependencies)) {
        if (!hasOwn(v, prop) || v[prop] === undefined) continue;
        if (Array.isArray(dep)) {
          for (const req of dep) {
            if (!hasOwn(v, req) || v[req] === undefined) {
              errs.push({ instancePath: ip, schemaPath: sp + "/dependencies", keyword: "dependencies", params: { property: prop, missingProperty: req, depsCount: dep.length, deps: dep.join(", ") }, message: "must have property " + req + " when property " + prop + " is present" });
            }
          }
        } else if (isObj(dep)) {
          checkNode(root, dep, v, ip, sp + "/dependencies/" + esc(prop), errs);
        }
      }
    }
    if (s.propertyNames) {
      for (const k of keys) {
        const sub = [];
        checkNode(root, s.propertyNames, k, ip, sp + "/propertyNames", sub);
        if (sub.length > 0) {
          errs.push(...sub, { instancePath: ip, schemaPath: sp + "/propertyNames", keyword: "propertyNames", params: { propertyName: k }, message: "property name must be valid" });
        }
      }
    }
    for (const k of keys) {
      if (s.properties && hasOwn(s.properties, k)) {
        if (v[k] !== undefined) {
          checkNode(root, s.properties[k], v[k], ip + "/" + esc(k), sp + "/properties/" + esc(k), errs);
        }
      } else if (s.additionalProperties === false) {
        errs.push({ instancePath: ip, schemaPath: sp + "/additionalProperties", keyword: "additionalProperties", params: { additionalProperty: k }, message: "must NOT have additional properties" });
      } else if (isObj(s.additionalProperties)) {
        checkNode(root, s.additionalProperties, v[k], ip + "/" + esc(k), sp + "/additionalProperties", errs);
      }
    }
  }
  if (s.anyOf) {
    const branchErrs = [];
    let matched = false;
    for (let i = 0; i < s.anyOf.length; i += 1) {
      const sub = [];
      checkNode(root, s.anyOf[i], v, ip, sp + "/anyOf/" + i, sub);
      if (sub.length === 0) { matched = true; break; }
      branchErrs.push(...sub);
    }
    if (!matched) {
      errs.push(...branchErrs, { instancePath: ip, schemaPath: sp + "/anyOf", keyword: "anyOf", params: {}, message: "must match a schema in anyOf" });
    }
  }
  if (s.oneOf) {
    const passing = [];
    const branchErrs = [];
    for (let i = 0; i < s.oneOf.length; i += 1) {
      const sub = [];
      checkNode(root, s.oneOf[i], v, ip, sp + "/oneOf/" + i, sub);
      if (sub.length === 0) passing.push(i);
      else branchErrs.push(...sub);
    }
    if (passing.length !== 1) {
      if (passing.length === 0) errs.push(...branchErrs);
      errs.push({ instancePath: ip, schemaPath: sp + "/oneOf", keyword: "oneOf", params: { passingSchemas: passing.length > 1 ? passing : null }, message: "must match exactly one schema in oneOf" });
    }
  }
}
function createValidator(schema) {
  function validate(data) {
    const errs = [];
    checkNode(schema, schema, data, "", "#", errs);
    validate.errors = errs.length > 0 ? errs : null;
    return errs.length === 0;
  }
  validate.errors = null;
  return validate;
}`;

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
  return { key, typeName, validatorName: `validate${typeName}` };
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

  const [ajvMod, { compile }] = await Promise.all([
    import("ajv"),
    import("json-schema-to-typescript"),
  ]);
  const Ajv = resolveAjvConstructor(ajvMod);
  const ajv = new Ajv({ allErrors: true, strict: true });
  for (const entry of entries) {
    assertSupportedSchemaKeywords(entry.schema, entry.file);
    ajv.compile(entry.schema);
  }

  const typeChunks: string[] = [HEADER];
  for (const entry of entries) {
    const compiled = await compile(entry.schema, entry.typeName, {
      bannerComment: "",
      additionalProperties: false,
      strictIndexSignatures: true,
      enableConstEnums: false,
      style: { singleQuote: false, semi: true },
    });
    typeChunks.push(`// Source: contracts/schemas/${entry.file}\n${compiled.trim()}\n`);
  }
  const typesSource = `${typeChunks.join("\n").trimEnd()}\n`;

  const validatorExports = entries.map(
    (e) => `export const ${e.validatorName} = createValidator(${JSON.stringify(stripMetadata(e.schema))});`,
  );
  const validatorsSource = `${HEADER}${VALIDATOR_ENGINE_SOURCE}\n${validatorExports.join("\n")}\n`;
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
    ...entries.map((e) => `export declare const ${e.validatorName}: RawValidator<${e.typeName}>;`),
  ];
  const dtsSource = `${dtsLines.join("\n")}\n`;

  const indexLines: string[] = [
    HEADER,
    `export type * from "./types.generated.js";`,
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
    "  readonly missingProperty?: string;",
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
    '        ...(typeof err.params["missingProperty"] === "string" ? { missingProperty: err.params["missingProperty"] } : {}),',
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
  indexLines.push(`export const CONTRACTS_SCHEMA_DIGEST = "${schemaDigest}";`);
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
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      violations.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      violations.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const arg = node.arguments[0];
        violations.push(arg && ts.isStringLiteral(arg) ? arg.text : "<dynamic-import>");
      } else if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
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
    console.error("ERROR: Generated standalone validators import runtime packages (forbidden by 4.5):");
    for (const v of runtimeImportViolations) console.error(`  - ${v}`);
    process.exit(1);
  }

  if (checkOnly) {
    const diffs: string[] = [];
    for (const [name, expected] of files) {
      const fullPath = join(OUT_DIR, name);
      let actual: string | null = null;
      try { actual = readFileSync(fullPath, "utf8"); } catch { actual = null; }
      if (actual !== expected) diffs.push(name);
    }
    if (diffs.length > 0) {
      console.error("ERROR: Generated contract files in src/contracts/ are out of date:");
      for (const name of diffs) console.error(`  - src/contracts/${name}`);
      console.error("Run `pnpm run contracts:generate` and commit the result.");
      process.exit(1);
    }
    console.log(`OK: src/contracts/ matches contracts/schemas/ (${files.size} files, 0 runtime imports).`);
    return;
  }

  mkdirSync(OUT_DIR, { recursive: true });
  for (const [name, content] of files) writeFileSync(join(OUT_DIR, name), content, "utf8");
  console.log(`Generated ${files.size} files in src/contracts/ (0 runtime imports).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
