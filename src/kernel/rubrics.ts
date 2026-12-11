import type { OracleConclusion, OraclePlanFinding, OwlGatePolicy, ReviewerConclusion, ReviewerFinding } from "../contracts/index.js";
import type { GlobMatcher } from "./risk.js";
import { parseRubricPrecheck } from "./rubric-precheck.js";

export type RubricNamespace = "owlgate" | "user" | "repo";
export type RubricRole = "reviewer" | "oracle";
export type RubricStage = "review" | "plan" | "decide" | "arbitrate";
export type RubricEnforcement = "off" | "advisory" | "blocking";
export type RubricPrecheck =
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

export interface ResolvedRubricPolicyEntry {
  readonly enforcement?: RubricEnforcement;
  readonly paths?: readonly string[];
}

export interface ResolvedRubricsConfig {
  readonly maxTokensPerStage: number;
  readonly items: Readonly<Record<string, ResolvedRubricPolicyEntry>>;
}

export type RubricSkipReason =
  | "disabled"
  | "role_stage_mismatch"
  | "round_2_advisory"
  | "path_mismatch"
  | "precheck_no_hits"
  | "budget_exceeded";

export interface ResolvedRubricItem {
  readonly doc: RubricDocument;
  readonly enforcement: RubricEnforcement;
  readonly paths: readonly string[];
  readonly pathFilterApplied: boolean;
  readonly matchedPaths: readonly string[];
  readonly included: boolean;
  readonly skipReason: RubricSkipReason | null;
}

export interface ResolveRubricsInput {
  readonly policy: Pick<OwlGatePolicy, "rubrics"> | null | undefined;
  readonly catalog: readonly RubricDocument[];
  readonly role: RubricRole;
  readonly stage: RubricStage;
  readonly changedPaths?: readonly string[];
  readonly round?: number;
  readonly precheckSkippedIds?: ReadonlySet<string>;
  readonly precheckSections?: ReadonlyMap<string, string>;
}

export interface ResolveRubricsResult {
  readonly active: readonly ResolvedRubricItem[];
  readonly skipped: readonly ResolvedRubricItem[];
  readonly totalTokens: number;
  readonly requestedTokens: number;
  readonly maxTokensPerStage: number;
  readonly overBudget: boolean;
  readonly renderedSection: string | null;
  readonly fingerprintSource: string;
}

export interface RubricDowngradeNote {
  readonly id: string;
  readonly rubricId: string;
  readonly fromSeverity: "blocker";
}

export const DEFAULT_MAX_TOKENS_PER_STAGE = 800;
const RUBRIC_ID_RE = /^(owlgate|user|repo)\/([a-z0-9][a-z0-9-]*)$/;
const NAMESPACE_ORDER: Readonly<Record<RubricNamespace, number>> = { owlgate: 0, user: 1, repo: 2 };
const ADVISORY_BUDGET_PRIORITY: Readonly<Record<RubricNamespace, number>> = { repo: 0, user: 1, owlgate: 2 };
const VALID_ROLES = new Set<string>(["reviewer", "oracle"]);
const VALID_STAGES = new Set<string>(["review", "plan", "decide", "arbitrate"]);
const VALID_ENFORCEMENTS = new Set<string>(["off", "advisory", "blocking"]);

const isPlainObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const normPath = (p: string): string => p.replace(/^\/+/, "").replace(/\\/g, "/").trim();

export function estimateRubricTokens(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : Math.ceil(trimmed.length / 4);
}

export function isStageCompatibleWithRole(role: RubricRole, stage: RubricStage): boolean {
  return role === "reviewer" ? stage === "review" : stage === "plan" || stage === "decide" || stage === "arbitrate";
}

