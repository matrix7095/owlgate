import { Box, CodeView, type OrcaNode, read, Select, set, Stack, Switch, Text } from "orca";
import { redactSecrets } from "../diagnostics.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import { type DiagnosticRound, roundPreview, snapshotRounds, summarizeRounds, type TraceResult } from "../review-diagnostics.js";
import type { V1PanelSnapshot } from "../views/snapshot.js";
import { normalizeWorktreePath } from "../worktree-path.js";
import { copyText } from "./flow/navigation.js";
import { closeReviewDrawer, drawerHost, type DrawerPage, drawerPageAtom, drawerPageId, type DrawerSession, drawerSessionAtom, showDrawerPage, showRound } from "./flow/review-drawer.js";
import { formatDurationCompact, formatSyncTime, worktreeLeafLabel } from "./format/values.js";
import { type ActiveWorktreeSummary, locateWorktree, ProjectIndex, type TimelineScope } from "./timeline/scope.js";
import { Btn, GhostIcon, Grow, HRow, Muted, SplitRow } from "./ui/layout.js";

interface DrawerProps { readonly snap: V1PanelSnapshot; readonly scope: TimelineScope; readonly hostLabel: string; readonly activeWt: ActiveWorktreeSummary | null; readonly selected: string | null; readonly locale: SupportedLocale; /** Nothing else has the accent color. */ readonly canAccent: boolean }
interface Content { readonly body: OrcaNode; readonly actions?: OrcaNode }
interface PageProps { readonly page: DrawerPage; readonly locale: SupportedLocale; readonly rows: readonly DiagnosticRound[]; readonly copy: (label: string, data: string, disabled?: boolean) => OrcaNode }
const ROWS_PER_PAGE = 5;
const isSameRound = (a: DiagnosticRound, b: DiagnosticRound): boolean => a.caseId === b.caseId && a.round === b.round && a.path === b.path && a.startedAt === b.startedAt;
const titleOf = ({ round, agent, durationMs }: DiagnosticRound, locale: SupportedLocale): string => m.review_diag_round({ round: String(round), agent, time: formatDurationCompact(durationMs) }, { locale });
const Code = ({ text }: { readonly text: string }) => <CodeView code={text} language="json" maxHeight="sm" wrap />;
const Back = ({ to, locale }: { readonly to: DrawerPage; readonly locale: SupportedLocale }) => <Btn v="outline" onPress={() => showDrawerPage(to)}>{m.review_diag_back({}, { locale })}</Btn>;

function traceNote({ reason, events }: TraceResult, locale: SupportedLocale): string {
  if (reason === "partial") return m.review_diag_partial({ count: String(events.length) }, { locale });
  const message = reason === "limit" ? m.review_diag_limit : reason === "ambiguous" ? m.review_diag_ambiguous : reason === "unsupported" ? m.review_diag_unsupported : m.review_diag_unavailable;
  return message({}, { locale });
}
/** One round. The owner has to look at an excerpt before it can be copied, because it can contain private text. */
function roundPage(row: DiagnosticRound, { page: view, locale, copy }: PageProps): Content {
  const lo = { locale }, { trace, excerpt, confirmed = false, page = 0 } = view, head = <Muted truncate>{titleOf(row, locale)}</Muted>, back = <Back to={{ list: true, page }} locale={locale} />;
  if (!trace) return { body: <Stack gap="xs">{head}<Muted>{m.review_diag_loading({}, lo)}</Muted></Stack>, actions: back };
  const { events, excerpts } = trace, json = redactSecrets(roundPreview(row, trace, excerpt)), isExcerpt = excerpt !== undefined, label = isExcerpt ? m.review_diag_excerpt : events.length > 0 ? m.review_diag_trace : m.review_diag_basic;
  const options = [{ value: "-1", label: m.review_diag_trace({}, lo) }, ...(excerpts ?? []).map(({ event }, index) => ({ value: String(index), label: m.review_diag_event({ number: String(event) }, lo) }))];
  const body = (
    <Stack gap="xs">
      {head}
      <Muted>{traceNote(trace, locale)}</Muted>
      {excerpts?.length ? <Select label={m.review_diag_deep({}, lo)} value={String(excerpt ?? -1)} options={options} onChange={(value) => showDrawerPage({ row, trace, page, ...(value !== "-1" ? { excerpt: Number(value) } : {}) })} /> : null}
      <Code text={json} />
      {isExcerpt ? <Switch label={m.review_diag_check({}, lo)} checked={confirmed} onChange={(checked) => showDrawerPage({ ...view, confirmed: checked })} /> : null}
      {excerpts?.length === 0 ? <Muted>{m.review_diag_none({}, lo)}</Muted> : null}
    </Stack>
  );
  const deeper = events.some(({ kind }) => kind === "result") && !excerpts ? <Btn onPress={() => void showRound(row, true, page)}>{m.review_diag_deep({}, lo)}</Btn> : null;
  return { body, actions: <>{back}{copy(label({}, lo), json, isExcerpt && !confirmed)}{deeper}</> };
}
function listPage({ page: { page = 0 }, locale, rows }: PageProps): Content {
  const lo = { locale }, first = page * ROWS_PER_PAGE, next = first + ROWS_PER_PAGE;
  return {
    body: <Stack gap="xs">{rows.slice(first, next).map((row) => <Stack key={JSON.stringify([row.caseId, row.round])} gap="none"><Muted truncate>{worktreeLeafLabel(row.path)} · {formatSyncTime(row.startedAt, locale)}</Muted><Btn onPress={() => void showRound(row, false, page)}>{titleOf(row, locale)}</Btn></Stack>)}</Stack>,
    actions: (
      <>
        <Back to={{}} locale={locale} />
        {page > 0 ? <Btn onPress={() => showDrawerPage({ list: true, page: page - 1 })}>{m.review_diag_prev({}, lo)}</Btn> : null}
        {next < rows.length ? <Btn onPress={() => showDrawerPage({ list: true, page: page + 1 })}>{m.review_diag_more({}, lo)}</Btn> : null}
      </>
    ),
  };
}
const SUMMARY_LABELS = { worktree: m.review_diag_worktree, project: m.review_diag_project, host: m.review_diag_host } as const;
function summaryPage({ page: { preview }, locale, rows, copy }: PageProps, scope: TimelineScope, summary: ReturnType<typeof summarizeRounds>["summary"]): Content {
  const lo = { locale }, { rounds, verdicts, timed, medianMs } = summary, json = redactSecrets(JSON.stringify(summary));
  return {
    body: (
      <Stack gap="xs">
        <Text size="sm">{m.review_diag_summary({ total: String(rounds), valid: String(verdicts) }, lo)}</Text>
        <Muted>{m.review_diag_time({ count: String(timed), time: formatDurationCompact(medianMs) }, lo)}</Muted>
        {preview ? <Code text={json} /> : <Muted>{m.review_diag_noText({}, lo)}</Muted>}
      </Stack>
    ),
    actions: (
      <>
        {copy(SUMMARY_LABELS[scope]({}, lo), json)}
        {preview ? <Back to={{}} locale={locale} /> : <Btn onPress={() => showDrawerPage({ preview: true })}>{m.review_diag_preview({}, lo)}</Btn>}
        <Btn onPress={() => showDrawerPage({ list: true })}>{m.review_diag_list({ count: String(rows.length) }, lo)}</Btn>
      </>
    ),
  };
}

