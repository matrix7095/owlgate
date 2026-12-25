import { Box, Collapsible, List, ListItem, Row, Separator, Stack, Text, type OrcaNode } from "orca";
import { classifyPipelineAttention, needsAttention, resolvePipelineAttention } from "../../../../kernel/pipeline/attention.js";
import { type WorktreePipelineView } from "../../../../kernel/pipeline/types.js";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { computeTodayTotals, formatStepLabel, formatWorktreeBriefSummary, pipelineStateTone } from "../format/status.js";
import { worktreeLeafLabel } from "../format/values.js";
import { Grow, HRow, NoShrink, RelTime, SplitRow } from "../ui/layout.js";
import type { TimelineContext } from "./context.js";
import { AttentionFilter, countStates, HeadlineBadge, PendingDecisions, ScopeHeader, StaleLine, TotalsGrid, type StateCounts } from "./parts.js";
import { ProjectIndex } from "./scope.js";

function StateCountLine({ counts: { human, error, running, blocked, pass, skipped }, locale }: { readonly counts: StateCounts; readonly locale: SupportedLocale }) {
  const lo = { locale }, texts: OrcaNode[] = [];
  // The badge above shows the errors, unless something waits for the owner.
  if (human > 0 && error > 0) texts.push(<Text key="error" size="xs" muted>{m.timeline_count_error({ count: error }, lo)}</Text>);
  if (running > 0) texts.push(<Text key="running" size="xs" muted>{m.timeline_count_running({ count: running }, lo)}</Text>);
  if (blocked > 0) texts.push(<Text key="blocked" size="xs" muted>{m.timeline_count_blocked({ count: blocked }, lo)}</Text>);
  if (pass > 0) texts.push(<Text key="pass" size="xs" weight="medium" tone="success">{m.timeline_count_passed({ count: pass }, lo)}</Text>);
  if (skipped > 0) texts.push(<Text key="skipped" size="xs" weight="medium" tone="warning">{m.status_skipped({}, lo)}</Text>);
  return texts.length === 0 ? null : <Row gap="xs" wrap>{texts.flatMap((text, index) => (index > 0 ? [<Text key={`sep-${index * 2 - 1}`} size="xs" muted>·</Text>, text] : [text]))}</Row>;
}
function summarize(items: readonly WorktreePipelineView[], locale: SupportedLocale): string {
  const lo = { locale }, { human, error, unconfirmed, running, blocked, pass, skipped, stopped } = countStates(items), isQuiet = running + human + error + blocked === 0;
  const isOnly = (count: number) => isQuiet && count > 0 && count === items.length;
  const whole = isOnly(pass) ? m.timeline_all_pass({}, lo) : isOnly(stopped) ? m.status_not_worth({}, lo) : isQuiet && unconfirmed + pass === 0 && skipped > 0 ? m.status_skipped({}, lo) : "";
  return [
    String(items.length), running > 0 ? m.timeline_count_running({ count: running }, lo) : "", unconfirmed > 0 ? m.status_unconfirmed({}, lo) : "", human > 0 ? m.timeline_count_human({ count: human }, lo) : "",
    error > 0 ? m.timeline_count_error({ count: error }, lo) : "", blocked > 0 ? m.timeline_count_blocked({ count: blocked }, lo) : "", whole,
  ].filter(Boolean).join(" · ");
}
const BriefRow = ({ t: { locale, localePref, actions }, pipeline }: { readonly t: TimelineContext; readonly pipeline: WorktreePipelineView }) => (
  <ListItem onPress={() => actions.selectWorktree(pipeline.worktreePath)}>
    <HRow gap="sm">
      <Text size="xs" tone={pipelineStateTone(pipeline.state, pipeline.steps[0])}>●</Text>
      <Box maxWidth="45%" minWidth={0} shrink><Text size="xs" weight="medium" truncate>{worktreeLeafLabel(pipeline.worktreePath)}</Text></Box>
      <Grow><Text size="xs" muted truncate>{formatWorktreeBriefSummary(pipeline, locale)}</Text></Grow>
      <NoShrink><RelTime at={pipeline.updatedAt} locale={locale} localePref={localePref} /></NoShrink>
    </HRow>
  </ListItem>
);
/** What stands still until the owner acts. It is often the oldest, so in the list below it would be the last. */
function WaitingForOwner({ t: { locale, localePref, actions }, items, projects }: { readonly t: TimelineContext; readonly items: readonly WorktreePipelineView[]; readonly projects: ProjectIndex }) {
  const lo = { locale }, title = m.timeline_waiting_title({}, lo);
  if (items.length === 0) return null;
  return (
    <Stack gap="xs">
      <Text size="sm" weight="semibold">{title}</Text>
      <List label={title}>
        {items.map((pipeline) => {
          const { worktreePath, updatedAt } = pipeline, step = resolvePipelineAttention(pipeline)?.step;
          return (
            <ListItem key={worktreePath} onPress={() => actions.selectWorktree(worktreePath)}>
              <SplitRow>
                <Grow>
                  <HRow gap="sm">
                    <Text size="xs" tone="danger">●</Text>
                    <Box maxWidth="55%" minWidth={0} shrink><Text size="sm" weight="medium" truncate>{worktreeLeafLabel(worktreePath)}</Text></Box>
                    <Grow><Text size="xs" muted truncate>{projects.projectOf(pipeline).name}</Text></Grow>
                  </HRow>
                </Grow>
                <NoShrink><RelTime at={updatedAt} locale={locale} localePref={localePref} /></NoShrink>
              </SplitRow>
              <Text size="xs" muted truncate>{step?.summary ? `${formatStepLabel(step, locale)} · ${step.summary}` : formatWorktreeBriefSummary(pipeline, locale)}</Text>
            </ListItem>
          );
        })}
      </List>
      <Separator />
    </Stack>
  );
}

