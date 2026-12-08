import {
  validateOracleConclusion,
  type OracleConclusion,
  type OraclePlanFinding,
} from "../contracts/index.js";

export type OracleValidationContext =
  | { readonly kind: "plan"; readonly requireStructuredFindings?: boolean }
  | { readonly kind: "decide"; readonly validOptionIds: readonly string[] }
  | { readonly kind: "arbitrate"; readonly openFindingIds: readonly string[] };

export type OracleConclusionCheckResult =
  | { readonly ok: true; readonly conclusion: OracleConclusion }
  | { readonly ok: false; readonly errors: readonly string[] };

export interface PriorPlanFindingContext {
  readonly id: string;
  readonly severity: "blocker" | "major" | "minor";
  readonly section: string | null;
  readonly claim: string;
  readonly acceptanceCriteria?: string | null;
}

export interface PlanSection {
  readonly heading: string;
  readonly normalizedHeading: string;
  readonly pathKey: string;
  readonly body: string;
}

export interface PlanSectionDiff {
  readonly changedHeadingKeys: ReadonlySet<string>;
  readonly unchangedHeadingKeys: ReadonlySet<string>;
  readonly changedSectionNames: readonly string[];
  readonly hasChanges: boolean;
  readonly hasStructuredHeadings: boolean;
  readonly diffMarkdown: string;
}

export type PlanConvergenceDowngradeReason =
  | "promoted_non_blocker"
  | "no_plan_diff"
  | "untouched_section";

export interface PlanDowngradedFindingNote {
  readonly id: string;
  readonly reason: PlanConvergenceDowngradeReason;
}

export interface PlanConvergenceFreezeInput {
  readonly round: number;
  readonly planDiff: PlanSectionDiff | null;
  readonly priorOpenBlockers: readonly PriorPlanFindingContext[];
  readonly priorNonBlockers: readonly PriorPlanFindingContext[];
  readonly reservedFindingIds?: ReadonlySet<string>;
}

export interface PlanConvergenceFreezeResult {
  readonly conclusion: OracleConclusion;
  readonly downgraded: readonly PlanDowngradedFindingNote[];
  readonly rekeyedIds: readonly { readonly from: string; readonly to: string }[];
}

export interface OraclePlanSpecInput {
  readonly template: string;
  readonly caseId: string;
  readonly round?: number;
  readonly planMaxRounds?: number;
  readonly planPath: string;
  readonly planHash: string;
  readonly repo: string;
  readonly branch: string;
  readonly conclusionPath: string;
  readonly priorFindings?: readonly PriorPlanFindingContext[];
  readonly reservedFindingIds?: readonly string[];
  readonly planDiff?: PlanSectionDiff | null;
  readonly authorNote?: string | null;
  readonly retryErrors?: readonly string[];
}

export interface DecisionOptionInput {
  readonly id: string;
  readonly label?: string;
  readonly description?: string;
}

export interface OracleDecideSpecInput {
  readonly template: string;
  readonly caseId: string;
  readonly question: string;
  readonly context?: string;
  readonly options: readonly DecisionOptionInput[];
  readonly conclusionPath: string;
  readonly retryErrors?: readonly string[];
}

export interface ArbitrationFindingContext {
  readonly id: string;
  readonly severity: string;
  readonly file: string | null;
  readonly line: number | null;
  readonly claim: string;
  readonly dispute: string | null;
}

export interface OracleArbitrateSpecInput {
  readonly template: string;
  readonly oracleCaseId: string;
  readonly reviewCaseId: string;
  readonly baseSha: string | null;
  readonly headSha: string | null;
  readonly findings: readonly ArbitrationFindingContext[];
  readonly diffExcerpt: string | null;
  readonly conclusionPath: string;
  readonly retryErrors?: readonly string[];
}

const PLAN_DOWNGRADE_REASON_TEXT: Readonly<Record<PlanConvergenceDowngradeReason, string>> = {
  promoted_non_blocker: "prior non-blocker cannot escalate to blocker on plan re-review",
  no_plan_diff: "no plan edits since prior round",
  untouched_section: "section untouched in plan diff",
};

// Shared pure helpers reused by src/kernel/roles.ts

export function formatFindingLoc(file: string | null, line: number | null): string {
  return file ? (line ? `${file}:${line}` : file) : "general";
}

