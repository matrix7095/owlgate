import { atom, Box, CodeView, plugin, read, Select, set, Stack, Switch, Text } from "orca";
import { redactSecrets } from "../diagnostics.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import {
  roundPreview, snapshotRounds, summarizeRounds, type DiagnosticRound, type Period, type TraceResult,
} from "../review-diagnostics.js";
import type { V1PanelSnapshot } from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";
import { formatDurationCompact, worktreeLeafLabel } from "./format.js";
import { Btn, GhostIcon, Grow, HRow, Muted, SplitRow } from "./primitives.js";
import { resolveTimelineScope, type ActiveWorktreeSummary, type TimelineScope } from "./timeline.js";

interface Session {
  host: string;
  now: number;
  period: Period;
  rows: DiagnosticRound[] | null;
  loading: boolean;
}
interface View {
  list?: boolean;
  preview?: boolean;
  row?: DiagnosticRound;
  trace?: TraceResult;
  page?: number;
  excerpt?: number;
  confirmed?: boolean;
}

// Ephemeral only. The generation also protects A -> B -> A navigation.
const session = atom<Session | null>(null);
const detail = atom<View>({});
let loadId = 0, detailId = 0;
export function resetReviewDetail(next: View = {}) {
  ++detailId;
  set(detail, next);
}
export function closeReviewDrawer() {
  ++loadId;
  resetReviewDetail();
  set(session, null);
}
export const drawerHost = () => read(session)?.host;
export async function toggleReviewDrawer(host: string) {
  const closing = drawerHost() === host;
  closeReviewDrawer();
  if (closing) return;
  const id = loadId, local = host === "local";
  set(session, { host, now: Date.now(), period: "day", rows: null, loading: local });
  if (!local) return;
  const rows = await plugin.request<DiagnosticRound[] | null>("reviewDiagnostics.list", { hostId: host }, { timeoutMs: 10_000 }).catch(() => null);
  const cur = read(session);
  if (id === loadId && cur) set(session, { ...cur, rows: Array.isArray(rows) ? rows : null, loading: false });
}

async function showRound(row: DiagnosticRound, excerpts: boolean, page: number) {
  resetReviewDetail({ row, page });
  const id = detailId, hostId = drawerHost();
  const fallback: TraceResult = { events: [], reason: "unavailable" };
  const trace = hostId === "local" ? await plugin.request<TraceResult>("reviewDiagnostics.trace", {
    hostId, path: row.path, caseId: row.caseId, round: row.round, startedAt: row.startedAt, excerpts,
  }, { timeoutMs: 10_000 }).catch(() => fallback) : fallback;
  if (id === detailId) set(detail, { row, page, trace: trace ?? fallback });
}

