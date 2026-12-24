import { resolve } from "node:path";
import type { SqliteV1Store } from "../../../adapters/sqlite/store.js";
import type { CliOutput } from "../../../contracts/index.js";
import { locateReportProject, readReport, REAL_HOST, type ReportHost } from "../../../usecases/report/report.js";
import { readBriefStatus } from "../../../usecases/status/brief.js";
import { readLedger } from "../../../usecases/status/ledger.js";
import { readStatus, type StatusReport } from "../../../usecases/status/status.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { formatReport } from "./report-output.js";
import { formatBriefStatus, formatStatus } from "./status-output.js";

/** `owlgate status` and `owlgate report`. */
interface Shown { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }
/** Replaces what the report asks the system, so that a test can stand for another one. */
export type ReportGitDeps = Partial<ReportHost>;

const STATUS_HELP = "owlgate status --help", DAY_MS = 86_400_000, MAX_DAYS = 3650;

export async function handleV1StatusAsync(args: ParsedArgs, ctx: CliRuntimeContext, cliVersion?: string): Promise<Shown> {
  if (boolFlag(args.flags, "short") || boolFlag(args.flags, "attention")) return showBriefStatus(args, ctx);
  if (args.flags.has("limit")) return errorOutput("status", "INVALID_ARGUMENT", "Use --limit with --short or --attention.", 2, STATUS_HELP);
  return handleV1Status(args, ctx, cliVersion);
}

/** `isForwarded`: another host reads the status from `existingStore`. */
export function handleV1Status(args: ParsedArgs, ctx: CliRuntimeContext, cliVersion?: string, existingStore?: SqliteV1Store, isForwarded = false): Shown {
  const { flags } = args, dir = stringFlag(flags, "repo-root"), [includeAll, includePolicy, compact] = [boolFlag(flags, "all"), boolFlag(flags, "include-policy"), boolFlag(flags, "compact")];
  if (flags.has("repo-root") && !dir?.trim()) return errorOutput("status", "INVALID_REPO_ROOT", "Expected a path after --repo-root.", 2);
  const query = { dir: dir === undefined ? undefined : resolve(ctx.cwd, dir), includeAll, includePolicy, compact, isForwarded, isTextOnly: Boolean(ctx.statusTextOnly && !args.json && !isForwarded && !includePolicy) };
  const run = (store: SqliteV1Store) => readStatus(store, query, ctx), status = existingStore ? run(existingStore) : readLedger(ctx, run);
  if (status.kind === "refused") return errorOutput("status", "INVALID_REPO_ROOT", status.message, 2);
  // Tells a panel on another host that it can keep one connection open for the status.
  const session = compact && includeAll && includePolicy && process.platform !== "win32" ? { panelStatusSession: 1 } : {};
  return { ...okOutput("status", { ...session, ...(cliVersion ? { cliVersion } : {}), ...statusData(status, compact) }, status.warnings), plainText: formatStatus(status) };
}

function statusData({ repo, repoRoot, verifiedOriginRepo, reviewers, oracles, worktreeDiff, snapshot, policies }: StatusReport, compact: boolean): Record<string, unknown> {
  const { snapshotVersion, presence, paused, delegation, worktreeBadge, pipelines, projectReports, rubricsCatalog, rubricsWarnings } = snapshot;
  return {
    snapshotVersion, repo, verifiedOriginRepo, repoRoot, presence, paused, delegation, worktreeBadge, reviewers: compact ? [] : reviewers, oracles: compact ? [] : oracles, pipelines,
    ...(projectReports.length > 0 ? { projectReports } : {}), ...(worktreeDiff ? { worktreeDiff } : {}), ...(policies ? { policy: policies.effective } : {}), ...(policies?.global ? { globalPolicy: policies.global } : {}),
    ...(rubricsCatalog ? { rubricsCatalog } : {}), ...(rubricsWarnings ? { rubricsWarnings } : {}),
  };
}

