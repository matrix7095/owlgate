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

/**
 * Backfill `acceptance_criteria` from stored active prior blockers when Oracle re-emits
 * an existing prior blocker without repeating it, avoiding wasted format retries on R2+.
 */
export function hydratePriorPlanBlockerAcceptanceCriteria(
  raw: unknown,
  priorOpenBlockers: readonly PriorPlanFindingContext[],
): unknown {
  if (!raw || typeof raw !== "object" || priorOpenBlockers.length === 0) return raw;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj["findings"])) return raw;

  const priorById = new Map(priorOpenBlockers.map((b) => [b.id, b]));
  let changed = false;
  const nextFindings = obj["findings"].map((item: unknown) => {
    if (!item || typeof item !== "object") return item;
    const f = item as Record<string, unknown>;
    if (f["severity"] !== "blocker") return item;
    const existing = f["acceptance_criteria"];
    if (typeof existing === "string" && existing.trim().length > 0) return item;
    const id = typeof f["id"] === "string" ? f["id"] : null;
    const priorId = typeof f["prior_id"] === "string" ? f["prior_id"] : null;
    const matched = (priorId ? priorById.get(priorId) : undefined) ?? (id ? priorById.get(id) : undefined);
    if (!matched?.acceptanceCriteria || matched.acceptanceCriteria.trim().length === 0) return item;
    changed = true;
    return { ...f, acceptance_criteria: matched.acceptanceCriteria };
  });

  return changed ? { ...obj, findings: nextFindings } : raw;
}