export function ReviewDrawer({ snap, scope, hostLabel, activeWt, selected, locale, primary, onCopy }: {
  snap: V1PanelSnapshot; scope: TimelineScope; hostLabel: string; activeWt: ActiveWorktreeSummary | null;
  selected: string | null; locale: SupportedLocale; primary: boolean; onCopy: (text: string) => void;
}) {
  const state = read(session), view = read(detail), o = { locale };
  if (!state || state.host !== snap.hostId) return null;
  const { period, now } = state;
  const limited = state.host !== "local";
  const target = resolveTimelineScope(snap, snap.hostId, hostLabel, activeWt, selected, locale);
  const project = scope === "project" ? target.groupByProject() : null;
  const paths = new Set(project?.projectPipelines.map((p) => normalizeWorktreePath(p.worktreePath)) ?? [target.targetNorm]);
  const name = scope === "host" ? hostLabel : project?.currentProjectInfo.name ?? target.displayWtName;
  const from = limited ? snap.pipelines.flatMap((p) => snapshotRounds(p.worktreePath, p.steps)) : state.rows;
  const { rows, summary } = summarizeRounds((from ?? []).filter((r) => scope === "host" || paths.has(normalizeWorktreePath(r.path))), scope, period, now, limited);
  const badScope = !from || (scope !== "host" && !target.targetNorm);
  const page = view.page ?? 0, offset = page * 5;
  const row = view.row && rows.find((r) => r.caseId === view.row!.caseId && r.round === view.row!.round && r.path === view.row!.path && r.startedAt === view.row!.startedAt);
  const { trace, excerpt } = view;
  const loading = <Muted>{m.review_diag_loading({}, o)}</Muted>;
  const back = (to: View) => <Btn v="outline" onPress={() => resetReviewDetail(to)}>{m.review_diag_back({}, o)}</Btn>;
  const copy = (label: string, data: string, disabled = false) => {
    const generation = detailId;
    return <Btn v={primary ? "solid" : "outline"} tone={primary ? "accent" : "neutral"} disabled={disabled}
      onPress={() => { if (generation === detailId && drawerHost() === snap.hostId) onCopy(data); }}>{label}</Btn>;
  };
  const code = (data: string) => <CodeView code={data} language="json" maxHeight="sm" wrap />;
  const title = (r: DiagnosticRound) => m.review_diag_round({ round: String(r.round), agent: r.agent, time: formatDurationCompact(r.durationMs) }, o);

  function body() {
    if (state!.loading) return loading;
    if (badScope) return <Muted>{m.review_diag_unknown({}, o)}</Muted>;
    if (!rows.length) return <Muted>{m.review_diag_empty({}, o)}</Muted>;
    if (row) {
      const json = trace ? redactSecrets(roundPreview(row, trace, excerpt)) : "";
      return <Stack gap="xs">
        <SplitRow><Grow><Muted truncate>{title(row)}</Muted></Grow>{back({ list: true, page })}</SplitRow>
        {!trace ? loading : <>
          <Muted>{trace.reason === "partial" ? m.review_diag_partial({ count: String(trace.events.length) }, o)
            : trace.reason === "limit" ? m.review_diag_limit({}, o) : trace.reason === "ambiguous" ? m.review_diag_ambiguous({}, o)
            : trace.reason === "unsupported" ? m.review_diag_unsupported({}, o) : m.review_diag_unavailable({}, o)}</Muted>
          {trace.excerpts?.length ? <Select label={m.review_diag_deep({}, o)} value={String(excerpt ?? -1)}
            options={[{ value: "-1", label: m.review_diag_trace({}, o) }, ...trace.excerpts.map((e, i) => ({ value: String(i), label: m.review_diag_event({ number: String(e.event) }, o) }))]}
            onChange={(value) => resetReviewDetail({ row, trace, page, ...(value !== "-1" ? { excerpt: Number(value) } : {}) })} /> : null}
          {code(json)}
          {excerpt !== undefined ? <Switch label={m.review_diag_check({}, o)} checked={!!view.confirmed} onChange={(confirmed) => resetReviewDetail({ ...view, confirmed })} /> : null}
          {trace.excerpts?.length === 0 ? <Muted>{m.review_diag_none({}, o)}</Muted> : null}
          <HRow wrap>
            {copy(excerpt !== undefined ? m.review_diag_excerpt({}, o) : trace.events.length ? m.review_diag_trace({}, o) : m.review_diag_basic({}, o), json, excerpt !== undefined && !view.confirmed)}
            {trace.events.some((e) => e.kind === "result") && !trace.excerpts ? <Btn onPress={() => void showRound(row, true, page)}>{m.review_diag_deep({}, o)}</Btn> : null}
          </HRow>
        </>}
      </Stack>;
    }
    if (view.list) return <Stack gap="xs">
      <HRow wrap>{back({})}
        {page > 0 ? <Btn onPress={() => resetReviewDetail({ list: true, page: page - 1 })}>{m.review_diag_prev({}, o)}</Btn> : null}
        {offset + 5 < rows.length ? <Btn onPress={() => resetReviewDetail({ list: true, page: page + 1 })}>{m.review_diag_more({}, o)}</Btn> : null}
      </HRow>
      {rows.slice(offset, offset + 5).map((r) => <Stack key={JSON.stringify([r.caseId, r.round])} gap="none">
        <Muted truncate>{worktreeLeafLabel(r.path)} · {r.startedAt}</Muted>
        <Btn onPress={() => void showRound(r, false, page)}>{title(r)}</Btn>
      </Stack>)}
    </Stack>;
    const json = redactSecrets(JSON.stringify(summary));
    const label = scope === "worktree" ? m.review_diag_worktree({}, o) : scope === "project" ? m.review_diag_project({}, o) : m.review_diag_host({}, o);
    return <Stack gap="xs">
      <Text size="sm">{m.review_diag_summary({ total: String(summary.rounds), valid: String(summary.verdicts) }, o)}</Text>
      <Muted>{m.review_diag_time({ count: String(summary.timed), time: formatDurationCompact(summary.medianMs) }, o)}</Muted>
      {view.preview ? code(json) : <Muted>{m.review_diag_noText({}, o)}</Muted>}
      <HRow wrap>{copy(label, json)}
        {view.preview ? back({}) : <Btn onPress={() => resetReviewDetail({ preview: true })}>{m.review_diag_preview({}, o)}</Btn>}
        <Btn onPress={() => resetReviewDetail({ list: true })}>{m.review_diag_list({ count: String(rows.length) }, o)}</Btn>
      </HRow>
    </Stack>;
  }
  return <Box direction="column" gap="xs" padding="sm" radius="md" background="card" border maxHeight={280} scroll="y">
    <SplitRow><Text size="xs" weight="semibold">{m.review_diag_title({}, o)}</Text>
      <GhostIcon icon="close" label={m.common_close({}, o)} onPress={closeReviewDrawer} /></SplitRow>
    <SplitRow><Grow><Muted truncate>{name}</Muted></Grow>
      <Select label={m.review_diag_period({}, o)} labelHidden value={period} options={[
        { value: "today", label: m.review_diag_today({}, o) }, { value: "day", label: m.review_diag_day({}, o) }, { value: "week", label: m.review_diag_week({}, o) },
      ]} onChange={(value) => {
        resetReviewDetail();
        set(session, { ...state, period: value === "week" || value === "today" ? value : "day" });
      }} />
    </SplitRow>
    {limited ? <Muted>{m.review_diag_remote({}, o)}</Muted> : null}
    {body()}
  </Box>;
}