function showBriefStatus({ flags, positionals, json }: ParsedArgs, ctx: CliRuntimeContext): Shown {
  const refuse = (code: string, message: string) => errorOutput("status", code, message, 2, STATUS_HELP), includeAll = boolFlag(flags, "all"), onlyAttention = boolFlag(flags, "attention");
  if (boolFlag(flags, "compact") || boolFlag(flags, "include-policy") || positionals.length > 1) return refuse("INVALID_ARGUMENT", "Use --short or --attention with only --limit, --all, --repo-root and --json.");
  const limit = readLimit(flags.has("limit") ? stringFlag(flags, "limit") : "100");
  if (limit === null) return refuse("INVALID_ARGUMENT", "Expected a positive integer or all after --limit.");
  const dir = stringFlag(flags, "repo-root")?.trim(), status = flags.has("repo-root") && !dir ? null : readBriefStatus({ dir, includeAll, onlyAttention, limit }, ctx);
  if (!status) return refuse("INVALID_REPO_ROOT", "Select a Git checkout with --repo-root, or use --all for host history.");
  const { repo, casesRead, hasMore, totalWorktrees, attentionCount, worktrees } = status, result = okOutput("status", { repo, view: onlyAttention ? "attention" : "short", casesRead, limit, hasMore, totalWorktrees, attentionCount, worktrees });
  return json ? result : { ...result, plainText: formatBriefStatus(status, includeAll, Date.now()) };
}

/** The ledger reads one case more than the limit, so the limit must leave room for it. */
function readLimit(raw = ""): number | "all" | null {
  const text = raw.trim();
  return text === "all" ? "all" : /^[1-9]\d*$/.test(text) && Number.isSafeInteger(Number(text) + 1) ? Number(text) : null;
}

export function handleV1Report({ flags }: ParsedArgs, ctx: CliRuntimeContext, deps: ReportGitDeps = {}): Shown {
  const refuse = (code: string, message: string) => errorOutput("report", code, message, 2), since = stringFlag(flags, "since"), rawDays = stringFlag(flags, "days"), dir = stringFlag(flags, "repo-root")?.trim();
  if (since && rawDays) return refuse("INVALID_ARGUMENT", "Cannot combine --since and --days.");
  if (rawDays !== undefined && !(/^[1-9]\d*$/.test(rawDays.trim()) && Number(rawDays) <= MAX_DAYS)) return refuse("INVALID_DAYS", `Invalid --days "${rawDays}" (expected integer 1..${MAX_DAYS}).`);
  if (flags.has("repo-root") && !dir) return refuse("INVALID_REPO_ROOT", "Expected a directory path after --repo-root.");
  const isForProject = Boolean(dir) || boolFlag(flags, "project"), target = resolveTarget(ctx.cwd, dir), host = { ...REAL_HOST, ...deps }, project = isForProject ? locateReportProject(target, host) : null;
  if (isForProject && !project) return refuse("INVALID_REPO_ROOT", `Cannot resolve Git repository at "${target}".`);
  const days = rawDays !== undefined ? Number(rawDays) : isForProject && !since ? 30 : null, sinceMs = since ? Date.parse(since) : Date.now() - (days ?? 1) * DAY_MS;
  if (Number.isNaN(sinceMs)) return refuse("INVALID_SINCE", `Invalid --since ISO timestamp: "${since}".`);
  const { report, warnings } = readReport({ sinceMs, days, project, includeUsage: boolFlag(flags, "usage") }, ctx, host);
  return { ...okOutput("report", { ...report }, warnings), plainText: formatReport(report, warnings) };
}

/** A path of Windows is complete as it is, also when this runs on another system. */
const resolveTarget = (cwd: string, dir: string | undefined): string => (!dir ? cwd : /^[A-Za-z]:[\\/]|^\/\/|^\\\\/.test(dir) ? dir : resolve(cwd, dir));
