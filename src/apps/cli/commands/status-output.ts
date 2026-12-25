import { formatRiskMatchesInline } from "../../../kernel/risk.js";
import type { StoredRiskDetails } from "../../../kernel/round-outcome.js";
import type { BriefRow, BriefStatus } from "../../../usecases/status/brief.js";
import type { StatusReport } from "../../../usecases/status/status.js";
import { sanitizeTerminalLine } from "../text-format.js";

/** The status as text for a terminal. */
const toText = (lines: readonly string[]): string => `${lines.map(sanitizeTerminalLine).join("\n")}\n`;
const orNone = (lines: readonly string[]): readonly string[] => (lines.length > 0 ? lines : ["  (none)"]);

export function formatStatus({ repo, snapshot: { presence, delegation, paused, projectReports }, reviewers, oracles, worktreeDiff: diff, warnings }: StatusReport): string {
  const { activeLease: lease, route } = delegation;
  return toText([
    `OwlGate status (${repo ?? "all repos"}) | presence=${presence} (${route}) | paused=${paused}`,
    ...(lease ? [`Lease: ${lease.scopeType}${lease.repo ? ` (${lease.repo})` : ""} until ${lease.expiresAt} (${lease.usedDecisions}/${lease.maxDecisions} used)`] : []),
    ...(diff ? [`Worktree diff: ${diff.scope} (${diff.files} file(s), +${diff.added}/-${diff.deleted})`] : []), ...(projectReports.length > 0 ? [`Project quality (30d): ${projectReports.length} project(s)`] : []),
    "", `Reviewer (${reviewers.length}):`,
    ...orNone(reviewers.flatMap((r) => [`  - ${r.branch ?? "-"} [${unconfirmed(r) ?? r.status}${r.sameFamily ? ", same-family" : ""}] r${r.round} ${r.model ?? "-"} (${r.caseId})`, ...describeRisk(r.risk)])),
    "", `Oracle (${oracles.length}):`,
    ...orNone(oracles.flatMap((o) => [`  - [${o.kind}] ${o.planPath ?? o.branch ?? o.caseId} -> ${unconfirmed(o) ?? (o.conclusion === "NO_CHANGE" ? "no_change" : o.status)} ${o.model ?? "-"} (${o.caseId})`, ...describeRisk(o.risk)])),
    ...warnings.map((w) => `Warning: ${w}`),
  ]);
}
const unconfirmed = ({ unconfirmedSince }: { readonly unconfirmedSince?: string }): string | null => (unconfirmedSince ? `unconfirmed since ${unconfirmedSince}` : null);
const describeRisk = (risk: StoredRiskDetails | undefined): readonly string[] => (risk?.matches.length ? [`      ${risk.reviewBlocking ? "L2 block" : "L2 warning"}: ${formatRiskMatchesInline(risk.matches)}`] : []);

export function formatBriefStatus({ repo, casesRead, hasMore, totalWorktrees, attentionCount, worktrees }: BriefStatus, showsRepo: boolean, nowMs: number): string {
  return toText([
    `OwlGate · ${repo ?? "all repositories"} · Worktrees needing attention: ${attentionCount}/${totalWorktrees}`,
    `${hasMore ? "Recent" : "Full"} history · ${casesRead} cases${hasMore ? " (older cases omitted, use --limit all)" : ""} · verify HEAD before pushing`,
    ...(worktrees.length > 0 ? worktrees.flatMap((row) => describeRow(row, showsRepo, nowMs)) : [casesRead > 0 ? "No worktrees need attention in this history." : "No recorded cases in this scope."]),
  ]);
}

const MAX_NAME_CHARS = 45;
function describeRow(row: BriefRow, showsRepo: boolean, nowMs: number): readonly string[] {
  const { worktree, branch, caseId, headSha, next, inspect, risk } = row, name = worktree.replace(/\\/g, "/").split("/").at(-1) || worktree, label = `${showsRepo ? `${row.repo} / ` : ""}${name}`, suffix = branch && branch !== name ? ` [${branch}]` : "";
  const task = caseId ? ` · ${row.kind} R${row.round} · ${caseId}${headSha ? ` @${headSha.slice(0, 7)}` : ""}` : "", age = describeAge(nowMs - Date.parse(row.updatedAt)), hint = inspect ? `  ${inspect}` : "";
  return [
    `${row.current ? "*" : " "} ${row.unconfirmedSince ? "UNCONFIRMED" : row.state.toUpperCase().padEnd(9)} ${label}${label.length + suffix.length <= MAX_NAME_CHARS ? suffix : ""}${task}${age ? ` · ${age} ago` : ""}`,
    ...(next ? [`    ${next}${hint}`] : []),
    ...(risk && !risk.reviewBlocking && risk.matches.length > 0 ? [`    High-risk review warning (${risk.tier}): ${formatRiskMatchesInline(risk.matches)}${next ? "" : hint}`] : []),
  ];
}

const AGE_UNITS = [[86_400, "d"], [3600, "h"], [60, "m"], [1, "s"]] as const;
/** Empty for a time that is unknown or not in the past. */
function describeAge(ms: number): string {
  const seconds = Math.floor(ms / 1000), [size, unit] = AGE_UNITS.find(([s]) => seconds >= s) ?? AGE_UNITS[3];
  return seconds >= 0 ? `${Math.floor(seconds / size)}${unit}` : "";
}
