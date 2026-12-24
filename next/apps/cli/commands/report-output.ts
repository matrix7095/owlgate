import type { Report } from "../../../usecases/report/report.js";

/** The report as text for a terminal, one function per part. */
const MAX_WIDTH = 120;
type Lines = readonly string[];
const seconds = (ms: number | null, digits = 1): string => (ms === null ? "unknown" : `${(ms / 1000).toFixed(digits)}s`);
const place = ({ repo, branch }: { readonly repo: string | null; readonly branch: string | null }): string => `${repo ?? "-"} / ${branch ?? "-"}`;

export function formatReport(report: Report, warnings: Lines): string {
  const { scope, since } = report, lines = [
    `OwlGate Report (${scope.mode === "project" ? `${scope.repo}, ` : ""}since ${since})`,
    ...[attentionLines, activityLines, usageLines, reviewLines, oracleLines, rubricLines, decisionLines].flatMap((describe) => describe(report)),
    `- Human attention needed: ${report.humanNeeded.length}`, ...report.humanNeeded.map((h) => `  · Human needed [${h.role}/${h.kind}] ${h.branch ?? h.caseId} (${h.caseId})`), ...warnings.map((w) => `Warning: ${w}`),
  ];
  return `${lines.flatMap((line) => wrapReportLine(line)).join("\n")}\n`;
}

const attentionLines = ({ attention, unconfirmed, supersededErrors: superseded, errorSummary: errors }: Report): Lines => [
  `- Needs attention: ${attention.length} (cases updated and decisions created since cutoff)`, ...attention.map((item) => `  · [${item.status}] ${place(item)} · ${item.next}`),
  ...(unconfirmed.length > 0 ? [`- Unconfirmed Orca activity: ${unconfirmed.length}`, ...unconfirmed.map((item) => `  · ${item.kind} ${item.caseId} · last update ${item.since}`)] : []),
  ...(superseded.length > 0 ? [`- Superseded retry errors: ${errors.superseded} of ${errors.total} total error(s) (${errors.unresolved} still in attention)`] : []),
  ...superseded.map((item) => `  · [error -> ${item.supersededByCaseId} r${item.supersededByRound}] ${place(item)} · ${item.next}`),
];

const activityLines = ({ activity: a }: Report): Lines => [
  `- Rounds started since cutoff: ${a.dispatchedReviewerRounds} dispatched reviewer rounds, ${a.reusedSessions} inferred session reuses, ${a.carriedForward} carried passes, ${a.manualSkips} manual skips, ${a.policySkips} policy skips`,
  `- Recovered reviews: ${a.recoveredReviews} · recorded retries: ${a.retries}`,
  ...a.timings.map((t) => `  · ${t.phase} · ${t.samples > 0 ? `${seconds(t.totalMs / t.samples, 2)} average` : "unknown"} · ${t.samples} timed rounds`),
  ...a.repeatedBlocks.map((b) => `  · ${b.caseId} blocked ${b.blocks} times · now ${b.status}`),
  ...a.models.map((m) => `  · ${m.model} · ${seconds(m.durationMs)} total · ${m.timedRounds}/${m.rounds} timed rounds`),
  ...a.performance.map((g) => [
    `  · ${g.kind} ${g.version} ${g.model}`, `files ${g.files}`, `${g.timedRounds}/${g.rounds} timed`, `median ${seconds(g.medianMs)}`, `P90 ${seconds(g.p90Ms)}`, `${g.interrupted} interrupted`, `${g.recovered} recovered`, `${g.repeatedSnapshot} repeated snapshots`,
    ...(g.kind === "arbitrate" ? [`${g.upheld} upheld / ${g.overruled} overruled`] : []),
  ].join(" · ")),
];

const usageLines = ({ usage }: Report): Lines => (usage ? [
  `- Whole-session estimates for rounds started since cutoff: ${usage.totalTokens ?? "unknown"} tokens · ${usage.sessions} matched sessions · ${usage.matchedPercent === null ? "unknown" : `${usage.matchedPercent}%`} of identified sessions`,
  ...usage.models.map((m) => `  · ${m.model} · ${m.tokens} tokens across ${m.sessions} sessions`),
  `  · Excluded: ${usage.ambiguousModelSessions} sessions with mixed or missing models, ${usage.unmatchedSessions} unmatched sessions, ${usage.unidentifiedRounds} rounds without a session ID`,
] : []);