export function hydrateBlockerAcceptanceCriteria(
  raw: unknown,
  priorOpenBlockers: readonly { readonly id: string; readonly acceptanceCriteria?: string | null }[],
): unknown {
  if (!raw || typeof raw !== "object" || priorOpenBlockers.length === 0) return raw;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj["findings"])) return raw;
  const priorById = new Map(priorOpenBlockers.map((b) => [b.id, b]));
  let changed = false;
  const nextFindings = obj["findings"].map((item: unknown) => {
    if (!item || typeof item !== "object") return item;
    const f = item as Record<string, unknown>;
    const ac = f["acceptance_criteria"];
    if (f["severity"] !== "blocker" || (typeof ac === "string" && ac.trim())) return item;
    const matched =
      (typeof f["prior_id"] === "string" ? priorById.get(f["prior_id"]) : undefined) ??
      (typeof f["id"] === "string" ? priorById.get(f["id"]) : undefined);
    if (!matched?.acceptanceCriteria?.trim()) return item;
    changed = true;
    return { ...f, acceptance_criteria: matched.acceptanceCriteria };
  });
  return changed ? { ...obj, findings: nextFindings } : raw;
}

export function validateBlockerVerdictConsistency(
  errors: string[],
  verdict: string,
  fieldName: "verdict" | "result",
  blockLabel: string,
  passLabel: string,
  findings: readonly {
    readonly id: string;
    readonly severity: string;
    readonly acceptance_criteria?: string | null;
  }[],
  opts: { readonly checkDuplicateIds?: boolean; readonly criteriaSuffix?: string } = {},
): void {
  const hasBlocker = findings.some((f) => f.severity === "blocker");
  if (verdict === blockLabel && !hasBlocker) {
    errors.push(
      `${fieldName} is "${blockLabel}" but no finding has severity "blocker"; ` +
        `findings with only major/minor must return "${passLabel}"`,
    );
  }
  if (verdict === passLabel && hasBlocker) {
    errors.push(
      `${fieldName} is "${passLabel}" but findings contain severity "blocker"; ` +
        `blocker findings must return "${blockLabel}"`,
    );
  }
  const seen = opts.checkDuplicateIds ? new Set<string>() : null;
  for (const f of findings) {
    if (seen) {
      if (seen.has(f.id)) {
        errors.push(`duplicate finding id "${f.id}" in plan conclusion; every finding must have a unique "id"`);
      } else {
        seen.add(f.id);
      }
    }
    if (f.severity === "blocker" && (typeof f.acceptance_criteria !== "string" || !f.acceptance_criteria.trim())) {
      const suf = opts.criteriaSuffix ?? "";
      errors.push(`finding "${f.id}" has severity "blocker" and must include non-empty "acceptance_criteria"${suf}`);
    }
  }
}

export function allocateFreshId(baseId: string, round: number, usedIds: Set<string>): string {
  const first = `${baseId}-r${round}`;
  let next = first;
  for (let seq = 2; usedIds.has(next); seq += 1) next = `${first}-${seq}`;
  usedIds.add(next);
  return next;
}

export function restoreUnresolvedBlockers<
  TFinding extends { readonly id: string; readonly severity: string; readonly prior_id?: string | null },
  TPrior extends { readonly id: string; readonly severity: string },
>(
  findings: readonly TFinding[],
  priorBlockers: readonly TPrior[],
  resolvedIds: ReadonlySet<string>,
  overruledIds: ReadonlySet<string> | null,
  shouldRestore: boolean,
  matchByPriorId: boolean,
  buildFinding: (prior: TPrior) => TFinding,
): TFinding[] {
  const effective = [...findings];
  if (!shouldRestore || effective.some((f) => f.severity === "blocker")) return effective;
  const keptBlockerIds = new Set(effective.filter((f) => f.severity === "blocker").map((f) => f.id));
  const keptPriorIds = matchByPriorId
    ? new Set(effective.filter((f) => f.severity === "blocker" && f.prior_id).map((f) => f.prior_id!))
    : null;
  const missing = priorBlockers.filter(
    (b) =>
      b.severity === "blocker" &&
      !(overruledIds?.has(b.id)) &&
      !resolvedIds.has(b.id) &&
      !keptBlockerIds.has(b.id) &&
      !(keptPriorIds?.has(b.id)),
  );
  if (missing.length === 0) return effective;
  const missingIds = new Set(missing.map((b) => b.id));
  return [...effective.filter((f) => !missingIds.has(f.id)), ...missing.map(buildFinding)];
}

