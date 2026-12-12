import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");

export interface ExceptionCheckResult {
  readonly ok: boolean;
  readonly countsByRule: Readonly<Record<string, number>>;
  readonly errors: readonly string[];
}

const MARKER_RE = /owlgate-allow\(([^)]*)\):?(.*)/;
const STRICT_RE =
  /owlgate-allow\(([A-Za-z0-9._-]+)\):\s*([^;]+);\s*expires=(\d{4}-\d{2}-\d{2});\s*approved-by=([A-Za-z0-9-]+)\s*$/;

function extractInlineComment(line: string, isYaml: boolean): string | null {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quote !== null) {
      if (ch === "\\" && (!isYaml || quote === '"')) i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || (!isYaml && ch === "`")) { quote = ch; continue; }
    if (!isYaml && ch === "/" && (line[i + 1] === "/" || line[i + 1] === "*")) {
      const raw = line.slice(i).trim();
      return raw.startsWith("/*") && raw.endsWith("*/") ? `//${raw.slice(2, -2)}` : raw;
    }
    if (isYaml && ch === "#" && (i === 0 || /\s/.test(line[i - 1]!))) return line.slice(i).trim();
  }
  return null;
}

function walkFiles(dirs: readonly string[]): string[] {
  const out: string[] = [];
  const visit = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === "dist" || entry === ".git" || entry === "fixtures") {
        continue;
      }
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        visit(full);
      } else if (/\.(ts|tsx|mts|mjs|js|yaml|yml)$/.test(entry)) {
        out.push(full);
      }
    }
  };
  for (const dir of dirs) {
    visit(dir);
  }
  return out.sort();
}

export function checkInlineExceptions(input: {
  readonly roots: readonly string[];
  readonly repoRoot: string;
  readonly baselineCounts: Readonly<Record<string, number>>;
  readonly todayIsoDate: string;
  readonly skipFiles?: ReadonlySet<string>;
}): ExceptionCheckResult {
  const errors: string[] = [];
  const counts: Record<string, number> = {};
  const files = walkFiles(input.roots);

  for (const file of files) {
    const rel = relative(input.repoRoot, file).replace(/\\/g, "/");
    if (input.skipFiles?.has(rel)) continue;

    const isYaml = /\.ya?ml$/i.test(file);
    const lines = readFileSync(file, "utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const comment = extractInlineComment(lines[i]!, isYaml);
      if (!comment || !MARKER_RE.test(comment)) {
        continue;
      }
      const strict = STRICT_RE.exec(comment);
      if (!strict) {
        errors.push(
          `${rel}:${i + 1}: invalid inline exception syntax; expected "// owlgate-allow(<rule-id>): <reason>; expires=YYYY-MM-DD; approved-by=<github-id>"`,
        );
        continue;
      }
      const ruleId = strict[1]!;
      const reason = strict[2]!.trim();
      const expires = strict[3]!;
      if (reason.length === 0) {
        errors.push(`${rel}:${i + 1}: inline exception missing reason.`);
      }
      if (expires < input.todayIsoDate) {
        errors.push(
          `${rel}:${i + 1}: inline exception for "${ruleId}" expired on ${expires} (today: ${input.todayIsoDate}).`,
        );
      }
      counts[ruleId] = (counts[ruleId] ?? 0) + 1;
    }
  }

  for (const [ruleId, count] of Object.entries(counts)) {
    const allowed = input.baselineCounts[ruleId] ?? 0;
    if (count > allowed) {
      errors.push(
        `Exception ratchet exceeded for "${ruleId}": found ${count}, baseline allows ${allowed}. Update .owlgate-exceptions-baseline.json with maintainer approval.`,
      );
    }
  }

  for (const [ruleId, allowed] of Object.entries(input.baselineCounts)) {
    const actual = counts[ruleId] ?? 0;
    if (allowed > actual) {
      errors.push(`Exception baseline not ratcheted down for "${ruleId}": baseline allows ${allowed}, found ${actual}. Lower or remove "${ruleId}" in .owlgate-exceptions-baseline.json.`);
    }
  }

  return { ok: errors.length === 0, countsByRule: counts, errors };
}

export function runExceptionsCheck(repoRoot: string = ROOT): { readonly ok: boolean; readonly summary: string; readonly errors: readonly string[] } {
  const baselinePath = join(repoRoot, ".owlgate-exceptions-baseline.json");
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as {
    counts: Record<string, number>;
  };
  const today = new Date().toISOString().slice(0, 10);
  const res = checkInlineExceptions({
    roots: [join(repoRoot, "src"), join(repoRoot, "tools"), join(repoRoot, "tests"), join(repoRoot, "policy")],
    repoRoot,
    baselineCounts: baseline.counts,
    todayIsoDate: today,
    skipFiles: new Set(["tools/check-exceptions.ts", "tests/meta/guards-must-fail.test.ts"]),
  });
  const total = Object.values(res.countsByRule).reduce((a, b) => a + b, 0);
  return { ok: res.ok, summary: `OK: Inline exception check passed (${total} active exceptions).`, errors: res.errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const res = runExceptionsCheck(ROOT);
  if (!res.ok) {
    console.error("ERROR: Inline exception check failed:");
    for (const err of res.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(res.summary);
}