export function validateRubricDocument(
  frontmatter: unknown,
  body: string,
  expectedNamespace: RubricNamespace,
  sourcePath: string,
): { readonly ok: true; readonly doc: RubricDocument } | { readonly ok: false; readonly error: string } {
  if (!isPlainObj(frontmatter)) return { ok: false, error: `${sourcePath}: rubric frontmatter must be a YAML mapping.` };
  const rawId = typeof frontmatter["id"] === "string" ? frontmatter["id"].trim() : "";
  const idMatch = RUBRIC_ID_RE.exec(rawId);
  if (!idMatch) return { ok: false, error: `${sourcePath}: invalid rubric id "${rawId}" (expected "<namespace>/<slug>").` };
  if (idMatch[1] !== expectedNamespace) {
    return { ok: false, error: `${sourcePath}: rubric id "${rawId}" must use the "${expectedNamespace}/" namespace.` };
  }
  const version = frontmatter["version"];
  if (version !== 1) return { ok: false, error: `${sourcePath}: rubric "${rawId}" must specify version: 1.` };

  const description = typeof frontmatter["description"] === "string" ? frontmatter["description"].trim() : "";
  if (!description) return { ok: false, error: `${sourcePath}: rubric "${rawId}" must provide a non-empty description.` };

  const rawRoles = frontmatter["roles"];
  if (!Array.isArray(rawRoles) || rawRoles.length === 0 || !rawRoles.every((r) => typeof r === "string" && VALID_ROLES.has(r))) {
    return { ok: false, error: `${sourcePath}: rubric "${rawId}" roles must be a non-empty subset of ["reviewer", "oracle"].` };
  }
  const roles = [...new Set(rawRoles as RubricRole[])];

  const rawStages = frontmatter["stages"];
  if (!Array.isArray(rawStages) || rawStages.length === 0 || !rawStages.every((s) => typeof s === "string" && VALID_STAGES.has(s))) {
    return { ok: false, error: `${sourcePath}: rubric "${rawId}" stages must be a non-empty subset of ["review", "plan", "decide", "arbitrate"].` };
  }
  const stages = [...new Set(rawStages as RubricStage[])];
  for (const s of stages) {
    if (!roles.some((r) => isStageCompatibleWithRole(r, s))) {
      return { ok: false, error: `${sourcePath}: rubric "${rawId}" stage "${s}" is incompatible with roles [${roles.join(", ")}].` };
    }
  }

  let paths: readonly string[] = ["**/*"];
  if (frontmatter["paths"] !== undefined) {
    const rawPaths = frontmatter["paths"];
    if (!Array.isArray(rawPaths) || rawPaths.length === 0 || !rawPaths.every((p) => typeof p === "string" && p.trim().length > 0)) {
      return { ok: false, error: `${sourcePath}: rubric "${rawId}" paths must be a non-empty array of glob strings.` };
    }
    paths = rawPaths.map((p) => (p as string).trim());
  }

  let defaultEnforcement: RubricEnforcement = "advisory";
  if (frontmatter["default_enforcement"] !== undefined) {
    const rawEnf = frontmatter["default_enforcement"];
    if (typeof rawEnf !== "string" || !VALID_ENFORCEMENTS.has(rawEnf)) {
      return { ok: false, error: `${sourcePath}: rubric "${rawId}" default_enforcement must be "off", "advisory", or "blocking".` };
    }
    defaultEnforcement = rawEnf as RubricEnforcement;
  }

  let precheck: RubricPrecheck | null = null;
  if (frontmatter["precheck"] !== undefined && frontmatter["precheck"] !== null) {
    const parsedPre = parseRubricPrecheck(frontmatter["precheck"], expectedNamespace, stages, rawId, sourcePath);
    if (!parsedPre.ok) return parsedPre;
    precheck = parsedPre.precheck;
  }

  const inspiredBy = typeof frontmatter["inspired_by"] === "string" && frontmatter["inspired_by"].trim()
    ? frontmatter["inspired_by"].trim()
    : null;

  const trimmedBody = body.trim();
  if (!trimmedBody) return { ok: false, error: `${sourcePath}: rubric "${rawId}" body must not be empty.` };

  return {
    ok: true,
    doc: {
      id: rawId,
      namespace: expectedNamespace,
      version: 1,
      description,
      roles,
      stages,
      paths,
      defaultEnforcement,
      precheck,
      inspiredBy,
      body: trimmedBody,
      estimatedTokens: estimateRubricTokens(trimmedBody),
      sourcePath,
    },
  };
}

export function resolveRubricsConfig(policy: Pick<OwlGatePolicy, "rubrics"> | null | undefined): ResolvedRubricsConfig {
  const raw = policy?.rubrics;
  const maxTokensPerStage = typeof raw?.max_tokens_per_stage === "number" && Number.isInteger(raw.max_tokens_per_stage) && raw.max_tokens_per_stage >= 100
    ? raw.max_tokens_per_stage
    : DEFAULT_MAX_TOKENS_PER_STAGE;
  const items: Record<string, ResolvedRubricPolicyEntry> = {};
  if (raw?.items) {
    for (const [id, entry] of Object.entries(raw.items)) {
      if (!entry) continue;
      items[id] = {
        ...(entry.enforcement !== undefined ? { enforcement: entry.enforcement } : {}),
        ...(entry.paths !== undefined ? { paths: [...entry.paths] } : {}),
      };
    }
  }
  return { maxTokensPerStage, items };
}