/** The rounds of the scope. Another host only has what its snapshot shows. */
function selectRounds({ snap, scope, hostLabel, activeWt, selected, locale }: DrawerProps, { host, period, now, rows }: DrawerSession) {
  const isLimited = host !== "local", worktree = locateWorktree(snap, snap.hostId, hostLabel, activeWt, selected), index = new ProjectIndex(snap, locale), project = scope === "project" ? index.shown(worktree, activeWt, hostLabel) : null, all = isLimited ? snap.pipelines.flatMap(({ worktreePath, repo, steps }) => snapshotRounds(worktreePath, repo, steps)) : rows;
  const isInScope = ({ path, repo }: DiagnosticRound) => scope === "host" || (project ? index.contains(project, path, repo ?? "") : worktree.key === normalizeWorktreePath(path));
  return { isLimited, name: scope === "host" ? hostLabel : (project?.name ?? worktree.name), isUnknown: !all || (scope !== "host" && !worktree.key), ...summarizeRounds((all ?? []).filter(isInScope), scope, period, now, isLimited) };
}
/** How long the reviews of a scope took, and what they did. The owner can copy it for a bug report. */
export function ReviewDrawer(props: DrawerProps) {
  const { snap, scope, locale, canAccent } = props, lo = { locale }, session = read(drawerSessionAtom), page = read(drawerPageAtom);
  if (!session || session.host !== snap.hostId) return null;
  const { isLimited, name, isUnknown, rows, summary } = selectRounds(props, session), row = page.row && rows.find((candidate) => isSameRound(candidate, page.row!)), pageId = drawerPageId();
  const copy = (label: string, data: string, disabled = false) => (
    <Btn v={canAccent ? "solid" : "outline"} tone={canAccent ? "accent" : "neutral"} disabled={disabled} onPress={() => { if (pageId === drawerPageId() && drawerHost() === snap.hostId) void copyText(data, m.review_diag_copied({}, lo)); }}>{label}</Btn>
  );
  const content = (): Content => {
    const parts = { page, locale, rows, copy };
    if (session.loading) return { body: <Muted>{m.review_diag_loading({}, lo)}</Muted> };
    if (isUnknown) return { body: <Muted>{m.review_diag_unknown({}, lo)}</Muted> };
    if (rows.length === 0) return { body: <Muted>{m.review_diag_empty({}, lo)}</Muted> };
    if (row) return roundPage(row, parts);
    return page.list ? listPage(parts) : summaryPage(parts, scope, summary);
  };
  const { body, actions } = content(), periods = [{ value: "today", label: m.review_diag_today({}, lo) }, { value: "day", label: m.review_diag_day({}, lo) }, { value: "week", label: m.review_diag_week({}, lo) }];
  const choosePeriod = (value: string) => {
    showDrawerPage();
    set(drawerSessionAtom, { ...session, period: value === "week" || value === "today" ? value : "day" });
  };
  return (
    <Box direction="column" gap="xs" padding="sm" radius="md" background="card" border shrink={false} maxHeight={280}>
      <SplitRow><Text size="xs" weight="semibold">{m.review_diag_title({}, lo)}</Text><GhostIcon icon="close" label={m.common_close({}, lo)} onPress={closeReviewDrawer} /></SplitRow>
      <SplitRow><Grow><Muted truncate>{name}</Muted></Grow><Select label={m.review_diag_period({}, lo)} labelHidden value={session.period} options={periods} onChange={choosePeriod} /></SplitRow>
      <Box direction="column" gap="xs" grow minHeight={0} scroll="y">
        {isLimited ? <Muted>{m.review_diag_remote({}, lo)}</Muted> : null}
        {body}
      </Box>
      {actions ? <HRow wrap>{actions}</HRow> : null}
    </Box>
  );
}