export function HostScope({ t }: { readonly t: TimelineContext }) {
  const { locale, snap, hostLabel, attentionOnly, pendingDecisions } = t, lo = { locale }, pipelines = snap.pipelines ?? [], newestOf = (items: readonly WorktreePipelineView[]) => Math.max(0, ...items.map(({ updatedAt }) => Date.parse(updatedAt || "0") || 0));
  const projects = new ProjectIndex(snap, locale), waiting = pipelines.filter((pipeline) => classifyPipelineAttention(pipeline) === "human").sort((a, b) => newestOf([b]) - newestOf([a]));
  const groups = [...projects.groups().values()].sort((a, b) => newestOf(b.items) - newestOf(a.items) || a.name.localeCompare(b.name));
  const shown = attentionOnly ? groups.map((group) => ({ ...group, items: group.items.filter(needsAttention) })).filter(({ items }) => items.length > 0) : groups;
  return (
    <Stack gap="sm">
      <Stack gap="sm">
        <ScopeHeader title={hostLabel} subtitle={m.timeline_host_subtitle({ projects: groups.length, worktrees: pipelines.length }, lo)} right={<HeadlineBadge t={t} items={pipelines} />} />
        <TotalsGrid totals={computeTodayTotals(pipelines)} locale={locale} />
        <StaleLine t={t} />
      </Stack>
      <StateCountLine counts={countStates(pipelines)} locale={locale} />
      {pendingDecisions.length === 0 ? <Separator /> : <PendingDecisions t={t} items={pendingDecisions} hasSeparatorBefore />}
      <WaitingForOwner t={t} items={waiting} projects={projects} />
      <AttentionFilter t={t} items={pipelines} />
      {shown.length === 0 ? <Text size="xs" muted>{attentionOnly ? m.timeline_filter_empty({}, lo) : m.timeline_host_empty({}, lo)}</Text> : (
        <Stack gap="xs">
          {shown.map(({ key, name, items }, index) => (
            // The filter opens every group, and `defaultOpen` counts only for a new key.
            <Collapsible key={attentionOnly ? `focus-${key}` : key} title={name} description={summarize(items, locale)} defaultOpen={attentionOnly || index < 2}>
              <List label={m.timeline_list_project_aria({ name }, lo)}>{items.map((pipeline) => <BriefRow key={pipeline.worktreePath} t={t} pipeline={pipeline} />)}</List>
            </Collapsible>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
