import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");

export interface InvariantSyncResult {
  readonly ok: boolean;
  readonly docIds: readonly string[];
  readonly testIds: readonly string[];
  readonly missingTests: readonly string[];
  readonly undocumentedTests: readonly string[];
}

export function extractDocInvariantIds(markdown: string): string[] {
  const ids = new Set<string>();
  const rowRe = /^\|\s*`(INV-\d{2})`\s*\|(.*)$/gm;
  let match: RegExpExecArray | null;
  while ((match = rowRe.exec(markdown)) !== null) {
    const id = match[1];
    const rest = match[2] ?? "";
    if (rest.includes("Retired in v1")) continue;
    if (id) ids.add(id);
  }
  return [...ids].sort();
}

export function checkInvariantSync(
  docPath: string = join(ROOT, "docs", "invariants.md"),
  testsDir: string = join(ROOT, "tests", "invariants"),
): InvariantSyncResult {
  const docIds = extractDocInvariantIds(readFileSync(docPath, "utf8"));
  const testIds = readdirSync(testsDir)
    .map((name) => /^(INV-\d{2})\.test\.ts$/.exec(name)?.[1] ?? null)
    .filter((id): id is string => id !== null)
    .sort();

  const docSet = new Set(docIds);
  const testSet = new Set(testIds);
  const missingTests = docIds.filter((id) => !testSet.has(id));
  const undocumentedTests = testIds.filter((id) => !docSet.has(id));

  return {
    ok: docIds.length > 0 && missingTests.length === 0 && undocumentedTests.length === 0,
    docIds,
    testIds,
    missingTests,
    undocumentedTests,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const res = checkInvariantSync();
  if (!res.ok) {
    console.error("ERROR: docs/invariants.md and tests/invariants/INV-xx.test.ts are out of sync.");
    if (res.missingTests.length > 0) {
      console.error(`  Missing test files: ${res.missingTests.join(", ")}`);
    }
    if (res.undocumentedTests.length > 0) {
      console.error(`  Undocumented test files: ${res.undocumentedTests.join(", ")}`);
    }
    process.exit(1);
  }
  console.log(`OK: ${res.docIds.length} invariants matched 1:1 with tests/invariants/INV-*.test.ts.`);
}