export function runConvergenceFreezeCore<
  TFinding extends {
    readonly id: string;
    readonly severity: string;
    readonly claim: string;
    readonly prior_id?: string | null;
  },
  TPrior extends { readonly id: string; readonly severity: string; readonly claim: string },
  TReason extends string,
>(opts: {
  readonly round: number;
  readonly findings: readonly TFinding[];
  readonly activePriorBlockerIds: ReadonlySet<string>;
  readonly priorNonBlockers: readonly TPrior[];
  readonly reservedIds: ReadonlySet<string>;
  readonly classifyPromoted: (finding: TFinding, prior: TPrior) => TReason | null;
  readonly classifyNew: (finding: TFinding) => TReason | null;
  readonly applyDowngrade: (finding: TFinding, reason: TReason) => TFinding;
  readonly withId: (finding: TFinding, id: string) => TFinding;
}): {
  readonly nextFindings: TFinding[];
  readonly downgraded: readonly { readonly id: string; readonly reason: TReason }[];
  readonly rekeyedIds: readonly { readonly from: string; readonly to: string }[];
} {
  const priorNbById = new Map(opts.priorNonBlockers.map((nb) => [nb.id, nb]));
  const usedIds = new Set<string>(opts.reservedIds);
  for (const f of opts.findings) usedIds.add(f.id);

  const downgraded: { readonly id: string; readonly reason: TReason }[] = [];
  const rekeyedIds: { readonly from: string; readonly to: string }[] = [];
  const nextFindings: TFinding[] = [];

  const rekey = (f: TFinding): TFinding => {
    const freshId = allocateFreshId(f.id, opts.round, usedIds);
    rekeyedIds.push({ from: f.id, to: freshId });
    return opts.withId(f, freshId);
  };

  for (const rawFinding of opts.findings) {
    let f = rawFinding;
    if (
      opts.activePriorBlockerIds.has(f.id) ||
      (Boolean(f.prior_id) && opts.activePriorBlockerIds.has(f.prior_id!))
    ) {
      nextFindings.push(f);
      continue;
    }

    const byPrior = f.prior_id ? priorNbById.get(f.prior_id) : undefined;
    const byId = priorNbById.get(f.id);
    const matchedNb =
      byPrior ?? (byId && f.claim.trim().toLowerCase() === byId.claim.trim().toLowerCase() ? byId : undefined);

    if (f.severity !== "blocker") {
      if (!matchedNb && opts.reservedIds.has(f.id) && f.prior_id !== f.id) f = rekey(f);
      nextFindings.push(f);
      continue;
    }

    let reason: TReason | null;
    if (matchedNb) {
      reason = opts.classifyPromoted(f, matchedNb);
      if (reason === null && opts.reservedIds.has(f.id)) f = rekey(f);
    } else {
      if (opts.reservedIds.has(f.id) && f.prior_id !== f.id) f = rekey(f);
      reason = opts.classifyNew(f);
    }

    if (reason) {
      downgraded.push({ id: f.id, reason });
      nextFindings.push(opts.applyDowngrade(f, reason));
    } else {
      nextFindings.push(f);
    }
  }

  return { nextFindings, downgraded, rekeyedIds };
}

export function appendSpecMetaHeader(template: string, heading: string, meta: readonly string[]): string[] {
  return [template.trim(), "", "---", "", heading, ...meta];
}

export function appendRetryErrorsSection(
  lines: string[],
  retryErrors: readonly string[] | undefined,
  heading = "## Previous Format Errors (Fix and Re-Write)",
): void {
  if (!retryErrors || retryErrors.length === 0) return;
  lines.push("", heading, ...retryErrors.map((err) => `- ${err}`));
}

export function appendJsonFormatSection(
  lines: string[],
  intro: string,
  schemaExample: unknown,
  rulesLine?: string,
): void {
  lines.push(
    "",
    "## Required Conclusion JSON Format",
    intro,
    "```json",
    JSON.stringify(schemaExample, null, 2),
    "```",
    ...(rulesLine ? ["", rulesLine] : []),
  );
}

// Oracle-specific public API

export const hydratePriorPlanBlockerAcceptanceCriteria: (
  raw: unknown,
  priorOpenBlockers: readonly PriorPlanFindingContext[],
) => unknown = hydrateBlockerAcceptanceCriteria;