export function validateOracleConclusionSemantics(
  raw: unknown,
  context: OracleValidationContext,
): OracleConclusionCheckResult {
  const checked = validateOracleConclusion(raw);
  if (!checked.ok) {
    return {
      ok: false,
      errors: checked.issues.map((i) => `${i.path}: ${i.message}`),
    };
  }

  const c = checked.value;
  const errors: string[] = [];

  if (c.kind !== context.kind) {
    errors.push(`kind mismatch: expected "${context.kind}", got "${c.kind}"`);
  }

  if (context.kind === "plan") {
    if (c.result !== "APPROVE" && c.result !== "REVISE") {
      errors.push(`plan oracle must return "APPROVE" or "REVISE", got "${c.result}"`);
    } else if (c.findings !== undefined) {
      const hasBlocker = c.findings.some((f) => f.severity === "blocker");
      if (c.result === "REVISE" && !hasBlocker) {
        errors.push(
          'result is "REVISE" but no finding has severity "blocker"; findings with only major/minor must return "APPROVE"',
        );
      }
      if (c.result === "APPROVE" && hasBlocker) {
        errors.push(
          'result is "APPROVE" but findings contain severity "blocker"; blocker findings must return "REVISE"',
        );
      }
      const seenFindingIds = new Set<string>();
      for (const f of c.findings) {
        if (seenFindingIds.has(f.id)) {
          errors.push(`duplicate finding id "${f.id}" in plan conclusion; every finding must have a unique "id"`);
        } else {
          seenFindingIds.add(f.id);
        }
        if (
          f.severity === "blocker" &&
          (typeof f.acceptance_criteria !== "string" || f.acceptance_criteria.trim().length === 0)
        ) {
          errors.push(
            `finding "${f.id}" has severity "blocker" and must include non-empty "acceptance_criteria"`,
          );
        }
      }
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
      if (!optId) {
        errors.push('DECIDE result requires non-empty "option_id"');
      } else if (!context.validOptionIds.includes(optId)) {
        errors.push(
          `option_id "${optId}" is not in allowed options [${context.validOptionIds.join(", ")}]`,
        );
      }
      const rb = typeof c.rollback_plan === "string" ? c.rollback_plan.trim() : "";
      if (!rb) {
        errors.push('DECIDE result requires non-empty "rollback_plan"');
      }
    }
  } else if (context.kind === "arbitrate") {
    if (c.result !== "RULED") {
      errors.push(`arbitrate oracle must return "RULED", got "${c.result}"`);
    }
    const rulings = c.rulings ?? [];
    if (rulings.length === 0) {
      errors.push('arbitrate oracle must include non-empty "rulings" array');
    } else {
      const ruledIds = new Set(rulings.map((r) => r.finding_id));
      for (const expectedId of context.openFindingIds) {
        if (!ruledIds.has(expectedId)) {
          errors.push(`missing ruling for open finding "${expectedId}"`);
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, conclusion: c };
}

export interface PlanSection {
  readonly heading: string;
  readonly normalizedHeading: string;
  readonly pathKey: string;
  readonly body: string;
}

export function normalizePlanSectionHeading(raw: string): string {
  return raw
    .trim()
    .replace(/^#{1,6}\s+/, "")
    .replace(/\s+#+$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function parsePlanMarkdownSections(markdown: string): readonly PlanSection[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const sections: Array<{
    heading: string;
    normalizedHeading: string;
    pathKey: string;
    bodyLines: string[];
  }> = [];

  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  const headingStack: Array<{ level: number; norm: string }> = [];
  const seenPathCounts = new Map<string, number>();

  let currentHeading = "(preamble)";
  let currentNorm = "(preamble)";
  let currentPathKey = "(preamble)";
  let currentLines: string[] = [];

  const flush = (): void => {
    if (currentHeading === "(preamble)" && currentLines.every((l) => l.trim().length === 0)) {
      return;
    }
    sections.push({
      heading: currentHeading,
      normalizedHeading: currentNorm,
      pathKey: currentPathKey,
      bodyLines: currentLines,
    });
  };

  for (const line of lines) {
    const trimmedStart = line.trimStart();
    if (fenceChar === null) {
      const openFence = /^(`{3,}|~{3,})/.exec(trimmedStart);
      if (openFence) {
        fenceChar = openFence[1]![0] as "`" | "~";
        fenceLen = openFence[1]!.length;
        currentLines.push(line);
        continue;
      }
    } else {
      const closeFence = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      if (closeFence.test(trimmedStart)) {
        fenceChar = null;
        fenceLen = 0;
      }
      currentLines.push(line);
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (headingMatch) {
      flush();
      const level = headingMatch[1]!.length;
      const headingText = headingMatch[2]!.trim();
      const norm = normalizePlanSectionHeading(headingText);
      while (headingStack.length > 0 && headingStack[headingStack.length - 1]!.level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, norm });
      const basePath = headingStack.map((h) => h.norm).join(" > ");
      const count = (seenPathCounts.get(basePath) ?? 0) + 1;
      seenPathCounts.set(basePath, count);
      currentHeading = headingText;
      currentNorm = norm;
      currentPathKey = count > 1 ? `${basePath}#${count}` : basePath;
      currentLines = [];
      continue;
    }

    currentLines.push(line);
  }
  flush();

  return sections.map((s) => ({
    heading: s.heading,
    normalizedHeading: s.normalizedHeading,
    pathKey: s.pathKey,
    body: s.bodyLines.join("\n").trim(),
  }));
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
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j--) {
      if (prevLines[i] === currLines[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const ops: Array<{ type: "same" | "del" | "add"; line: string }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (prevLines[i] === currLines[j]) {
      ops.push({ type: "same", line: prevLines[i]! });
      i++;
      j++;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      ops.push({ type: "del", line: prevLines[i]! });
      i++;
    } else {
      ops.push({ type: "add", line: currLines[j]! });
      j++;
    }
  }
  while (i < m) {
    ops.push({ type: "del", line: prevLines[i]! });
    i++;
  }
  while (j < n) {
    ops.push({ type: "add", line: currLines[j]! });
    j++;
  }

  const keep = new Uint8Array(ops.length);
  const context = 2;
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx]!.type !== "same") {
      const start = Math.max(0, idx - context);
      const end = Math.min(ops.length - 1, idx + context);
      for (let k = start; k <= end; k++) keep[k] = 1;
    }
  }

  const out: string[] = [];
  let skipped = false;
  for (let idx = 0; idx < ops.length; idx++) {
    if (!keep[idx]) {
      skipped = true;
      continue;
    }
    if (skipped && out.length > 0) {
      out.push("  ...");
    }
    skipped = false;
    const op = ops[idx]!;
    const prefix = op.type === "add" ? "+ " : op.type === "del" ? "- " : "  ";
    out.push(`${prefix}${op.line}`);
  }
  return out.join("\n");
}

export interface PlanSectionDiff {
  readonly changedHeadingKeys: ReadonlySet<string>;
  readonly unchangedHeadingKeys: ReadonlySet<string>;
  readonly changedSectionNames: readonly string[];
  readonly hasChanges: boolean;
  readonly hasStructuredHeadings: boolean;
  readonly diffMarkdown: string;
}

export function computePlanSectionDiff(
  prevPlan: string,
  currPlan: string,
  maxChars = 16_000,
): PlanSectionDiff {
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
    if (!prev) {
      changedHeadingKeys.add(curr.normalizedHeading);
      changedHeadingKeys.add(curr.pathKey);
      changedSectionNames.push(curr.heading);
      const bodyLines = curr.body
        ? curr.body
            .split("\n")
            .map((l) => `+ ${l}`)
            .join("\n")
        : "+ (empty section)";
      diffChunks.push(`### [ADDED] ${curr.heading}\n${bodyLines}`);
    } else if (prev.body !== curr.body) {
      changedHeadingKeys.add(curr.normalizedHeading);
      changedHeadingKeys.add(curr.pathKey);
      changedSectionNames.push(curr.heading);
      diffChunks.push(`### [MODIFIED] ${curr.heading}\n${buildCompactSectionLineDiff(prev.body, curr.body)}`);
    } else {
      unchangedCandidates.add(curr.normalizedHeading);
      unchangedCandidates.add(curr.pathKey);
    }
  }

  for (const prev of prevSections) {
    if (!currByPath.has(prev.pathKey)) {
      changedHeadingKeys.add(prev.normalizedHeading);
      changedHeadingKeys.add(prev.pathKey);
      changedSectionNames.push(`${prev.heading} (removed)`);
      const bodyLines = prev.body
        ? prev.body
            .split("\n")
            .slice(0, 40)
            .map((l) => `- ${l}`)
            .join("\n")
        : "- (empty section)";
      diffChunks.push(`### [REMOVED] ${prev.heading}\n${bodyLines}`);
    }
  }

  const unchangedHeadingKeys = new Set<string>();
  for (const key of unchangedCandidates) {
    if (!changedHeadingKeys.has(key)) {
      unchangedHeadingKeys.add(key);
    }
  }

  const rawDiff = diffChunks.join("\n\n");
  const diffMarkdown =
    rawDiff.length > maxChars
      ? `${rawDiff.slice(0, maxChars)}\n... (truncated at ${maxChars} characters; inspect full plan file for remaining edits)`
      : rawDiff;

  const hasChanges =
    changedSectionNames.length > 0 || prevPlan.replace(/\r\n/g, "\n").trim() !== currPlan.replace(/\r\n/g, "\n").trim();
  const nonPreambleCurrCount = currSections.filter((s) => s.heading !== "(preamble)").length;
  const hasStructuredHeadings = nonPreambleCurrCount >= 2;

  return {
    changedHeadingKeys,
    unchangedHeadingKeys,
    changedSectionNames,
    hasChanges,
    hasStructuredHeadings,
    diffMarkdown,
  };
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

const PLAN_DOWNGRADE_REASON_TEXT: Readonly<Record<PlanConvergenceDowngradeReason, string>> = {
  promoted_non_blocker: "prior non-blocker cannot escalate to blocker on plan re-review",
  no_plan_diff: "no plan edits since prior round",
  untouched_section: "section untouched in plan diff",
};

function allocateFreshPlanFindingId(baseId: string, round: number, usedIds: Set<string>): string {
  const first = `${baseId}-r${round}`;
  if (!usedIds.has(first)) {
    usedIds.add(first);
    return first;
  }
  let seq = 2;
  while (usedIds.has(`${first}-${seq}`)) {
    seq += 1;
  }
  const next = `${first}-${seq}`;
  usedIds.add(next);
  return next;
}

/**
 * Deterministic Round 2+ plan convergence freeze (fail-closed on unknown section names & missing diffs):
 * - Never affects Round 1 (`round < 2`) or conclusions without structured `findings`.
 * - Preserves all active prior open blockers (`id` or `prior_id`).
 * - Downgrades a brand-new R2+ `blocker` as `untouched_section` ONLY when `section` matches a
 *   known unchanged section heading in the current plan (and NOT a changed section); unknown or
 *   paraphrased section labels and `section: null` keep `blocker` (fail-closed).
 * - Downgrades promoted prior non-blockers when there is no plan diff or their section matches a
 *   known unchanged section; preserves and re-keys them when their section changed.
 * - Restores any active prior open blocker omitted from both `findings` and `resolved_prior_ids`.
 */
export function enforcePlanConvergenceFreeze(
  conclusion: OracleConclusion,
  input: PlanConvergenceFreezeInput,
): PlanConvergenceFreezeResult {
  const rawFindings = conclusion.findings ?? [];
  if (input.round < 2 || rawFindings.length === 0) {
    return { conclusion, downgraded: [], rekeyedIds: [] };
  }

  const activePriorBlockerIds = new Set(
    input.priorOpenBlockers.filter((b) => b.severity === "blocker").map((b) => b.id),
  );
  const priorNonBlockerById = new Map(input.priorNonBlockers.map((nb) => [nb.id, nb]));
  const reservedIds = new Set<string>(input.reservedFindingIds ?? []);
  for (const nb of input.priorNonBlockers) reservedIds.add(nb.id);

  const usedIds = new Set<string>(reservedIds);
  for (const f of rawFindings) usedIds.add(f.id);

  const planDiff = input.planDiff;
  const hasPlanDiff = planDiff === null ? true : planDiff.hasChanges;
  const canCheckSection = Boolean(planDiff && planDiff.hasChanges && planDiff.hasStructuredHeadings);

  const isKnownUnchangedSection = (section: string | null): boolean => {
    if (!canCheckSection || !planDiff || !section) return false;
    const norm = normalizePlanSectionHeading(section);
    if (!norm) return false;
    if (planDiff.changedHeadingKeys.has(norm)) return false;
    return planDiff.unchangedHeadingKeys.has(norm);
  };

  const downgraded: PlanDowngradedFindingNote[] = [];
  const rekeyedIds: { readonly from: string; readonly to: string }[] = [];
  const nextFindings: OraclePlanFinding[] = [];

  for (const rawFinding of rawFindings) {
    let f = rawFinding;

    const isPriorBlocker =
      activePriorBlockerIds.has(f.id) ||
      (Boolean(f.prior_id) && activePriorBlockerIds.has(f.prior_id!));
    if (isPriorBlocker) {
      nextFindings.push(f);
      continue;
    }

    const priorNbByPriorId = f.prior_id ? priorNonBlockerById.get(f.prior_id) : undefined;
    const priorNbById = priorNonBlockerById.get(f.id);
    const matchedPriorNb =
      priorNbByPriorId ??
      (priorNbById && f.claim.trim().toLowerCase() === priorNbById.claim.trim().toLowerCase()
        ? priorNbById
        : undefined);
    const isPromotedNonBlocker = Boolean(matchedPriorNb);

    if (f.severity !== "blocker") {
      if (!isPromotedNonBlocker && reservedIds.has(f.id) && f.prior_id !== f.id) {
        const freshId = allocateFreshPlanFindingId(f.id, input.round, usedIds);
        rekeyedIds.push({ from: f.id, to: freshId });
        f = { ...f, id: freshId };
      }
      nextFindings.push(f);
      continue;
    }

    let reason: PlanConvergenceDowngradeReason | null = null;
    if (isPromotedNonBlocker) {
      const anchorSection = f.section ?? matchedPriorNb?.section ?? null;
      if (!hasPlanDiff || isKnownUnchangedSection(anchorSection)) {
        reason = "promoted_non_blocker";
      } else if (reservedIds.has(f.id)) {
        const freshId = allocateFreshPlanFindingId(f.id, input.round, usedIds);
        rekeyedIds.push({ from: f.id, to: freshId });
        f = { ...f, id: freshId };
      }
    } else {
      if (reservedIds.has(f.id) && f.prior_id !== f.id) {
        const freshId = allocateFreshPlanFindingId(f.id, input.round, usedIds);
        rekeyedIds.push({ from: f.id, to: freshId });
        f = { ...f, id: freshId };
      }
      if (!hasPlanDiff) {
        reason = "no_plan_diff";
      } else if (isKnownUnchangedSection(f.section)) {
        reason = "untouched_section";
      }
    }

    if (reason) {
      downgraded.push({ id: f.id, reason });
      nextFindings.push({
        ...f,
        severity: "major",
        claim: `${f.claim} [downgraded: ${PLAN_DOWNGRADE_REASON_TEXT[reason]}]`,
      });
    } else {
      nextFindings.push(f);
    }
  }

  if (downgraded.length === 0 && rekeyedIds.length === 0) {
    return { conclusion, downgraded: [], rekeyedIds: [] };
  }

  const resolvedSet = new Set(conclusion.resolved_prior_ids ?? []);
  const keptBlockerIds = new Set(
    nextFindings.filter((f) => f.severity === "blocker").map((f) => f.id),
  );
  const keptPriorIds = new Set(
    nextFindings
      .filter((f) => f.severity === "blocker" && f.prior_id)
      .map((f) => f.prior_id!),
  );
  const unresolvedPriorBlockers = input.priorOpenBlockers.filter(
    (b) =>
      b.severity === "blocker" &&
      !resolvedSet.has(b.id) &&
      !keptBlockerIds.has(b.id) &&
      !keptPriorIds.has(b.id),
  );

  let effectiveFindings: OraclePlanFinding[] = [...nextFindings];
  if (
    downgraded.length > 0 &&
    !effectiveFindings.some((f) => f.severity === "blocker") &&
    unresolvedPriorBlockers.length > 0
  ) {
    const unresolvedIds = new Set(unresolvedPriorBlockers.map((b) => b.id));
    effectiveFindings = effectiveFindings.filter((f) => !unresolvedIds.has(f.id));
    for (const b of unresolvedPriorBlockers) {
      effectiveFindings.push({
        id: b.id,
        severity: "blocker",
        section: b.section,
        claim: `${b.claim} [outstanding prior blocker not listed in resolved_prior_ids]`,
        acceptance_criteria:
          b.acceptanceCriteria ?? "Address the prior blocker in the plan.",
        prior_id: b.id,
      });
    }
  }

  const hasRemainingBlocker = effectiveFindings.some((f) => f.severity === "blocker");
  return {
    conclusion: {
      ...conclusion,
      result: hasRemainingBlocker ? "REVISE" : "APPROVE",
      findings: effectiveFindings,
    },
    downgraded,
    rekeyedIds,
  };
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

export function buildOraclePlanSpec(input: OraclePlanSpecInput): string {
  const round = input.round ?? 1;
  const maxRounds = input.planMaxRounds ?? 2;
  const isReReview = round >= 2;

  const lines: string[] = [
    input.template.trim(),
    "",
    "---",
    "",
    "## Plan Review Task",
    `- case_id: \`${input.caseId}\``,
    `- round: \`${round}\` of \`${maxRounds}\``,
    `- repo: \`${input.repo}\` (branch \`${input.branch}\`)`,
    `- plan_path: \`${input.planPath}\``,
    `- plan_hash: \`${input.planHash}\``,
    `- conclusion_path: \`${input.conclusionPath}\``,
  ];

  if (isReReview) {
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

    if (input.reservedFindingIds && input.reservedFindingIds.length > 0) {
      lines.push(
        "",
        "## Reserved Finding IDs (Do Not Reuse for New Findings)",
        `These IDs already exist on this plan case: ${input.reservedFindingIds.map((id) => `\`${id}\``).join(", ")}. Pick a fresh ID (e.g., \`P10\`, \`P11\`) for any brand-new finding.`,
      );
    }

    if (input.priorFindings && input.priorFindings.length > 0) {
      lines.push("", "## Prior Round Open Blockers (Verify Each Item)");
      for (const f of input.priorFindings) {
        const sec = f.section ? `\`${f.section}\`` : "plan-wide";
        lines.push(`- [${f.id}] (${f.severity}) ${sec}: ${f.claim}`);
        if (f.acceptanceCriteria && f.acceptanceCriteria.trim().length > 0) {
          lines.push(`  - acceptance_criteria: ${f.acceptanceCriteria.trim()}`);
        }
      }
    }

    if (input.planDiff) {
      lines.push("", "## Changed Plan Sections Since Previous Round");
      if (input.planDiff.changedSectionNames.length === 0) {
        lines.push("- (no section text changes — check author note below)");
      } else {
        for (const name of input.planDiff.changedSectionNames) {
          lines.push(`- \`${name}\``);
        }
      }
      if (input.planDiff.diffMarkdown.trim().length > 0) {
        lines.push(
          "",
          "## Plan Diff Since Previous Round",
          "<<<UNTRUSTED_PLAN_DIFF>>>",
          "```diff",
          input.planDiff.diffMarkdown,
          "```",
          "<<<END_UNTRUSTED_PLAN_DIFF>>>",
        );
      }
    }
  } else {
    lines.push(
      "",
      `Read the full plan document at \`${input.planPath}\` and inspect only directly relevant repository files (read-only).`,
    );
  }

  if (input.authorNote && input.authorNote.trim().length > 0) {
    lines.push(
      "",
      "## Author Response / Trade-off Note",
      "<<<UNTRUSTED_AUTHOR_NOTE>>>",
      input.authorNote.trim(),
      "<<<END_UNTRUSTED_AUTHOR_NOTE>>>",
    );
  }

  if (input.retryErrors && input.retryErrors.length > 0) {
    lines.push("", "## Previous Format Errors (Fix and Re-Write)");
    for (const err of input.retryErrors) lines.push(`- ${err}`);
  }

  lines.push(
    "",
    "## Required Conclusion JSON Format",
    `Write valid JSON to \`${input.conclusionPath}\`:`,
    "```json",
    JSON.stringify(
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
      null,
      2,
    ),
    "```",
    "",
    'Rules: `result` MUST be `"REVISE"` iff at least one finding has `severity: "blocker"`; if only `major`/`minor` or `findings` is empty, `result` MUST be `"APPROVE"`. Every `blocker` MUST provide non-empty `acceptance_criteria`. Copy the exact Markdown heading text into `section` (or `null` if plan-wide).',
  );
  return `${lines.filter((line, idx, arr) => !(line === "" && arr[idx - 1] === "")).join("\n")}\n`;
}

export function formatPlanFindingsForDisplay(
  findings: readonly OraclePlanFinding[],
  options?: {
    readonly softLanded?: boolean;
    readonly legacyPoints?: readonly string[];
  },
): string {
  if (findings.length === 0) {
    const pts = options?.legacyPoints ?? [];
    return pts.length > 0 ? pts.map((p) => `- ${p}`).join("\n") : "";
  }
  const blockers = findings.filter((f) => f.severity === "blocker");
  const nonBlockers = findings.filter((f) => f.severity !== "blocker");
  const sections: string[] = [];

  if (blockers.length > 0) {
    const header = options?.softLanded
      ? "Advisory watchpoints (unresolved at round cap — auto soft-landed; review during coding & forwarded to owlgate review):"
      : "Blockers (address ONLY these before re-running `owlgate oracle plan`):";
    sections.push(
      header,
      ...blockers.map((f) => {
        const sec = f.section ? ` [${f.section}]` : "";
        const criteria =
          f.acceptance_criteria && f.acceptance_criteria.trim().length > 0
            ? `\n    acceptance_criteria: ${f.acceptance_criteria.trim()}`
            : "";
        return `  - [${f.id}] (blocker)${sec}: ${f.claim}${criteria}`;
      }),
    );
  }

  if (nonBlockers.length > 0) {
    const header =
      blockers.length > 0 && !options?.softLanded
        ? "Non-blocking notes (major/minor — DO NOT expand the plan to chase these; keep edits scoped to blockers):"
        : "Non-blocking advisory notes (major/minor — optional reference during implementation):";
    sections.push(
      ...(sections.length > 0 ? [""] : []),
      header,
      ...nonBlockers.map((f) => {
        const sec = f.section ? ` [${f.section}]` : "";
        return `  - [${f.id}] (${f.severity})${sec}: ${f.claim}`;
      }),
    );
  }

  return sections.join("\n");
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

export function buildOracleDecideSpec(input: OracleDecideSpecInput): string {
  const lines: string[] = [
    input.template.trim(),
    "",
    "---",
    "",
    "## L1 Decision Request",
    `- case_id: \`${input.caseId}\``,
    `- conclusion_path: \`${input.conclusionPath}\``,
    "",
    "### Question",
    input.question,
  ];
  if (input.context) {
    lines.push("", "### Context", input.context);
  }
  lines.push("", "### Options");
  for (const opt of input.options) {
    const detail = [opt.label, opt.description].filter(Boolean).join(" — ");
    lines.push(`- \`${opt.id}\`${detail ? `: ${detail}` : ""}`);
  }
  if (input.retryErrors && input.retryErrors.length > 0) {
    lines.push("", "## Previous Format Errors (Fix and Re-Write)");
    for (const err of input.retryErrors) lines.push(`- ${err}`);
  }
  lines.push(
    "",
    "## Required Conclusion JSON Format",
    `Write valid JSON to \`${input.conclusionPath}\`:`,
    "```json",
    JSON.stringify(
      {
        kind: "decide",
        result: "DECIDE | ESCALATE_HUMAN",
        option_id: input.options[0]?.id ?? "opt_a",
        rollback_plan: "Concrete reversible rollback steps (REQUIRED and non-empty when DECIDE)",
      },
      null,
      2,
    ),
    "```",
  );
  return `${lines.join("\n")}\n`;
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

export function buildOracleArbitrateSpec(input: OracleArbitrateSpecInput): string {
  const lines: string[] = [
    input.template.trim(),
    "",
    "---",
    "",
    "## Arbitration Task",
    `- oracle_case_id: \`${input.oracleCaseId}\``,
    `- review_case_id: \`${input.reviewCaseId}\``,
    `- base_sha: \`${input.baseSha ?? "unknown"}\``,
    `- head_sha: \`${input.headSha ?? "unknown"}\``,
    `- conclusion_path: \`${input.conclusionPath}\``,
    "",
    "## Open Findings to Rule On",
  ];

  for (const f of input.findings) {
    const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "general";
    lines.push(`- [${f.id}] (${f.severity}) \`${loc}\`: ${f.claim}`);
    if (f.dispute) {
      lines.push(`  - Author dispute: ${f.dispute}`);
    }
  }

  if (input.diffExcerpt && input.diffExcerpt.trim().length > 0) {
    const trimmed =
      input.diffExcerpt.length > 16_000
        ? `${input.diffExcerpt.slice(0, 16_000)}\n... (truncated; run git diff for full changes)`
        : input.diffExcerpt;
    lines.push(
      "",
      "## Relevant Diff",
      "<<<UNTRUSTED_DIFF>>>",
      "```diff",
      trimmed,
      "```",
      "<<<END_UNTRUSTED_DIFF>>>",
    );
  }

  if (input.retryErrors && input.retryErrors.length > 0) {
    lines.push("", "## Previous Format Errors (Fix and Re-Write)");
    for (const err of input.retryErrors) lines.push(`- ${err}`);
  }

  lines.push(
    "",
    "## Required Conclusion JSON Format",
    `Write valid JSON to \`${input.conclusionPath}\` with a ruling for EVERY finding ID listed above:`,
    "```json",
    JSON.stringify(
      {
        kind: "arbitrate",
        result: "RULED",
        rulings: input.findings.map((f) => ({
          finding_id: f.id,
          ruling: "upheld | overruled",
          reason: "Concise evidence-based reason",
        })),
      },
      null,
      2,
    ),
    "```",
  );
  return `${lines.join("\n")}\n`;
}