const reviewLines = ({ reviews: r, skips, quality: q, planCoverage }: Report): Lines => [
  `- Reviewer: ${r.total} total (PASS ${r.passed} / BLOCK ${r.blocked} / skipped ${r.skipped} / tampered ${r.tampered} / same-family ${r.sameFamilyFallbacks})`, ...skips.map((s) => `  · Skipped ${s.branch ?? s.caseId}: ${s.reason}`),
  ...(q.reviewedCases > 0 ? [
    `- Review quality: ${q.firstPassCount}/${q.reviewedCases} first-pass, avg ${q.averageRounds} round(s)${q.medianRoundDurationMs === null ? "" : `, median ${seconds(q.medianRoundDurationMs)}/round`}, ${q.multiRoundBlockers} multi-round blocker(s)`,
    ...q.hotspotFiles.map((f) => `  · hotspot ${f.file}: ${f.casesCount} reviews, ${f.findingsCount} finding(s) (${f.blockerCount} blocker)`),
  ] : []),
  `- Plan coverage: planned ${r.withApprovedPlan} / unplanned ${r.withoutApprovedPlan} (including ${r.unconfirmed} unconfirmed)`,
  ...planCoverage.map((p) => `  · ${p.branch ?? p.caseId}: ${p.planCaseId ? `planned ${p.planCaseId}` : p.unconfirmed ? "unconfirmed" : "unplanned"}`),
];

const oracleLines = ({ oracles, oracleItems }: Report): Lines => [
  `- Oracle: ${oracles.total} total (plans ${oracles.plans} / decisions ${oracles.decisions} / arbitrations ${oracles.arbitrations})`,
  ...oracleItems.filter((o) => o.kind === "plan" && o.softLanded).flatMap((o) => [
    `  · Soft-landed plan ${o.caseId} (${o.target}, round ${o.planMaxRounds === null ? o.round : `${o.round}/${o.planMaxRounds}`}, ${o.advisoryWatchpoints.length} open watchpoint(s))`,
    ...o.advisoryWatchpoints.map((w) => `    - [${w.id}]${w.section ? ` (${w.section})` : ""}: ${w.claim}`),
  ]),
  ...oracleItems.filter((o) => o.result === "NO_CHANGE").map((o) => `  · Stopped plan ${o.caseId} (${o.target}): ${o.summary ?? "no reason recorded"} Look again when: ${o.revisitWhen ?? "not recorded"}`),
];

const rubricLines = ({ rubricStats }: Report): Lines => (rubricStats.length > 0 ? [
  `- Rubric effectiveness: ${rubricStats.length} active rubric(s)`,
  ...rubricStats.toSorted((a, b) => b.overruled - a.overruled || b.total - a.total).map((r) => `  · ${r.rubricId}: ${r.total} finding(s), ${r.overruled} overruled (${Math.round(r.effectiveFalsePositiveRate * 100)}% overruled)`),
] : []);

const decisionLines = ({ delegationDecisions: decisions }: Report): Lines => (decisions.length > 0 ? [
  `- Delegated decisions handoff: ${decisions.length} total (${decisions.filter((d) => d.reviewStatus === "pending").length} pending review)`,
  ...decisions.map((d) => `  · [${d.reviewStatus}] ${d.caseId} (${d.branch ?? d.repo ?? "-"}) chose ${d.optionId ?? "-"} · compensation: ${describeUndo(d.compensation ?? {})}`),
] : []);

function describeUndo({ command, base_sha: baseSha, summary }: Readonly<Record<string, unknown>>): string {
  if (typeof command === "string") return command;
  if (typeof baseSha === "string") return `Attributed commit revert (base ${baseSha.slice(0, 7)} · decision commits only)`;
  return typeof summary === "string" ? summary : "none";
}

/** Breaks a long line after a comma, before a dot, or else at a space. The next line starts below the text of the first. */
export function wrapReportLine(line: string, maxWidth = MAX_WIDTH): Lines {
  const indent = " ".repeat(/^(\s*(?:[-·]\s+)?)/.exec(line)![1]!.length), wrapped: string[] = [];
  let rest = line;
  while (rest.length > maxWidth) {
    const at = findBreak(rest.slice(0, maxWidth + 1), indent.length, maxWidth);
    if (!at) break;
    wrapped.push(rest.slice(0, at.end).trimEnd());
    rest = `${indent}${rest.slice(at.next).trimStart()}`;
  }
  return [...wrapped, rest];
}

function findBreak(text: string, indent: number, maxWidth: number): { readonly end: number; readonly next: number } | null {
  const comma = text.lastIndexOf(", "), dot = text.lastIndexOf(" · "), space = text.lastIndexOf(" "), min = Math.max(indent + 12, Math.floor(maxWidth * 0.4));
  if (Math.max(comma, dot) >= min) return comma >= dot ? { end: comma + 1, next: comma + 2 } : { end: dot, next: dot + 1 };
  return space > indent ? { end: space, next: space + 1 } : null;
}
