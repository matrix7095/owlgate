import { Box, Collapsible, List, ListItem, Stack, Text } from "orca";
import { classifyPipelineAttention, needsAttention, resolvePipelineAttention } from "../../../../kernel/pipeline/attention.js";
import { type WorktreePipelineView } from "../../../../kernel/pipeline/types.js";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { computeTodayTotals, formatStepLabel, formatWorktreeBriefSummary, pipelineStateTone } from "../format/status.js";
import { worktreeLeafLabel } from "../format/values.js";
import { Grow, HRow, NoShrink, RelTime, SplitRow } from "../ui/layout.js";
import { LIST_INSET } from "../ui/surfaces.js";
import type { TimelineContext } from "./context.js";
import { AttentionFilter, GroupHeader, groupStates, PendingDecisions, StaleLine, TotalsGrid } from "./parts.js";
import { ProjectIndex } from "./scope.js";

function summarize(items: readonly WorktreePipelineView[], locale: SupportedLocale): string {
  return [items.length, ...groupStates(items, locale).map(({ label }) => label)].join(" · ");
}
const BriefRow = ({ t: { locale, localePref, actions }, pipeline }: { readonly t: TimelineContext; readonly pipeline: WorktreePipelineView }) => (
  <ListItem onPress={() => actions.selectWorktree(pipeline.worktreePath)}>
    <HRow gap="sm">
      <Text size="xs" tone={pipelineStateTone(pipeline.state, pipeline.steps[0])}>●</Text>
      <Box maxWidth="45%" minWidth={0} shrink={false}><Text size="xs" weight="medium" truncate>{worktreeLeafLabel(pipeline.worktreePath)}</Text></Box>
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
    <Box {...LIST_INSET}>
      <Box paddingX="sm"><Text size="sm" weight="semibold">{title}</Text></Box>
      <List label={title}>
        {items.map((pipeline) => {
          const { worktreePath, updatedAt } = pipeline, step = resolvePipelineAttention(pipeline)?.step;
          return (
            <ListItem key={worktreePath} onPress={() => actions.selectWorktree(worktreePath)}>
              <SplitRow>
                <Grow>
                  <HRow gap="sm">
                    <Text size="xs" tone="danger">●</Text>
                    <Box maxWidth="55%" minWidth={0} shrink={false}><Text size="sm" weight="medium" truncate>{worktreeLeafLabel(worktreePath)}</Text></Box>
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
    </Box>
  );
}

export function HostScope({ t }: { readonly t: TimelineContext }) {
  const { locale, snap, attentionOnly, pendingDecisions } = t, lo = { locale }, pipelines = snap.pipelines ?? [], newestOf = (items: readonly WorktreePipelineView[]) => Math.max(0, ...items.map(({ updatedAt }) => Date.parse(updatedAt || "0") || 0));
  const projects = new ProjectIndex(snap, locale), waiting = pipelines.filter((pipeline) => classifyPipelineAttention(pipeline) === "human").sort((a, b) => newestOf([b]) - newestOf([a]));
  const groups = [...projects.groups().values()].sort((a, b) => newestOf(b.items) - newestOf(a.items) || a.name.localeCompare(b.name));
  const shown = attentionOnly ? groups.map((group) => ({ ...group, items: group.items.filter(needsAttention) })).filter(({ items }) => items.length > 0) : groups;
  return (
    <Stack gap="sm">
      <Stack gap="sm">
        <GroupHeader t={t} items={pipelines} title={m.timeline_host_subtitle({ projects: groups.length, worktrees: pipelines.length }, lo)} />
        <TotalsGrid caption={m.timeline_updated_today({}, lo)} totals={computeTodayTotals(pipelines)} locale={locale} />
        <StaleLine t={t} />
      </Stack>
      <PendingDecisions t={t} items={pendingDecisions} />
      {attentionOnly ? null : <WaitingForOwner t={t} items={waiting} projects={projects} />}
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