export function resolveEffectiveRubricEnforcement(
  policy: Pick<OwlGatePolicy, "rubrics"> | null | undefined,
  doc: Pick<RubricDocument, "id" | "defaultEnforcement">,
): RubricEnforcement {
  return policy?.rubrics?.items?.[doc.id]?.enforcement ?? doc.defaultEnforcement;
}

export function resolveEffectiveRubricPaths(
  policy: Pick<OwlGatePolicy, "rubrics"> | null | undefined,
  doc: Pick<RubricDocument, "id" | "paths">,
): readonly string[] {
  const override = policy?.rubrics?.items?.[doc.id]?.paths;
  return override && override.length > 0 ? override : doc.paths;
}

export function resolveEffectiveRubrics(input: ResolveRubricsInput, glob: GlobMatcher): ResolveRubricsResult {
  const cfg = resolveRubricsConfig(input.policy);
  const round = input.round ?? 1;
  const sortedCatalog = [...input.catalog].sort((a, b) => {
    const nsDiff = NAMESPACE_ORDER[a.namespace] - NAMESPACE_ORDER[b.namespace];
    return nsDiff !== 0 ? nsDiff : a.id.localeCompare(b.id);
  });
  const eligible: ResolvedRubricItem[] = [];
  const skipped: ResolvedRubricItem[] = [];
  const changedNorm = input.changedPaths?.map(normPath).filter(Boolean);

  for (const doc of sortedCatalog) {
    const enforcement = resolveEffectiveRubricEnforcement(input.policy, doc);
    const paths = resolveEffectiveRubricPaths(input.policy, doc);
    const pathFilterApplied = input.stage === "review";

    if (!doc.roles.includes(input.role) || !doc.stages.includes(input.stage)) {
      skipped.push({ doc, enforcement, paths, pathFilterApplied, matchedPaths: [], included: false, skipReason: "role_stage_mismatch" });
      continue;
    }
    if (enforcement === "off") {
      skipped.push({ doc, enforcement, paths, pathFilterApplied, matchedPaths: [], included: false, skipReason: "disabled" });
      continue;
    }
    if (round >= 2 && enforcement === "advisory") {
      skipped.push({ doc, enforcement, paths, pathFilterApplied, matchedPaths: [], included: false, skipReason: "round_2_advisory" });
      continue;
    }

    let matchedPaths: string[] = [];
    if (pathFilterApplied && changedNorm !== undefined) {
      matchedPaths = changedNorm.filter((p) => paths.some((pat) => glob.match(pat, p)));
      if (matchedPaths.length === 0) {
        skipped.push({ doc, enforcement, paths, pathFilterApplied, matchedPaths: [], included: false, skipReason: "path_mismatch" });
        continue;
      }
    }

    if (input.precheckSkippedIds?.has(doc.id)) {
      skipped.push({ doc, enforcement, paths, pathFilterApplied, matchedPaths, included: false, skipReason: "precheck_no_hits" });
      continue;
    }

    eligible.push({ doc, enforcement, paths, pathFilterApplied, matchedPaths, included: true, skipReason: null });
  }

  const requestedTokens = eligible.reduce((acc, item) => acc + item.doc.estimatedTokens, 0);
  const blockingEligible = eligible.filter((item) => item.enforcement === "blocking");
  const advisoryEligible = eligible
    .filter((item) => item.enforcement === "advisory")
    .sort((a, b) => {
      const priDiff = ADVISORY_BUDGET_PRIORITY[a.doc.namespace] - ADVISORY_BUDGET_PRIORITY[b.doc.namespace];
      return priDiff !== 0 ? priDiff : a.doc.id.localeCompare(b.doc.id);
    });

  const kept: ResolvedRubricItem[] = [...blockingEligible];
  let usedTokens = blockingEligible.reduce((acc, item) => acc + item.doc.estimatedTokens, 0);
  for (const item of advisoryEligible) {
    if (usedTokens + item.doc.estimatedTokens <= cfg.maxTokensPerStage) {
      kept.push(item);
      usedTokens += item.doc.estimatedTokens;
    } else {
      skipped.push({ ...item, included: false, skipReason: "budget_exceeded" });
    }
  }

  const active = kept.sort((a, b) => {
    const nsDiff = NAMESPACE_ORDER[a.doc.namespace] - NAMESPACE_ORDER[b.doc.namespace];
    return nsDiff !== 0 ? nsDiff : a.doc.id.localeCompare(b.doc.id);
  });

  const totalTokens = active.reduce((acc, item) => acc + item.doc.estimatedTokens, 0);
  const overBudget = requestedTokens > cfg.maxTokensPerStage;

  let renderedSection: string | null = null;
  if (active.length > 0) {
    const lines: string[] = [
      "## Active Rubrics (Secondary to Core Rules Above)",
      "Apply the rubrics below ONLY within the core workspace rules, Blocker Admission Gate, and non-blocker blacklist above.",
      "- Set `rubric_id` on a finding ONLY when that finding is raised specifically by one of these rubrics; leave `rubric_id: null` for core correctness, security, data-loss, or spec blockers.",
      "- Findings from `advisory` rubrics MUST use severity `major` or `minor` (never `blocker`); OwlGate deterministically downgrades any `blocker` tagged with an `advisory` rubric to `major`.",
    ];
    for (const item of active) {
      lines.push(
        "",
        `### Rubric \`${item.doc.id}\` (enforcement: \`${item.enforcement}\`)`,
        item.doc.body,
      );
      const precheckText = input.precheckSections?.get(item.doc.id)?.trim();
      if (precheckText) lines.push("", precheckText);
    }
    renderedSection = lines.join("\n");
  }

  const fingerprintSource = active
    .map((item) => `${item.doc.id}@v${item.doc.version}:${item.enforcement}\n${item.doc.body}`)
    .join("\n---\n");

  return {
    active,
    skipped,
    totalTokens,
    requestedTokens,
    maxTokensPerStage: cfg.maxTokensPerStage,
    overBudget,
    renderedSection,
    fingerprintSource,
  };
}

