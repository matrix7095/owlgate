import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import YAML from "yaml";

const ROOT = resolve(import.meta.dirname, "..");
const PINNED_SHA_USES_RE = /^[^@\s]+@[0-9a-f]{40}$/;
const RUN_SEGMENT_RE = /\bp?npm\s+(?:run|run-script)\s+([^\n;&|)`]+)/g;
const RUN_VALUE_FLAGS = new Set(["-w", "--workspace", "--prefix", "-C", "--loglevel", "--filter", "-F"]);
const NODE_TOOLS_RE = /\bnode(?:\s+--[A-Za-z0-9-]+(?:\s+[A-Za-z0-9._-]+)?)*\s+(tools\/[A-Za-z0-9._/-]+\.[cm]?[jt]s)\b/g;
const WORKFLOW_TEST_PATH_RE = /\b(tests\/[A-Za-z0-9._/-]+\.test\.[cm]?[jt]sx?)\b/g;

function extractRunScriptName(argSegment: string): string | null {
  const tokens = argSegment.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok === "--") return null;
    if (RUN_VALUE_FLAGS.has(tok)) {
      i += 1;
      continue;
    }
    if (tok.startsWith("-")) continue;
    const cleaned = tok.replace(/^["']|["']$/g, "");
    return /^[A-Za-z0-9:_-]+$/.test(cleaned) ? cleaned : null;
  }
  return null;
}
const UNTRUSTED_RUN_EXPR_RE =
  /\$\{\{\s*github\.(?:head_ref|event\.(?:pull_request\.(?:title|body|head\.ref|head\.label)|issue\.(?:title|body)|comment\.body|review\.body|discussion\.(?:title|body)))\b/;

export interface WorkflowCheckResult {
  readonly ok: boolean;
  readonly checkedFiles: number;
  readonly errors: readonly string[];
}

function checkUsesValue(uses: string, location: string, errors: string[]): void {
  const trimmed = uses.trim();
  if (trimmed.startsWith("./") || trimmed.startsWith("docker://")) return;
  if (!PINNED_SHA_USES_RE.test(trimmed)) {
    errors.push(`${location}: action reference "${trimmed}" must pin a 40-hex commit SHA.`);
  }
}

function checkScriptReferences(
  text: string,
  location: string,
  scripts: ReadonlySet<string>,
  repoRoot: string,
  errors: string[],
  checkRunInjection: boolean,
): void {
  for (const m of text.matchAll(RUN_SEGMENT_RE)) {
    const scriptName = m[1] ? extractRunScriptName(m[1]) : null;
    if (scriptName && !scripts.has(scriptName)) {
      errors.push(`${location}: referenced package script "${scriptName}" does not exist in package.json.`);
    }
  }
  for (const m of text.matchAll(NODE_TOOLS_RE)) {
    const relPath = m[1];
    if (relPath && !existsSync(join(repoRoot, relPath))) {
      errors.push(`${location}: referenced tool script "${relPath}" does not exist.`);
    }
  }
  for (const m of text.matchAll(WORKFLOW_TEST_PATH_RE)) {
    const relPath = m[1];
    if (relPath && !existsSync(join(repoRoot, relPath))) {
      errors.push(`${location}: referenced test file "${relPath}" does not exist.`);
    }
  }
  if (checkRunInjection && UNTRUSTED_RUN_EXPR_RE.test(text)) {
    errors.push(
      `${location}: untrusted GitHub event expression interpolated directly in \`run:\`; pass it through \`env:\` instead.`,
    );
  }
}

export function checkWorkflows(repoRoot: string = ROOT): WorkflowCheckResult {
  const workflowsDir = join(repoRoot, ".github", "workflows");
  if (!existsSync(workflowsDir)) {
    return { ok: true, checkedFiles: 0, errors: [] };
  }

  const pkgPath = join(repoRoot, "package.json");
  const scripts = new Set<string>();
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { scripts?: Record<string, string> };
    for (const key of Object.keys(pkg.scripts ?? {})) scripts.add(key);
  }

  const files = readdirSync(workflowsDir)
    .filter((f) => /\.ya?ml$/i.test(f))
    .sort();
  const errors: string[] = [];

  for (const file of files) {
    const fullPath = join(workflowsDir, file);
    const relLabel = `.github/workflows/${file}`;
    let doc: unknown;
    try {
      doc = YAML.parse(readFileSync(fullPath, "utf8"));
    } catch (err) {
      errors.push(`${relLabel}: YAML parse failed (${err instanceof Error ? err.message : String(err)}).`);
      continue;
    }
    if (!doc || typeof doc !== "object") continue;
    const jobs = (doc as Record<string, unknown>)["jobs"];
    if (!jobs || typeof jobs !== "object") continue;

    for (const [jobId, jobVal] of Object.entries(jobs as Record<string, unknown>)) {
      if (!jobVal || typeof jobVal !== "object") continue;
      const job = jobVal as Record<string, unknown>;
      if (typeof job["uses"] === "string") {
        checkUsesValue(job["uses"], `${relLabel} job "${jobId}"`, errors);
      }
      const steps = job["steps"];
      if (!Array.isArray(steps)) continue;
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        if (!step || typeof step !== "object") continue;
        const s = step as Record<string, unknown>;
        const stepLoc = `${relLabel} job "${jobId}" step #${i + 1}`;
        if (typeof s["uses"] === "string") {
          checkUsesValue(s["uses"], stepLoc, errors);
        }
        if (typeof s["run"] === "string") {
          checkScriptReferences(s["run"], stepLoc, scripts, repoRoot, errors, true);
        }
        const withMap = s["with"];
        if (withMap && typeof withMap === "object") {
          for (const [k, v] of Object.entries(withMap as Record<string, unknown>)) {
            if (typeof v === "string") {
              checkScriptReferences(v, `${stepLoc} with.${k}`, scripts, repoRoot, errors, false);
            }
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, checkedFiles: files.length, errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const res = checkWorkflows();
  if (!res.ok) {
    console.error("ERROR: GitHub workflow verification failed:");
    for (const err of res.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(`OK: ${res.checkedFiles} GitHub workflow(s) passed SHA pin, script, and injection checks.`);
}
