import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { collectRangeChangedFiles, collectRangeSurvivingPaths } from "../src/adapters/git/diff.js";
import { isGeneratedArtifactPath } from "../src/kernel/policy.js";
import { normalizeRepoPath } from "../src/kernel/utils.js";

const ROOT = resolve(import.meta.dirname, "..");

const OWLGATE_REPO_GENERATED_PREFIXES = ["src/contracts/", "src/apps/plugin/i18n/generated/"] as const;

export function isPrGovernanceGeneratedFile(rawFile: string): boolean {
  const norm = normalizeRepoPath(rawFile.replace(/\{[^}]* => ([^}]*)\}/g, "$1").split(" => ").pop() ?? rawFile);
  return isGeneratedArtifactPath(norm) || OWLGATE_REPO_GENERATED_PREFIXES.some((p) => norm.startsWith(p)) || norm.includes("__snapshots__");
}

export interface PrGovernanceResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export function readPrDiff(root: string, baseSha: string) {
  const files = collectRangeChangedFiles(root, baseSha, "HEAD");
  let addedAndDeletedLines = 0;
  for (const { path, added, deleted } of files) {
    if (!isPrGovernanceGeneratedFile(path)) addedAndDeletedLines += added + deleted;
  }
  return {
    changedFiles: files.map((file) => file.path),
    survivingFiles: collectRangeSurvivingPaths(root, baseSha, "HEAD"),
    addedAndDeletedLines,
  };
}

export function evaluatePrGovernance(input: {
  readonly prBody: string;
  readonly changedFiles: readonly string[];
  readonly survivingFiles: readonly string[];
  readonly addedAndDeletedLines: number;
}, env: NodeJS.ProcessEnv = {}): PrGovernanceResult {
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
  // The rolling Version Packages PR consumes the entries it releases.
  const rollingRelease = env.GITHUB_REPOSITORY && env.PR_HEAD_REPO === env.GITHUB_REPOSITORY &&
    env.GITHUB_HEAD_REF === "changeset-release/main" && env.GITHUB_BASE_REF === "main";
  const hasChangeset = (rollingRelease ? input.changedFiles : input.survivingFiles).some(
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

  const diff = readPrDiff(ROOT, baseSha);
  const res = evaluatePrGovernance({ prBody, ...diff }, process.env);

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
  console.log(`OK: PR governance passed (${diff.changedFiles.length} files, ${diff.addedAndDeletedLines} non-generated lines).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
