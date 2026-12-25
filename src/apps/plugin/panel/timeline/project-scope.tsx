import { Badge, Box, List, ListItem, Separator, Stack, Text } from "orca";
import { needsAttention } from "../../../../kernel/pipeline/attention.js";
import { type PipelineStepView, type WorktreePipelineView } from "../../../../kernel/pipeline/types.js";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { normalizeWorktreePath } from "../../worktree-path.js";
import { computeTodayTotals, formatCompactStepPill, formatTotalsInline, pipelineStateLabel, pipelineStateTone, unconfirmedActivity } from "../format/status.js";
import { shortBranchLabel, worktreeLeafLabel } from "../format/values.js";
import { Chip, Grow, HRow, NoShrink, RelTime, SplitRow, StateIndicator } from "../ui/layout.js";
import type { TimelineContext } from "./context.js";
import { AttentionFilter, HeadlineBadge, PendingDecisions, ScopeHeader, StaleLine, TotalsGrid } from "./parts.js";
import { ProjectReport } from "./project-report.js";
import { ProjectIndex } from "./scope.js";

function StepPill({ step, locale, saidState }: { readonly step: PipelineStepView; readonly locale: SupportedLocale; readonly saidState?: string | undefined }) {
  const { label, tone } = formatCompactStepPill(step, locale, saidState);
  if (tone === "neutral") return <Chip background="card" pill label={label} />;
  return tone === "success" ? <Text size="xs" weight="medium" tone="success">{label}</Text> : <Badge tone={tone}>{label}</Badge>;
}
function WorktreeRow({ t: { locale, localePref, isCurrent, worktree, actions }, pipeline }: { readonly t: TimelineContext; readonly pipeline: WorktreePipelineView }) {
  const lo = { locale }, { worktreePath, state, steps, findings, totals, updatedAt } = pipeline, isShown = Boolean(worktree.key) && normalizeWorktreePath(worktreePath) === worktree.key, tone = pipelineStateTone(state, steps[0]), stateText = pipelineStateLabel(state, steps[0], locale, steps), branch = shortBranchLabel(pipeline.branch);
  return (
    <ListItem current={isShown} onPress={() => actions.selectWorktree(worktreePath)}>
      <Stack gap="xs">
        <SplitRow>
          <Grow>
            <HRow gap="sm">
              <Text size="xs" tone={tone}>●</Text>
              <Box maxWidth="55%" minWidth={0} shrink><Text size="sm" weight="semibold" truncate>{worktreeLeafLabel(worktreePath)}</Text></Box>
              {isShown ? <Badge tone="accent">{m.common_current({}, lo)}</Badge> : null}
              {branch ? <Grow><Text size="xs" muted truncate>{branch}</Text></Grow> : null}
            </HRow>
          </Grow>
          <NoShrink><RelTime at={updatedAt} locale={locale} localePref={localePref} /></NoShrink>
        </SplitRow>
        <HRow wrap>
          <StateIndicator running={isCurrent && state === "running" && !unconfirmedActivity(steps)} tone={tone} label={stateText} pillForDanger />
          {steps.length > 0 ? <Text size="xs" muted>·</Text> : null}
          {steps.slice(0, 4).map((step, index) => <StepPill key={index} step={step} locale={locale} saidState={index === 0 ? stateText : undefined} />)}
        </HRow>
        <Text size="xs" muted truncate>{steps.length === 0 ? m.status_idle({}, lo) : formatTotalsInline(totals, findings, steps, locale)}</Text>
      </Stack>
    </ListItem>
  );
}

export function ProjectScope({ t }: { readonly t: TimelineContext }) {
  const { locale, snap, worktree, activeWt, hostLabel, attentionOnly, pendingDecisions } = t, lo = { locale }, index = new ProjectIndex(snap, locale), project = index.shown(worktree, activeWt, hostLabel), { name, items } = project;
  const report = index.reportOf(project, worktree), shown = attentionOnly ? items.filter(needsAttention) : items, cases = new Set(items.flatMap(({ steps }) => steps.map(({ caseId }) => caseId)));
  return (
    <Stack gap="sm">
      <Stack gap="sm">
        <ScopeHeader title={name} subtitle={m.timeline_project_subtitle({ count: items.length }, lo)} right={<HeadlineBadge t={t} items={items} />} />
        <TotalsGrid totals={computeTodayTotals(items)} locale={locale} />
        <StaleLine t={t} />
      </Stack>
      <Separator />
      <PendingDecisions t={t} items={pendingDecisions.filter(({ caseId }) => cases.has(caseId))} />
      <AttentionFilter t={t} items={items} />
      {shown.length === 0
        ? <Text size="xs" muted>{attentionOnly ? m.timeline_filter_empty({}, lo) : m.timeline_project_empty({}, lo)}</Text>
        : <List label={m.timeline_list_project_aria({ name }, lo)}>{shown.map((pipeline) => <WorktreeRow key={pipeline.worktreePath} t={t} pipeline={pipeline} />)}</List>}
      {report && report.reviewedCases > 0 ? <><Separator /><ProjectReport t={t} report={report} /></> : null}
    </Stack>
  );
}
