import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, "..");

export interface PluginDepViolation {
  readonly entry: string;
  readonly file: string;
  readonly line: number;
  readonly specifier: string;
  readonly reason: string;
}

export interface PluginDepCheckResult {
  readonly ok: boolean;
  readonly scannedEntries: readonly string[];
  readonly scannedFiles: number;
  readonly violations: readonly PluginDepViolation[];
}

export function extractLexicalJsSpecifiers(text: string): readonly { readonly specifier: string; readonly pos: number }[] {
  const sf = ts.createSourceFile("module.mjs", text, ts.ScriptTarget.ESNext, false, ts.ScriptKind.JS);
  const out: { readonly specifier: string; readonly pos: number }[] = [];
  const visit = (n: ts.Node): void => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) out.push({ specifier: n.moduleSpecifier.text, pos: n.moduleSpecifier.getStart(sf) });
    else if (ts.isCallExpression(n) && n.arguments[0] && ts.isStringLiteral(n.arguments[0]) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require"))) out.push({ specifier: n.arguments[0].text, pos: n.arguments[0].getStart(sf) });
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function isAllowedExternalSpecifier(spec: string): boolean {
  return spec.startsWith("node:") || spec === "orca" || spec.startsWith("orca/");
}

function isTypeOnlyImport(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  if (
    !clause.name &&
    clause.namedBindings &&
    ts.isNamedImports(clause.namedBindings) &&
    clause.namedBindings.elements.length > 0 &&
    clause.namedBindings.elements.every((el) => el.isTypeOnly)
  ) {
    return true;
  }
  return false;
}

function resolveRelativeModule(fromFile: string, spec: string): string | null {
  const baseDir = dirname(fromFile);
  const direct = resolve(baseDir, spec);
  if (existsSync(direct) && !direct.endsWith("/") && /\.[cm]?[jt]sx?$/.test(direct)) {
    return direct;
  }
  const stripped = resolve(baseDir, spec.replace(/\.(?:js|mjs|cjs|jsx)$/, ""));
  for (const suffix of [".ts", ".tsx", ".mts", ".mjs", ".js", ".cjs", "/index.ts", "/index.tsx", "/index.mjs", "/index.js"]) {
    const candidate = `${stripped}${suffix}`;
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function collectManifestEntries(manifest: Record<string, unknown>): string[] {
  const entries: string[] = [];
  if (typeof manifest["main"] === "string" && manifest["main"].trim()) {
    entries.push(manifest["main"].trim());
  }
  const contributes = manifest["contributes"];
  if (contributes && typeof contributes === "object") {
    const c = contributes as Record<string, unknown>;
    for (const key of ["panels", "customEditors"]) {
      const items = c[key];
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (item && typeof item === "object" && typeof (item as Record<string, unknown>)["entry"] === "string") {
          const entry = String((item as Record<string, unknown>)["entry"]).trim();
          if (entry) entries.push(entry);
        }
      }
    }
  }
  return [...new Set(entries)];
}

export function checkPluginZeroNodeModulesDeps(repoRoot: string = ROOT): PluginDepCheckResult {
  const root = resolve(repoRoot);
  const manifestPath = join(root, "orca-plugin.json");
  if (!existsSync(manifestPath)) {
    return {
      ok: false,
      scannedEntries: [],
      scannedFiles: 0,
      violations: [
        {
          entry: "orca-plugin.json",
          file: "orca-plugin.json",
          line: 1,
          specifier: "orca-plugin.json",
          reason: "Missing orca-plugin.json manifest.",
        },
      ],
    };
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  const entries = collectManifestEntries(manifest);
  if (existsSync(resolve(root, "dist/owlgate-worker.mjs")) && !entries.includes("dist/owlgate-worker.mjs")) {
    entries.push("dist/owlgate-worker.mjs");
  }
  const violations: PluginDepViolation[] = [];
  const globalVisited = new Set<string>();

  for (const entryRel of entries) {
    const entryAbs = resolve(root, entryRel);
    if (!existsSync(entryAbs)) {
      violations.push({
        entry: entryRel,
        file: "orca-plugin.json",
        line: 1,
        specifier: entryRel,
        reason: `Declared plugin entrypoint "${entryRel}" does not exist.`,
      });
      continue;
    }

    const entryVisited = new Set<string>();
    const walk = (filePath: string): void => {
      if (entryVisited.has(filePath)) return;
      entryVisited.add(filePath);
      globalVisited.add(filePath);

      const relFile = relative(root, filePath).replace(/\\/g, "/");
      const text = readFileSync(filePath, "utf8");
      const kind = filePath.endsWith(".tsx")
        ? ts.ScriptKind.TSX
        : filePath.endsWith(".ts") || filePath.endsWith(".mts")
          ? ts.ScriptKind.TS
          : ts.ScriptKind.JS;
      const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.ESNext, false, kind);

      const lineOf = (node: ts.Node): number =>
        sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

      const checkSpecifier = (spec: string, node: ts.Node): void => {
        if (spec.startsWith(".")) {
          const target = resolveRelativeModule(filePath, spec);
          if (!target) {
            violations.push({
              entry: entryRel,
              file: relFile,
              line: lineOf(node),
              specifier: spec,
              reason: `Unresolved relative import "${spec}" from plugin entrypoint graph.`,
            });
            return;
          }
          walk(target);
          return;
        }
        if (!isAllowedExternalSpecifier(spec)) {
          violations.push({
            entry: entryRel,
            file: relFile,
            line: lineOf(node),
            specifier: spec,
            reason: `External package "${spec}" is forbidden in Orca plugin runtime graph (installed plugins have no node_modules/). Bundle it or use only node:* / orca.`,
          });
        }
      };

      const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          if (!isTypeOnlyImport(node)) {
            checkSpecifier(node.moduleSpecifier.text, node);
          }
        } else if (
          ts.isExportDeclaration(node) &&
          node.moduleSpecifier &&
          ts.isStringLiteral(node.moduleSpecifier) &&
          !node.isTypeOnly
        ) {
          checkSpecifier(node.moduleSpecifier.text, node);
        } else if (ts.isCallExpression(node)) {
          if (
            node.expression.kind === ts.SyntaxKind.ImportKeyword &&
            node.arguments[0] &&
            ts.isStringLiteral(node.arguments[0])
          ) {
            checkSpecifier(node.arguments[0].text, node);
          } else if (
            ts.isIdentifier(node.expression) &&
            node.expression.text === "require" &&
            node.arguments[0] &&
            ts.isStringLiteral(node.arguments[0])
          ) {
            checkSpecifier(node.arguments[0].text, node);
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(sf);
    };

    walk(entryAbs);
  }

  return {
    ok: violations.length === 0,
    scannedEntries: entries,
    scannedFiles: globalVisited.size,
    violations,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const res = checkPluginZeroNodeModulesDeps();
  if (!res.ok) {
    console.error("ERROR: Orca plugin zero-node_modules dependency check failed:");
    for (const v of res.violations) {
      console.error(`  - [${v.entry}] ${v.file}:${v.line} -> "${v.specifier}": ${v.reason}`);
    }
    process.exit(1);
  }
  console.log(
    `OK: Orca plugin entrypoints (${res.scannedEntries.join(", ")}) passed zero-node_modules check (${res.scannedFiles} file(s) scanned).`,
  );
}
