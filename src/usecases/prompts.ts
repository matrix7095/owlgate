import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { PicomatchGlobMatcher } from "../adapters/fs/l2-rules.js";
import { resolvePackagedAsset } from "../adapters/fs/package-asset.js";
import { loadRubricCatalog } from "../adapters/fs/rubrics.js";
import type { OwlGatePolicy } from "../contracts/index.js";
import { resolveEffectiveRubrics } from "../kernel/rubrics.js";
import { withProjectScope, type ProjectScope } from "./evidence/project-scope.js";

/** The instructions that ship with OwlGate for each kind of worker. A project scope is added where the worker has to weigh it. */
const WITH_SCOPE = new Set(["oracle-plan.md", "oracle-decide.md", "reviewer.md"]);
const ENGLISH_OUTPUT = "Write all original explanations, questions, findings, and next steps in English. Preserve verbatim evidence, identifiers, paths, commands, and owner quotes exactly.";

export function loadPromptTemplate(repoRoot: string, fileName: string, fallback: string, scope?: ProjectScope): string {
  const path = resolvePackagedAsset("prompts", fileName), template = path && existsSync(path) ? readFileSync(path, "utf8") : fallback;
  const scoped = WITH_SCOPE.has(fileName);
  if (!scoped && fileName !== "oracle-arbitrate.md") return template;
  const instructions = `${template}\n\n${ENGLISH_OUTPUT}`;
  return scoped ? withProjectScope(repoRoot, instructions, scope) : instructions;
}
export const loadReviewerPromptTemplate = (repoRoot: string, scope?: ProjectScope): string =>
  loadPromptTemplate(repoRoot, "reviewer.md", "# OwlGate Reviewer\nInspect base..head without modifying repository files, write JSON conclusion, then send worker_done without stating a verdict.", scope);

export const loadOracleTemplate = (repoRoot: string, stage: "plan" | "decide" | "arbitrate", scope?: ProjectScope): string =>
  loadPromptTemplate(repoRoot, `oracle-${stage}.md`, `# OwlGate Oracle (oracle-${stage}.md)\nStay read-only, write valid JSON to conclusion_path, and run worker_done without stating a verdict.`, scope);

export const hashPromptTemplate = (template: string): string => createHash("sha256").update(template).digest("hex").slice(0, 12);
/** One hash for the instructions and the rubrics that a worker was given. */
export const hashPrompt = (template: string, rubrics: { readonly fingerprintSource: string }): string =>
  hashPromptTemplate(rubrics.fingerprintSource ? `${template}\n<!--rubrics-->\n${rubrics.fingerprintSource}` : template);

/** The rubrics for one Oracle stage. Those of the repository come from the commit `ref`, never from the working copy. */
export function loadOracleRubrics(
  repoRoot: string, stage: "plan" | "decide", { policy, ref, round, env }: { readonly policy: OwlGatePolicy; readonly ref: string | null; readonly round: number; readonly env?: NodeJS.ProcessEnv },
) {
  const { docs: catalog } = loadRubricCatalog({ repoRoot, repoMode: ref ? "git_ref" : "none", gitRef: ref, ...(env ? { env } : {}) });
  return resolveEffectiveRubrics({ policy, catalog, role: "oracle", stage, round }, new PicomatchGlobMatcher());
}