export function validateOracleConclusionSemantics(
  raw: unknown,
  context: OracleValidationContext,
): OracleConclusionCheckResult {
  const checked = validateOracleConclusion(raw);
  if (!checked.ok) {
    return { ok: false, errors: checked.issues.map((i) => `${i.path}: ${i.message}`) };
  }

  const c = checked.value;
  const errors: string[] = [];
  if (c.kind !== context.kind) errors.push(`kind mismatch: expected "${context.kind}", got "${c.kind}"`);

  if (context.kind === "plan") {
    if (c.result !== "APPROVE" && c.result !== "REVISE") {
      errors.push(`plan oracle must return "APPROVE" or "REVISE", got "${c.result}"`);
    } else if (c.findings !== undefined) {
      validateBlockerVerdictConsistency(errors, c.result, "result", "REVISE", "APPROVE", c.findings, {
        checkDuplicateIds: true,
      });
    } else if (c.result === "REVISE" && context.requireStructuredFindings === true) {
      errors.push(
        'plan "REVISE" must include structured "findings" array with at least one severity "blocker" and non-empty "acceptance_criteria"',
      );
    }
  } else if (context.kind === "decide") {
    if (c.result !== "DECIDE" && c.result !== "ESCALATE_HUMAN") {
      errors.push(`decide oracle must return "DECIDE" or "ESCALATE_HUMAN", got "${c.result}"`);
    }
    if (c.result === "DECIDE") {
      const optId = typeof c.option_id === "string" ? c.option_id.trim() : "";
      if (!optId) errors.push('DECIDE result requires non-empty "option_id"');
      else if (!context.validOptionIds.includes(optId)) {
        errors.push(`option_id "${optId}" is not in allowed options [${context.validOptionIds.join(", ")}]`);
      }
      if (typeof c.rollback_plan !== "string" || !c.rollback_plan.trim()) {
        errors.push('DECIDE result requires non-empty "rollback_plan"');
      }
    }
  } else {
    if (c.result !== "RULED") errors.push(`arbitrate oracle must return "RULED", got "${c.result}"`);
    const rulings = c.rulings ?? [];
    if (rulings.length === 0) {
      errors.push('arbitrate oracle must include non-empty "rulings" array');
    } else {
      const ruledIds = new Set(rulings.map((r) => r.finding_id));
      for (const id of context.openFindingIds) {
        if (!ruledIds.has(id)) errors.push(`missing ruling for open finding "${id}"`);
      }
    }
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, conclusion: c };
}

export function normalizePlanSectionHeading(raw: string): string {
  return raw.trim().replace(/^#{1,6}\s+/, "").replace(/\s+#+$/, "").replace(/\s+/g, " ").toLowerCase();
}

export function parsePlanMarkdownSections(markdown: string): readonly PlanSection[] {
  const sections: PlanSection[] = [];
  let fence: { char: "`" | "~"; len: number } | null = null;
  const headingStack: { level: number; norm: string }[] = [];
  const seenPathCounts = new Map<string, number>();
  let cur = { heading: "(preamble)", norm: "(preamble)", pathKey: "(preamble)", lines: [] as string[] };

  const flush = (): void => {
    if (cur.heading === "(preamble)" && cur.lines.every((l) => !l.trim())) return;
    sections.push({
      heading: cur.heading,
      normalizedHeading: cur.norm,
      pathKey: cur.pathKey,
      body: cur.lines.join("\n").trim(),
    });
  };

  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trimStart();
    if (!fence) {
      const open = /^(`{3,}|~{3,})/.exec(trimmed);
      if (open) {
        fence = { char: open[1]![0] as "`" | "~", len: open[1]!.length };
        cur.lines.push(line);
        continue;
      }
    } else {
      if (new RegExp(`^${fence.char}{${fence.len},}\\s*$`).test(trimmed)) fence = null;
      cur.lines.push(line);
      continue;
    }
    const hm = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (hm) {
      flush();
      const level = hm[1]!.length;
      const heading = hm[2]!.trim();
      const norm = normalizePlanSectionHeading(heading);
      while (headingStack.length > 0 && headingStack[headingStack.length - 1]!.level >= level) headingStack.pop();
      headingStack.push({ level, norm });
      const basePath = headingStack.map((h) => h.norm).join(" > ");
      const count = (seenPathCounts.get(basePath) ?? 0) + 1;
      seenPathCounts.set(basePath, count);
      cur = { heading, norm, pathKey: count > 1 ? `${basePath}#${count}` : basePath, lines: [] };
      continue;
    }
    cur.lines.push(line);
  }
  flush();
  return sections;
}