export function enforceReviewerRubricSeverityCap(
  conclusion: ReviewerConclusion,
  activeRubrics: readonly ResolvedRubricItem[],
): { readonly conclusion: ReviewerConclusion; readonly downgraded: readonly RubricDowngradeNote[] } {
  const advisoryIds = new Set(activeRubrics.filter((r) => r.enforcement === "advisory").map((r) => r.doc.id));
  if (advisoryIds.size === 0 || conclusion.findings.length === 0) return { conclusion, downgraded: [] };

  const downgraded: RubricDowngradeNote[] = [];
  const nextFindings: ReviewerFinding[] = conclusion.findings.map((f) => {
    const rid = typeof f.rubric_id === "string" ? f.rubric_id.trim() : "";
    if (f.severity === "blocker" && rid && advisoryIds.has(rid)) {
      downgraded.push({ id: f.id, rubricId: rid, fromSeverity: "blocker" });
      return {
        ...f,
        severity: "major",
        evidence: `${f.evidence} [downgraded from blocker: advisory rubric ${rid}]`,
      };
    }
    return f;
  });

  if (downgraded.length === 0) return { conclusion, downgraded: [] };
  const hasBlocker = nextFindings.some((f) => f.severity === "blocker");
  const note = ` [downgraded ${downgraded.length} advisory rubric finding(s) from blocker to major: ${downgraded.map((d) => `${d.id}(${d.rubricId})`).join(", ")}]`;
  return {
    conclusion: {
      ...conclusion,
      verdict: hasBlocker ? "BLOCK" : "PASS",
      findings: nextFindings,
      summary: `${conclusion.summary}${note}`,
    },
    downgraded,
  };
}

export function enforcePlanRubricSeverityCap(
  conclusion: OracleConclusion,
  activeRubrics: readonly ResolvedRubricItem[],
): { readonly conclusion: OracleConclusion; readonly downgraded: readonly RubricDowngradeNote[] } {
  const advisoryIds = new Set(activeRubrics.filter((r) => r.enforcement === "advisory").map((r) => r.doc.id));
  const rawFindings = conclusion.findings ?? [];
  if (advisoryIds.size === 0 || rawFindings.length === 0) return { conclusion, downgraded: [] };

  const downgraded: RubricDowngradeNote[] = [];
  const nextFindings: OraclePlanFinding[] = rawFindings.map((f) => {
    const rid = typeof f.rubric_id === "string" ? f.rubric_id.trim() : "";
    if (f.severity === "blocker" && rid && advisoryIds.has(rid)) {
      downgraded.push({ id: f.id, rubricId: rid, fromSeverity: "blocker" });
      return {
        ...f,
        severity: "major",
        claim: `${f.claim} [downgraded from blocker: advisory rubric ${rid}]`,
      };
    }
    return f;
  });

  if (downgraded.length === 0) return { conclusion, downgraded: [] };
  const hasBlocker = nextFindings.some((f) => f.severity === "blocker");
  const extraPoint = `Downgraded ${downgraded.length} advisory rubric finding(s) from blocker to major: ${downgraded.map((d) => `${d.id}(${d.rubricId})`).join(", ")}`;
  return {
    conclusion: {
      ...conclusion,
      result: hasBlocker ? "REVISE" : "APPROVE",
      findings: nextFindings,
      points: [...(conclusion.points ?? []), extraPoint],
    },
    downgraded,
  };
}
