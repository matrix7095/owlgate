import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");

export interface RulesCheckResult {
  readonly ok: boolean;
  readonly checkedCount: number;
  readonly errors: readonly string[];
}

function loadTsconfigCompilerOptions(repoRoot: string): Readonly<Record<string, unknown>> {
  const tsconfigPath = join(repoRoot, "tsconfig.json");
  if (!existsSync(tsconfigPath)) return {};
  try {
    const noComments = readFileSync(tsconfigPath, "utf8").replace(
      /"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
      (m) => (m.startsWith('"') ? m : ""),
    );
    const parsed = JSON.parse(noComments.replace(/,(\s*[}\]])/g, "$1")) as { compilerOptions?: Record<string, unknown> };
    return parsed.compilerOptions && typeof parsed.compilerOptions === "object" ? parsed.compilerOptions : {};
  } catch {
    return {};
  }
}

export function checkRulesTable(
  rulesDocPath: string = join(ROOT, "docs", "rules.md"),
  repoRoot: string = ROOT,
): RulesCheckResult {
  const content = readFileSync(rulesDocPath, "utf8");
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
    scripts?: Record<string, string>;
  };
  const scripts = new Set(Object.keys(pkg.scripts ?? {}));
  let compilerOptions: Readonly<Record<string, unknown>> | null = null;
  const errors: string[] = [];
  let checkedCount = 0;

  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line.startsWith("| `R-")) continue;
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length < 4) {
      errors.push(`Line ${i + 1}: malformed rule row.`);
      continue;
    }
    const ruleId = cells[0]!.replace(/`/g, "");
    const layerNum = Number.parseInt(cells[1]!, 10);
    const enforcerRaw = cells[3]!.replace(/`/g, "");
    checkedCount += 1;

    if (Number.isNaN(layerNum) || layerNum < 1 || layerNum > 5) {
      errors.push(`${ruleId}: invalid fix layer "${cells[1]}", expected integer 1..5.`);
      continue;
    }

    if (enforcerRaw === "none") {
      if (layerNum !== 5) {
        errors.push(
          `${ruleId}: enforcer "none" is only permitted for Layer 5 (documentation/judgment), found Layer ${layerNum}.`,
        );
      }
      continue;
    }

    const targets = enforcerRaw.split(",").map((t) => t.trim()).filter(Boolean);
    for (const target of targets) {
      if (target.startsWith("pnpm:")) {
        const scriptName = target.slice("pnpm:".length);
        if (!scripts.has(scriptName)) {
          errors.push(`${ruleId}: pnpm script "${scriptName}" does not exist in package.json.`);
        }
      } else if (target.startsWith("tsconfig:")) {
        const flag = target.slice("tsconfig:".length);
        if (compilerOptions === null) compilerOptions = loadTsconfigCompilerOptions(repoRoot);
        if (compilerOptions[flag] !== true) {
          errors.push(`${ruleId}: tsconfig option "${flag}: true" not found in tsconfig.json.`);
        }
      } else {
        const filePath = join(repoRoot, target);
        if (!existsSync(filePath)) {
          errors.push(`${ruleId}: enforcer file "${target}" does not exist.`);
        }
      }
    }
  }

  if (checkedCount === 0) {
    errors.push("No rules found in docs/rules.md table.");
  }

  return { ok: errors.length === 0, checkedCount, errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const res = checkRulesTable();
  if (!res.ok) {
    console.error("ERROR: docs/rules.md rule-enforcer verification failed:");
    for (const err of res.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(`OK: ${res.checkedCount} rules in docs/rules.md have valid enforcers.`);
}
