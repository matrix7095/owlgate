import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

export type ArchLayer = "contracts" | "ports" | "kernel" | "extensions" | "adapters" | "apps";

export interface ArchViolation {
  readonly rule: "layering" | "kernel-purity";
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

export interface ArchWarning {
  readonly rule: "file-size";
  readonly file: string;
  readonly lines: number;
  readonly message: string;
}

export interface ArchReport {
  readonly violations: readonly ArchViolation[];
  readonly warnings: readonly ArchWarning[];
  readonly scannedFiles: number;
}

const ALLOWED_DOWNWARD_LAYERS: Readonly<Record<ArchLayer, ReadonlySet<ArchLayer>>> = {
  contracts: new Set(["contracts"]),
  ports: new Set(["contracts", "ports"]),
  kernel: new Set(["contracts", "ports", "kernel"]),
  extensions: new Set(["contracts", "ports", "kernel", "extensions"]),
  adapters: new Set(["contracts", "ports", "kernel", "adapters"]),
  apps: new Set(["contracts", "ports", "kernel", "extensions", "adapters", "apps"]),
};

const NODE_BUILTINS = new Set([
  "assert",
  "buffer",
  "child_process",
  "crypto",
  "dns",
  "events",
  "fs",
  "http",
  "https",
  "net",
  "os",
  "path",
  "perf_hooks",
  "process",
  "readline",
  "sqlite",
  "stream",
  "timers",
  "tls",
  "url",
  "util",
  "worker_threads",
]);

const MAX_SOFT_LINES = 400;

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|mts|mjs)$/.test(entry) && !entry.endsWith(".d.ts") && !entry.endsWith(".d.mts")) {
      out.push(full);
    }
  }
  return out.sort();
}

function classifyLayer(relFromSrc: string): ArchLayer | null {
  const normalized = relFromSrc.replace(/\\/g, "/");
  const top = normalized.split("/")[0];
  if (
    top === "contracts" ||
    top === "ports" ||
    top === "kernel" ||
    top === "extensions" ||
    top === "adapters" ||
    top === "apps"
  ) {
    return top;
  }
  return null;
}

function isNodeSpecifier(spec: string): boolean {
  if (spec.startsWith("node:")) return true;
  const root = spec.split("/")[0] ?? "";
  return NODE_BUILTINS.has(root);
}

