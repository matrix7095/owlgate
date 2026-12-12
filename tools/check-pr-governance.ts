import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");

export interface PrGovernanceResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export function evaluatePrGovernance(input: {
  readonly prBody: string;
  readonly changedFiles: readonly string[];
  readonly addedAndDeletedLines: number;
}): PrGovernanceResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const adrTriggerChecked = /-\s*\[[xX]\]\s*ADR-REQUIRED:/i.test(input.prBody);
  const touchesAdr = input.changedFiles.some((f) => f.startsWith("docs/adr/") && f.endsWith(".md"));
  if (adrTriggerChecked && !touchesAdr) {
    errors.push(
      "PR checked an ADR-REQUIRED trigger box, but no docs/adr/*.md file was added or updated.",
    );
  }

  const userFacingChange = input.changedFiles.some(
    (f) =>
      f.startsWith("src/") ||
      f.startsWith("contracts/schemas/") ||
      f.startsWith("policy/") ||
      f.startsWith("templates/") ||
      f === "orca-plugin.json",
  );
  const hasChangeset = input.changedFiles.some(
    (f) => f.startsWith(".changeset/") && f.endsWith(".md") && f !== ".changeset/README.md",
  );
  const explicitlyExempt = /-\s*\[[xX]\]\s*NO-USER-VISIBLE-CHANGE/i.test(input.prBody);
  if (userFacingChange && !hasChangeset && !explicitlyExempt) {
    errors.push(
      "User-visible files changed without a .changeset/*.md file (or explicit NO-USER-VISIBLE-CHANGE checkbox for internal refactor).",
    );
  }

  if (input.addedAndDeletedLines > 600) {
    warnings.push(
      `PR changes ${input.addedAndDeletedLines} non-generated lines (> 600); consider splitting into smaller PRs.`,
    );
  }

  return { ok: errors.length === 0, errors, warnings };
}

function main(): void {
  const baseSha = process.env["PR_BASE_SHA"];
  const prBody = process.env["PR_BODY"] ?? "";
  if (!baseSha) {
    console.log("OK: PR_BASE_SHA not set (local mode); skipping PR diff governance checks.");
    return;
  }

  const changedFiles = execFileSync("git", ["diff", "--name-only", `${baseSha}..HEAD`], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter(Boolean);

  const numstat = execFileSync("git", ["diff", "--numstat", `${baseSha}..HEAD`], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter(Boolean);

  let nonGeneratedLines = 0;
  for (const line of numstat) {
    const [added, deleted, file] = line.split("\t");
    if (!file) continue;
    if (
      file.startsWith("src/contracts/") ||
      file.startsWith("src/apps/plugin/i18n/generated/") ||
      file.includes("__snapshots__") ||
      file === "package-lock.json" ||
      file === "pnpm-lock.yaml" ||
      file === "bin/owlgate.bundle.mjs" ||
      file === "bin/owlgate-worker.bundle.mjs"
    ) {
      continue;
    }
    const a = Number.parseInt(added ?? "0", 10);
    const d = Number.parseInt(deleted ?? "0", 10);
    if (!Number.isNaN(a)) nonGeneratedLines += a;
    if (!Number.isNaN(d)) nonGeneratedLines += d;
  }

  const res = evaluatePrGovernance({
    prBody,
    changedFiles,
    addedAndDeletedLines: nonGeneratedLines,
  });

  for (const w of res.warnings) {
    console.warn(`WARN: ${w}`);
  }
  if (!res.ok) {
    console.error("ERROR: PR governance check failed:");
    for (const e of res.errors) {
      console.error(`  - ${e}`);
    }
    process.exit(1);
  }
  console.log(`OK: PR governance passed (${changedFiles.length} files, ${nonGeneratedLines} non-generated lines).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