function buildCompactSectionLineDiff(prevBody: string, currBody: string): string {
  const prevLines = prevBody ? prevBody.split("\n") : [];
  const currLines = currBody ? currBody.split("\n") : [];
  if (prevLines.length > 350 || currLines.length > 350) {
    return [
      ...prevLines.slice(0, 60).map((l) => `- ${l}`),
      ...(prevLines.length > 60 ? [`- ... (${prevLines.length - 60} more removed lines)`] : []),
      ...currLines.slice(0, 80).map((l) => `+ ${l}`),
      ...(currLines.length > 80 ? [`+ ... (${currLines.length - 80} more added lines)`] : []),
    ].join("\n");
  }
  const m = prevLines.length;
  const n = currLines.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i]![j] = prevLines[i] === currLines[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const ops: [prefix: "  " | "- " | "+ ", line: string][] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (prevLines[i] === currLines[j]) {
      ops.push(["  ", prevLines[i++]!]);
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push(["- ", prevLines[i++]!]);
    } else {
      ops.push(["+ ", currLines[j++]!]);
    }
  }
  while (i < m) ops.push(["- ", prevLines[i++]!]);
  while (j < n) ops.push(["+ ", currLines[j++]!]);

  const keep = new Uint8Array(ops.length);
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx]![0] !== "  ") {
      for (let k = Math.max(0, idx - 2); k <= Math.min(ops.length - 1, idx + 2); k++) keep[k] = 1;
    }
  }
  const out: string[] = [];
  let skipped = false;
  for (let idx = 0; idx < ops.length; idx++) {
    if (!keep[idx]) {
      skipped = true;
      continue;
    }
    if (skipped && out.length > 0) out.push("  ...");
    skipped = false;
    out.push(`${ops[idx]![0]}${ops[idx]![1]}`);
  }
  return out.join("\n");
}

export function computePlanSectionDiff(prevPlan: string, currPlan: string, maxChars = 16_000): PlanSectionDiff {
  const prevSections = parsePlanMarkdownSections(prevPlan);
  const currSections = parsePlanMarkdownSections(currPlan);
  const prevByPath = new Map(prevSections.map((s) => [s.pathKey, s]));
  const currByPath = new Map(currSections.map((s) => [s.pathKey, s]));

  const changedHeadingKeys = new Set<string>();
  const unchangedCandidates = new Set<string>();
  const changedSectionNames: string[] = [];
  const diffChunks: string[] = [];

  for (const curr of currSections) {
    const prev = prevByPath.get(curr.pathKey);
    if (!prev || prev.body !== curr.body) {
      changedHeadingKeys.add(curr.normalizedHeading);
      changedHeadingKeys.add(curr.pathKey);
      changedSectionNames.push(curr.heading);
      if (!prev) {
        const bodyLines = curr.body ? curr.body.split("\n").map((l) => `+ ${l}`).join("\n") : "+ (empty section)";
        diffChunks.push(`### [ADDED] ${curr.heading}\n${bodyLines}`);
      } else {
        diffChunks.push(`### [MODIFIED] ${curr.heading}\n${buildCompactSectionLineDiff(prev.body, curr.body)}`);
      }
    } else {
      unchangedCandidates.add(curr.normalizedHeading);
      unchangedCandidates.add(curr.pathKey);
    }
  }

  for (const prev of prevSections) {
    if (currByPath.has(prev.pathKey)) continue;
    changedHeadingKeys.add(prev.normalizedHeading);
    changedHeadingKeys.add(prev.pathKey);
    changedSectionNames.push(`${prev.heading} (removed)`);
    const bodyLines = prev.body
      ? prev.body.split("\n").slice(0, 40).map((l) => `- ${l}`).join("\n")
      : "- (empty section)";
    diffChunks.push(`### [REMOVED] ${prev.heading}\n${bodyLines}`);
  }

  const unchangedHeadingKeys = new Set([...unchangedCandidates].filter((k) => !changedHeadingKeys.has(k)));
  const rawDiff = diffChunks.join("\n\n");
  const diffMarkdown =
    rawDiff.length > maxChars
      ? `${rawDiff.slice(0, maxChars)}\n... (truncated at ${maxChars} characters; inspect full plan file for remaining edits)`
      : rawDiff;

  const normPrev = prevPlan.replace(/\r\n/g, "\n").trim();
  const normCurr = currPlan.replace(/\r\n/g, "\n").trim();
  return {
    changedHeadingKeys,
    unchangedHeadingKeys,
    changedSectionNames,
    hasChanges: changedSectionNames.length > 0 || normPrev !== normCurr,
    hasStructuredHeadings: currSections.filter((s) => s.heading !== "(preamble)").length >= 2,
    diffMarkdown,
  };
}

