import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

export const MAX_BRANCHES = 25;
export const MAX_LINES = 400;
const LINE_WIDTH = 100;

export interface ComplexityViolation { readonly rule: "branches" | "file-size" | "import-cycle"; readonly file: string; readonly message: string }

const BRANCHES = new Set([
  ts.SyntaxKind.IfStatement, ts.SyntaxKind.ConditionalExpression, ts.SyntaxKind.CaseClause, ts.SyntaxKind.CatchClause, ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForOfStatement, ts.SyntaxKind.ForInStatement, ts.SyntaxKind.WhileStatement, ts.SyntaxKind.DoStatement,
]);
const LOGICAL = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

function countBranches(node: ts.Node): number {
  const own = BRANCHES.has(node.kind) || (ts.isBinaryExpression(node) && LOGICAL.has(node.operatorToken.kind)) || (ts.isOptionalChain(node) && !ts.isNonNullChain(node) && node.questionDotToken !== undefined);
  let count = own ? 1 : 0;
  ts.forEachChild(node, (child) => { count += countBranches(child); });
  return count;
}

interface Part { readonly name: string; readonly node: ts.Node }

/** The functions, methods and constants of a file. A nested function counts for the one around it. */
function namedParts(file: ts.SourceFile): readonly Part[] {
  return file.statements.flatMap((s): readonly Part[] => {
    if (ts.isVariableStatement(s)) return s.declarationList.declarations.map((d) => ({ name: d.name.getText(file), node: d }));
    if (ts.isClassDeclaration(s)) return s.members.map((m) => ({ name: `${s.name?.text ?? "class"}.${m.name?.getText(file) ?? "constructor"}`, node: m }));
    return ts.isFunctionDeclaration(s) ? [{ name: s.name?.text ?? "default", node: s }] : [];
  });
}

/** Sample data of the panel. Orca wants all of it in one file. */
const DATA_FILES = new Set(["apps/plugin/panel.check.ts"]);
const sourceFiles = (dir: string): string[] => existsSync(dir)
  ? readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.d\.ts$|\.generated\.|(?:^|[\\/])generated[\\/]/.test(f)).map((f) => join(dir, f)).sort() : [];

/** Limits that keep a file readable. Long lines count for the lines they would take at a width of 100. */
export function analyzeComplexity(root: string): readonly ComplexityViolation[] {
  const violations: ComplexityViolation[] = [], imports = new Map<string, readonly string[]>();
  for (const path of sourceFiles(root)) {
    const file = relative(root, path).replaceAll("\\", "/");
    if (DATA_FILES.has(file)) continue;
    const text = readFileSync(path, "utf8"), source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
    const lines = text.trimEnd().split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / LINE_WIDTH)), 0);
    if (lines > MAX_LINES) violations.push({ rule: "file-size", file, message: `${lines} lines at a width of ${LINE_WIDTH}. The limit is ${MAX_LINES}.` });
    for (const { name, node } of namedParts(source)) {
      const count = countBranches(node);
      if (count > MAX_BRANCHES) violations.push({ rule: "branches", file, message: `${name} has ${count} branches. The limit is ${MAX_BRANCHES}.` });
    }
    imports.set(path, source.statements.flatMap((s) => {
      const from = (ts.isImportDeclaration(s) && !s.importClause?.isTypeOnly) || (ts.isExportDeclaration(s) && !s.isTypeOnly) ? s.moduleSpecifier : undefined;
      return from && ts.isStringLiteral(from) && from.text.startsWith(".") ? [resolve(dirname(path), from.text.replace(/\.js$/, ".ts")), resolve(dirname(path), from.text.replace(/\.js$/, ".tsx"))] : [];
    }));
  }
  return [...violations, ...findCycles(root, imports)];
}

function findCycles(root: string, imports: ReadonlyMap<string, readonly string[]>): readonly ComplexityViolation[] {
  const found: ComplexityViolation[] = [], done = new Set<string>(), open: string[] = [];
  const visit = (path: string): void => {
    if (done.has(path) || !imports.has(path)) return;
    const at = open.indexOf(path);
    if (at >= 0) {
      const names = [...open.slice(at), path].map((p) => relative(root, p).replaceAll("\\", "/"));
      found.push({ rule: "import-cycle", file: names[0]!, message: names.join(" -> ") });
      return;
    }
    open.push(path);
    imports.get(path)!.forEach(visit);
    open.pop();
    done.add(path);
  };
  [...imports.keys()].forEach(visit);
  return found;
}
