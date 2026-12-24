import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolvePackagedAsset } from "../adapters/fs/package-asset.js";
import { withProjectScope, type ProjectScope } from "./evidence/project-scope.js";

/** The instructions that ship with OwlGate for each kind of worker. A project scope is added where the worker has to weigh it. */
const WITH_SCOPE = new Set(["oracle-plan.md", "oracle-decide.md", "reviewer.md"]);

export function loadPromptTemplate(repoRoot: string, fileName: string, fallback: string, scope?: ProjectScope): string {
  const path = resolvePackagedAsset("prompts", fileName), template = path && existsSync(path) ? readFileSync(path, "utf8") : fallback;
  return WITH_SCOPE.has(fileName) ? withProjectScope(repoRoot, template, scope) : template;
}
export const loadReviewerPromptTemplate = (repoRoot: string, scope?: ProjectScope): string =>
  loadPromptTemplate(repoRoot, "reviewer.md", "# OwlGate Reviewer\nInspect base..head without modifying repository files, write JSON conclusion, then send worker_done without stating a verdict.", scope);

export const hashPromptTemplate = (template: string): string => createHash("sha256").update(template).digest("hex").slice(0, 12);