export function enforcePlanConvergenceFreeze(
  conclusion: OracleConclusion,
  input: PlanConvergenceFreezeInput,
): PlanConvergenceFreezeResult {
  const rawFindings = conclusion.findings ?? [];
  if (input.round < 2 || rawFindings.length === 0) return { conclusion, downgraded: [], rekeyedIds: [] };

  const activePriorBlockerIds = new Set(
    input.priorOpenBlockers.filter((b) => b.severity === "blocker").map((b) => b.id),
  );
  const reservedIds = new Set<string>(input.reservedFindingIds ?? []);
  for (const nb of input.priorNonBlockers) reservedIds.add(nb.id);

  const planDiff = input.planDiff;
  const hasPlanDiff = planDiff === null ? true : planDiff.hasChanges;
  const canCheckSection = Boolean(planDiff && planDiff.hasChanges && planDiff.hasStructuredHeadings);
  const isKnownUnchanged = (section: string | null): boolean => {
    if (!canCheckSection || !planDiff || !section) return false;
    const norm = normalizePlanSectionHeading(section);
    return Boolean(norm) && !planDiff.changedHeadingKeys.has(norm) && planDiff.unchangedHeadingKeys.has(norm);
  };

  const { nextFindings, downgraded, rekeyedIds } = runConvergenceFreezeCore<
    OraclePlanFinding,
    PriorPlanFindingContext,
    PlanConvergenceDowngradeReason
  >({
    round: input.round,
    findings: rawFindings,
    activePriorBlockerIds,
    priorNonBlockers: input.priorNonBlockers,
    reservedIds,
    classifyPromoted: (f, prior) =>
      !hasPlanDiff || isKnownUnchanged(f.section ?? prior.section ?? null) ? "promoted_non_blocker" : null,
    classifyNew: (f) => (!hasPlanDiff ? "no_plan_diff" : isKnownUnchanged(f.section) ? "untouched_section" : null),
    applyDowngrade: (f, reason) => ({
      ...f,
      severity: "major",
      claim: `${f.claim} [downgraded: ${PLAN_DOWNGRADE_REASON_TEXT[reason]}]`,
    }),
    withId: (f, id) => ({ ...f, id }),
  });

  if (downgraded.length === 0 && rekeyedIds.length === 0) return { conclusion, downgraded: [], rekeyedIds: [] };

  const effectiveFindings = restoreUnresolvedBlockers(
    nextFindings,
    input.priorOpenBlockers,
    new Set(conclusion.resolved_prior_ids ?? []),
    null,
    downgraded.length > 0,
    true,
    (b): OraclePlanFinding => ({
      id: b.id,
      severity: "blocker",
      section: b.section,
      claim: `${b.claim} [outstanding prior blocker not listed in resolved_prior_ids]`,
      acceptance_criteria: b.acceptanceCriteria ?? "Address the prior blocker in the plan.",
      prior_id: b.id,
    }),
  );

  return {
    conclusion: {
      ...conclusion,
      result: effectiveFindings.some((f) => f.severity === "blocker") ? "REVISE" : "APPROVE",
      findings: effectiveFindings,
    },
    downgraded,
    rekeyedIds,
  };
}

function appendUntrustedBlock(
  lines: string[],
  heading: string,
  tag: string,
  body: string,
  fence?: string,
): void {
  lines.push(
    "",
    heading,
    `<<<UNTRUSTED_${tag}>>>`,
    ...(fence ? [`\`\`\`${fence}`, body, "```"] : [body]),
    `<<<END_UNTRUSTED_${tag}>>>`,
  );
}

