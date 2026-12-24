import { assertNever } from "./assert-never.js";
import { parseRubricPrecheck } from "./rubric-precheck.js";
import { isPlainObject } from "./utils.js";

export type RubricNamespace = "owlgate" | "user" | "repo";
export type RubricRole = "reviewer" | "oracle";
export type RubricStage = "review" | "plan" | "decide" | "arbitrate";
export type RubricEnforcement = "off" | "advisory" | "blocking";
export type RubricPrecheck =
  | { readonly kind: "review_behavior" }
  | { readonly kind: "diff_new_comments" }
  | { readonly kind: "missing_companion_path"; readonly globs: readonly string[] }
  | { readonly kind: "min_added_lines"; readonly threshold: number };

export interface RubricDocument {
  readonly id: string;
  readonly namespace: RubricNamespace;
  readonly version: number;
  readonly description: string;
  readonly roles: readonly RubricRole[];
  readonly stages: readonly RubricStage[];
  readonly paths: readonly string[];
  readonly defaultEnforcement: RubricEnforcement;
  readonly precheck: RubricPrecheck | null;
  readonly inspiredBy: string | null;
  readonly body: string;
  readonly estimatedTokens: number;
  readonly sourcePath: string;
}

const RUBRIC_ID_RE = /^(owlgate|user|repo)\/([a-z0-9][a-z0-9-]*)$/;
const isRubricRole = (v: unknown): v is RubricRole => v === "reviewer" || v === "oracle";
const isRubricStage = (v: unknown): v is RubricStage => v === "review" || v === "plan" || v === "decide" || v === "arbitrate";
const isRubricEnforcement = (v: unknown): v is RubricEnforcement => v === "off" || v === "advisory" || v === "blocking";
const isNonEmptyString = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export function estimateRubricTokens(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : Math.ceil(trimmed.length / 4);
}

export function isStageCompatibleWithRole(role: RubricRole, stage: RubricStage): boolean {
  switch (role) {
    case "reviewer": return stage === "review";
    case "oracle": return stage === "plan" || stage === "decide" || stage === "arbitrate";
    default: return assertNever(role, "unexpected RubricRole");
  }
}

const trimmed = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const nonEmptyList = <T>(v: unknown, is: (item: unknown) => item is T): readonly T[] | null => (Array.isArray(v) && v.length > 0 && v.every(is) ? v : null);

export function validateRubricDocument(
  frontmatter: unknown, body: string, expectedNamespace: RubricNamespace, sourcePath: string,
): { readonly ok: true; readonly doc: RubricDocument } | { readonly ok: false; readonly error: string } {
  const fail = (problem: string) => ({ ok: false, error: `${sourcePath}: ${problem}` }) as const;
  if (!isPlainObject(frontmatter)) return fail("rubric frontmatter must be a YAML mapping.");
  const id = trimmed(frontmatter["id"]), namespace = RUBRIC_ID_RE.exec(id)?.[1];
  if (!namespace) return fail(`invalid rubric id "${id}" (expected "<namespace>/<slug>").`);
  if (namespace !== expectedNamespace) return fail(`rubric id "${id}" must use the "${expectedNamespace}/" namespace.`);
  if (frontmatter["version"] !== 1) return fail(`rubric "${id}" must specify version: 1.`);
  const description = trimmed(frontmatter["description"]);
  if (!description) return fail(`rubric "${id}" must provide a non-empty description.`);
  const roles = nonEmptyList(frontmatter["roles"], isRubricRole);
  if (!roles) return fail(`rubric "${id}" roles must be a non-empty subset of ["reviewer", "oracle"].`);
  const stages = nonEmptyList(frontmatter["stages"], isRubricStage);
  if (!stages) return fail(`rubric "${id}" stages must be a non-empty subset of ["review", "plan", "decide", "arbitrate"].`);
  const stray = stages.find((s) => !roles.some((r) => isStageCompatibleWithRole(r, s)));
  if (stray) return fail(`rubric "${id}" stage "${stray}" is incompatible with roles [${[...new Set(roles)].join(", ")}].`);
  const { paths: rawPaths = ["**/*"], default_enforcement: defaultEnforcement = "advisory", precheck: rawPrecheck = null } = frontmatter;
  const paths = nonEmptyList(rawPaths, isNonEmptyString);
  if (!paths) return fail(`rubric "${id}" paths must be a non-empty array of glob strings.`);
  if (!isRubricEnforcement(defaultEnforcement)) return fail(`rubric "${id}" default_enforcement must be "off", "advisory", or "blocking".`);
  const uniqueStages = [...new Set(stages)], precheck = rawPrecheck === null ? null : parseRubricPrecheck(rawPrecheck, expectedNamespace, uniqueStages, id, sourcePath);
  if (precheck && !precheck.ok) return precheck;
  const text = body.trim();
  if (!text) return fail(`rubric "${id}" body must not be empty.`);
  return {
    ok: true,
    doc: {
      id, namespace: expectedNamespace, version: 1, description, roles: [...new Set(roles)], stages: uniqueStages, paths: paths.map((p) => p.trim()), defaultEnforcement,
      precheck: precheck && precheck.precheck, inspiredBy: trimmed(frontmatter["inspired_by"]) || null, body: text, estimatedTokens: estimateRubricTokens(text), sourcePath,
    },
  };
}