export function analyzeArchitecture(srcRoot: string): ArchReport {
  const violations: ArchViolation[] = [];
  const warnings: ArchWarning[] = [];
  const files = collectSourceFiles(srcRoot);

  for (const filePath of files) {
    const relFromSrc = relative(srcRoot, filePath).replace(/\\/g, "/");
    const layer = classifyLayer(relFromSrc);
    if (!layer) continue;

    const sourceText = readFileSync(filePath, "utf8");
    const lineCount = sourceText.split("\n").length;
    if (
      lineCount > MAX_SOFT_LINES &&
      !relFromSrc.includes(".generated.")
    ) {
      warnings.push({
        rule: "file-size",
        file: `src/${relFromSrc}`,
        lines: lineCount,
        message: `File exceeds ${MAX_SOFT_LINES} lines (${lineCount} lines); consider splitting to reduce merge conflicts.`,
      });
    }

    const sf = ts.createSourceFile(
      filePath,
      sourceText,
      ts.ScriptTarget.ESNext,
      true,
      filePath.endsWith(".tsx")
        ? ts.ScriptKind.TSX
        : filePath.endsWith(".mjs")
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS,
    );

    const lineOf = (node: ts.Node): number =>
      sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

    const checkImportSpecifier = (spec: string, node: ts.Node): void => {
      const line = lineOf(node);

      if (spec.startsWith(".")) {
        const resolved = resolve(dirname(filePath), spec.replace(/\.(js|mjs|cjs)$/, ""));
        const targetRel = relative(srcRoot, resolved).replace(/\\/g, "/");
        if (targetRel.startsWith("..")) {
          violations.push({
            rule: "layering",
            file: `src/${relFromSrc}`,
            line,
            message: `Import "${spec}" escapes src/ boundary.`,
          });
          return;
        }
        const targetLayer = classifyLayer(targetRel);
        if (targetLayer && !ALLOWED_DOWNWARD_LAYERS[layer].has(targetLayer)) {
          violations.push({
            rule: "layering",
            file: `src/${relFromSrc}`,
            line,
            message: `Layer "${layer}" must not import from "${targetLayer}" ("${spec}").`,
          });
        }
        return;
      }

      if (layer === "kernel") {
        violations.push({
          rule: "kernel-purity",
          file: `src/${relFromSrc}`,
          line,
          message: `Pure kernel must not import external or Node module "${spec}". Inject via src/ports/.`,
        });
      } else if (layer === "ports") {
        violations.push({
          rule: "layering",
          file: `src/${relFromSrc}`,
          line,
          message: `Ports layer must not import external or Node module "${spec}". Keep src/ports/ pure interfaces.`,
        });
      } else if (layer === "contracts") {
        violations.push({
          rule: "layering",
          file: `src/${relFromSrc}`,
          line,
          message: `Contracts layer must not import external package "${spec}".`,
        });
      } else if (layer === "extensions" && isNodeSpecifier(spec)) {
        violations.push({
          rule: "layering",
          file: `src/${relFromSrc}`,
          line,
          message: `Extensions layer must not import Node I/O module "${spec}".`,
        });
      }
    };

    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        checkImportSpecifier(node.moduleSpecifier.text, node);
      } else if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        checkImportSpecifier(node.moduleSpecifier.text, node);
      } else if (ts.isCallExpression(node)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          const arg = node.arguments[0];
          if (arg && ts.isStringLiteral(arg)) {
            checkImportSpecifier(arg.text, node);
          } else if (layer === "kernel" || layer === "ports") {
            violations.push({
              rule: layer === "kernel" ? "kernel-purity" : "layering",
              file: `src/${relFromSrc}`,
              line: lineOf(node),
              message: `Dynamic import() is forbidden in ${layer}/.`,
            });
          }
        } else if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
          const arg = node.arguments[0];
          if (arg && ts.isStringLiteral(arg)) {
            checkImportSpecifier(arg.text, node);
          } else if (layer === "kernel" || layer === "ports") {
            violations.push({
              rule: layer === "kernel" ? "kernel-purity" : "layering",
              file: `src/${relFromSrc}`,
              line: lineOf(node),
              message: `require() is forbidden in ${layer}/.`,
            });
          }
        }
      }

      if (layer === "kernel") {
        if (ts.isPropertyAccessExpression(node)) {
          const left = node.expression.getText(sf);
          const right = node.name.text;
          if (left === "Date" && right === "now") {
            violations.push({
              rule: "kernel-purity",
              file: `src/${relFromSrc}`,
              line: lineOf(node),
              message: "Date.now is forbidden in kernel/; inject Clock via ports.ts.",
            });
          } else if (left === "Math" && right === "random") {
            violations.push({
              rule: "kernel-purity",
              file: `src/${relFromSrc}`,
              line: lineOf(node),
              message: "Math.random is forbidden in kernel/; inject Random via ports.ts.",
            });
          } else if (
            left === "process" &&
            (right === "env" || right === "argv" || right === "cwd" || right === "exit")
          ) {
            violations.push({
              rule: "kernel-purity",
              file: `src/${relFromSrc}`,
              line: lineOf(node),
              message: `process.${right} is forbidden in kernel/; pass inputs explicitly.`,
            });
          }
        } else if (
          ts.isNewExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "Date" &&
          (!node.arguments || node.arguments.length === 0)
        ) {
          violations.push({
            rule: "kernel-purity",
            file: `src/${relFromSrc}`,
            line: lineOf(node),
            message: "new Date() without argument reads wall clock; inject Clock via ports.ts.",
          });
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sf);
  }

  return { violations, warnings, scannedFiles: files.length };
}