export function buildOraclePlanSpec(input: OraclePlanSpecInput): string {
  const round = input.round ?? 1;
  const maxRounds = input.planMaxRounds ?? 2;
  const lines = appendSpecMetaHeader(input.template, "## Plan Review Task", [
    `- case_id: \`${input.caseId}\``,
    `- round: \`${round}\` of \`${maxRounds}\``,
    `- repo: \`${input.repo}\` (branch \`${input.branch}\`)`,
    `- plan_path: \`${input.planPath}\``,
    `- plan_hash: \`${input.planHash}\``,
    `- conclusion_path: \`${input.conclusionPath}\``,
  ]);

  if (round >= 2) {
    lines.push(
      "",
      `## Re-Review Mode (Round ${round} of ${maxRounds} — Strict Checklist)`,
      "- Verify ONLY the listed prior open blockers against their `acceptance_criteria`, the plan diff below, and any author note.",
      "- List every resolved prior blocker ID in `resolved_prior_ids`.",
      "- Do NOT re-scan untouched sections of the plan to invent new blockers.",
      "- Do NOT promote prior `major`/`minor` items to `blocker` unless the plan diff materially worsened them.",
      "- For any new regression introduced by the plan revision, set `section` to the exact modified Markdown heading text (copied verbatim from the plan) or `null` if plan-wide.",
      "- Out-of-scope new blockers targeting unchanged sections and promoted prior non-blockers are deterministically downgraded to `major` by OwlGate.",
      round >= maxRounds
        ? `- Note: Round ${round} is the final advisory round (\`plan_max_rounds=${maxRounds}\`); any remaining blockers will be recorded as non-blocking advisory watchpoints forwarded to \`owlgate review\`.`
        : "",
    );

    if (input.reservedFindingIds?.length) {
      lines.push(
        "",
        "## Reserved Finding IDs (Do Not Reuse for New Findings)",
        `These IDs already exist on this plan case: ${input.reservedFindingIds.map((id) => `\`${id}\``).join(", ")}. Pick a fresh ID (e.g., \`P10\`, \`P11\`) for any brand-new finding.`,
      );
    }

    if (input.priorFindings?.length) {
      lines.push("", "## Prior Round Open Blockers (Verify Each Item)");
      for (const f of input.priorFindings) {
        lines.push(`- [${f.id}] (${f.severity}) ${f.section ? `\`${f.section}\`` : "plan-wide"}: ${f.claim}`);
        if (f.acceptanceCriteria?.trim()) lines.push(`  - acceptance_criteria: ${f.acceptanceCriteria.trim()}`);
      }
    }

    if (input.planDiff) {
      lines.push(
        "",
        "## Changed Plan Sections Since Previous Round",
        ...(input.planDiff.changedSectionNames.length === 0
          ? ["- (no section text changes — check author note below)"]
          : input.planDiff.changedSectionNames.map((name) => `- \`${name}\``)),
      );
      if (input.planDiff.diffMarkdown.trim()) {
        appendUntrustedBlock(
          lines,
          "## Plan Diff Since Previous Round",
          "PLAN_DIFF",
          input.planDiff.diffMarkdown,
          "diff",
        );
      }
    }
  } else {
    lines.push(
      "",
      `Read the full plan document at \`${input.planPath}\` and inspect only directly relevant repository files (read-only).`,
    );
  }

  if (input.authorNote?.trim()) {
    appendUntrustedBlock(lines, "## Author Response / Trade-off Note", "AUTHOR_NOTE", input.authorNote.trim());
  }

  appendRetryErrorsSection(lines, input.retryErrors);
  appendJsonFormatSection(
    lines,
    `Write valid JSON to \`${input.conclusionPath}\`:`,
    {
      kind: "plan",
      result: "APPROVE | REVISE",
      findings: [
        {
          id: "P1",
          severity: "blocker | major | minor",
          section: "Exact Markdown heading text (or null if plan-wide)",
          claim: "Concise architectural issue or advisory note",
          acceptance_criteria:
            "Exact verifiable revision condition and all affected components (REQUIRED non-empty for blocker; null allowed for major/minor)",
          prior_id: null,
        },
      ],
      resolved_prior_ids: [],
      points: ["Optional one-line summary notes"],
    },
    'Rules: `result` MUST be `"REVISE"` iff at least one finding has `severity: "blocker"`; if only `major`/`minor` or `findings` is empty, `result` MUST be `"APPROVE"`. Every `blocker` MUST provide non-empty `acceptance_criteria`. Copy the exact Markdown heading text into `section` (or `null` if plan-wide).',
  );
  return `${lines.filter((line, idx, arr) => !(line === "" && arr[idx - 1] === "")).join("\n")}\n`;
}

export function formatPlanFindingsForDisplay(
  findings: readonly OraclePlanFinding[],
  options?: { readonly softLanded?: boolean; readonly legacyPoints?: readonly string[] },
): string {
  if (findings.length === 0) return (options?.legacyPoints ?? []).map((p) => `- ${p}`).join("\n");
  const blockers = findings.filter((f) => f.severity === "blocker");
  const nonBlockers = findings.filter((f) => f.severity !== "blocker");
  const sections: string[] = [];
  const fmtItem = (f: OraclePlanFinding, withCriteria: boolean) => {
    const sec = f.section ? ` [${f.section}]` : "";
    const ac = withCriteria ? f.acceptance_criteria?.trim() : "";
    return `  - [${f.id}] (${f.severity})${sec}: ${f.claim}${ac ? `\n    acceptance_criteria: ${ac}` : ""}`;
  };
  if (blockers.length > 0) {
    sections.push(
      options?.softLanded
        ? "Advisory watchpoints (unresolved at round cap — auto soft-landed; review during coding & forwarded to owlgate review):"
        : "Blockers (address ONLY these before re-running `owlgate oracle plan`):",
      ...blockers.map((f) => fmtItem(f, true)),
    );
  }
  if (nonBlockers.length > 0) {
    sections.push(
      ...(sections.length > 0 ? [""] : []),
      blockers.length > 0 && !options?.softLanded
        ? "Non-blocking notes (major/minor — DO NOT expand the plan to chase these; keep edits scoped to blockers):"
        : "Non-blocking advisory notes (major/minor — optional reference during implementation):",
      ...nonBlockers.map((f) => fmtItem(f, false)),
    );
  }
  return sections.join("\n");
}

export function buildOracleDecideSpec(input: OracleDecideSpecInput): string {
  const lines = appendSpecMetaHeader(input.template, "## L1 Decision Request", [
    `- case_id: \`${input.caseId}\``,
    `- conclusion_path: \`${input.conclusionPath}\``,
    "",
    "### Question",
    input.question,
    ...(input.context ? ["", "### Context", input.context] : []),
    "",
    "### Options",
    ...input.options.map((opt) => {
      const detail = [opt.label, opt.description].filter(Boolean).join(" — ");
      return `- \`${opt.id}\`${detail ? `: ${detail}` : ""}`;
    }),
  ]);
  appendRetryErrorsSection(lines, input.retryErrors);
  appendJsonFormatSection(lines, `Write valid JSON to \`${input.conclusionPath}\`:`, {
    kind: "decide",
    result: "DECIDE | ESCALATE_HUMAN",
    option_id: input.options[0]?.id ?? "opt_a",
    rollback_plan: "Concrete reversible rollback steps (REQUIRED and non-empty when DECIDE)",
  });
  return `${lines.join("\n")}\n`;
}

export function buildOracleArbitrateSpec(input: OracleArbitrateSpecInput): string {
  const lines = appendSpecMetaHeader(input.template, "## Arbitration Task", [
    `- oracle_case_id: \`${input.oracleCaseId}\``,
    `- review_case_id: \`${input.reviewCaseId}\``,
    `- base_sha: \`${input.baseSha ?? "unknown"}\``,
    `- head_sha: \`${input.headSha ?? "unknown"}\``,
    `- conclusion_path: \`${input.conclusionPath}\``,
    "",
    "## Open Findings to Rule On",
  ]);
  for (const f of input.findings) {
    lines.push(`- [${f.id}] (${f.severity}) \`${formatFindingLoc(f.file, f.line)}\`: ${f.claim}`);
    if (f.dispute) lines.push(`  - Author dispute: ${f.dispute}`);
  }
  if (input.diffExcerpt?.trim()) {
    const trimmed =
      input.diffExcerpt.length > 16_000
        ? `${input.diffExcerpt.slice(0, 16_000)}\n... (truncated; run git diff for full changes)`
        : input.diffExcerpt;
    appendUntrustedBlock(lines, "## Relevant Diff", "DIFF", trimmed, "diff");
  }
  appendRetryErrorsSection(lines, input.retryErrors);
  appendJsonFormatSection(
    lines,
    `Write valid JSON to \`${input.conclusionPath}\` with a ruling for EVERY finding ID listed above:`,
    {
      kind: "arbitrate",
      result: "RULED",
      rulings: input.findings.map((f) => ({
        finding_id: f.id,
        ruling: "upheld | overruled",
        reason: "Concise evidence-based reason",
      })),
    },
  );
  return `${lines.join("\n")}\n`;
}
