import { Box, Button, Separator, Stack, Text } from "orca";
import { resolvePipelineAttention } from "../../../../kernel/pipeline/attention.js";
import type { PolicyTestView } from "../../views/policy.js";
import { m } from "../../i18n/index.js";
import { normalizeWorktreePath } from "../../worktree-path.js";
import { formatStepAgentModel } from "../format/agents.js";
import { pipelineStateLabel, pipelineStateTone, unconfirmedActivity } from "../format/status.js";
import { Grow, HRow, NoShrink, RelTime, SplitRow, StateIndicator } from "../ui/layout.js";
import type { TimelineContext } from "./context.js";
import { OwnerQuestion } from "./owner-question.js";
import { CopyCommand, PendingDecisions, RiskMatches, ScopeHeader, StaleLine, TotalsGrid } from "./parts.js";
import { StepList } from "./step-list.js";
import { INSET } from "../ui/surfaces.js";

interface Props { readonly t: TimelineContext }

function DiffLine({ t: { locale, snap: { worktreeDiff: diff }, worktree } }: Props) {
  const lo = { locale };
  if (!diff || !worktree.key || normalizeWorktreePath(diff.worktreePath) !== worktree.key) return null;
  if (diff.scope === "clean") return <HRow wrap><Text size="xs" muted>{m.timeline_diff_label({}, lo)}</Text><Text size="xs" muted>{m.timeline_diff_clean({}, lo)}</Text></HRow>;
  return (
    <HRow wrap>
      <Text size="xs" muted>{m.timeline_diff_label({}, lo)}</Text>
      <Text size="xs" muted>{m.timeline_diff_files({ scope: diff.scope === "working" ? m.timeline_diff_working({}, lo) : m.timeline_diff_branch({}, lo), files: diff.files }, lo)}</Text>
      <Text size="xs" weight="semibold" tone="success">{`+${diff.added.toLocaleString("en-US")}`}</Text>
      <Text size="xs" weight="semibold" tone="danger">{`-${diff.deleted.toLocaleString("en-US")}`}</Text>
    </HRow>
  );
}
/** How old the rows of a paired host are. This machine is always read directly. */
function SyncLine({ t: { locale, localePref, hostId, hostLabel, isCurrent, snap: { timelineSyncedAt: syncedAt } } }: Props) {
  if (!isCurrent || hostId === "local") return null;
  const lo = { locale }, seconds = syncedAt ? Math.floor((Date.now() - Date.parse(syncedAt)) / 1000) : NaN;
  return (
    <HRow>
      <Box minWidth={0} shrink><Text size="xs" muted truncate>{hostLabel}</Text></Box>
      <NoShrink>
        {syncedAt && seconds >= 0 ? (
          <HRow>
            <Text size="xs" muted>·</Text>
            <Text size="xs" muted>{m.timeline_last_sync({}, lo)}</Text>
            {seconds > 0 && seconds < 60 ? <Text size="xs" muted>{m.timeline_sync_seconds({ seconds }, lo)}</Text> : <RelTime at={syncedAt} locale={locale} localePref={localePref} />}
          </HRow>
        ) : <Text size="xs" muted>{m.timeline_sync_unknown({}, lo)}</Text>}
      </NoShrink>
    </HRow>
  );
}

/** What a review would do with the changes that are there now, and which rule says so. */
function ReviewPreview({ t: { locale, models, actions, snap: { cliMissing } }, preview }: Props & { readonly preview: PolicyTestView }) {
  const lo = { locale }, { action, ruleIndex, reason, agent, model, riskWarnings = [], riskMatches = [], reviewBlocking } = preview, reviewer = agent && model ? formatStepAgentModel({ agent, model }, models) : "Reviewer";
  const describe = () => {
    if (action === "skip") return m.timeline_empty_preview_skip({}, lo);
    if (action === "human") return m.timeline_empty_preview_human({}, lo);
    return riskWarnings.length > 0 ? m.timeline_empty_preview_review_warn({ reviewer }, lo) : m.timeline_empty_preview_review({ reviewer }, lo);
  };
  return (
    <Box {...INSET}>
      <Text size="xs" weight="medium">{describe()}</Text>
      <SplitRow>
        <Grow><Text size="xs" muted truncate>{[ruleIndex != null ? m.timeline_rule_index({ index: ruleIndex }, lo) : "", reason].filter(Boolean).join(" · ")}</Text></Grow>
        {cliMissing ? null : <NoShrink><Button variant="ghost" size="xs" onPress={actions.openPolicySettings}>{m.timeline_empty_open_policy({}, lo)}</Button></NoShrink>}
      </SplitRow>
      <RiskMatches matches={riskMatches} isBlocking={Boolean(reviewBlocking || action === "human")} locale={locale} />
    </Box>
  );
}
/** Tells how to begin while the worktree has no steps. One command only, so there is nothing to choose. */
function EmptyWorktree({ t }: Props) {
  const { locale, hostId, hostLabel, emptyPreview, isCurrent, snap: { paused } } = t, lo = { locale };
  return (
    <Stack gap="sm">
      <Text size="sm" weight="semibold">{m.timeline_empty_title({}, lo)}</Text>
      {isCurrent && paused ? <Text size="xs" muted>{m.timeline_empty_paused({}, lo)}</Text> : null}
      {isCurrent && !paused ? (
        <Stack gap="xs">
          <Text size="xs" muted>{m.timeline_empty_how({}, lo)}</Text>
          <HRow wrap>
            {hostId !== "local" ? <Text size="xs" muted>{m.timeline_why_remote_label({ host: hostLabel }, lo)}</Text> : null}
            <CopyCommand t={t} command="owlgate review" />
          </HRow>
        </Stack>
      ) : null}
      {emptyPreview?.ok ? <ReviewPreview t={t} preview={emptyPreview} /> : null}
    </Stack>
  );
}

export function WorktreeScope({ t }: Props) {
  const { locale, isCurrent, worktree: { name, branch, pipeline }, pendingDecisions } = t, shown = pipeline && pipeline.steps.length > 0 ? pipeline : null, steps = shown?.steps ?? [], cases = new Set(steps.map(({ caseId }) => caseId));
  const waiting = shown ? resolvePipelineAttention(shown)?.step : undefined, asked = waiting?.ownerQuestion ? { step: waiting, question: waiting.ownerQuestion } : null;
  const state = shown ? <StateIndicator running={isCurrent && shown.state === "running" && !unconfirmedActivity(steps)} tone={pipelineStateTone(shown.state, steps[0])} label={pipelineStateLabel(shown.state, steps[0], locale, steps)} pillForDanger /> : <Text size="xs" muted>{m.status_idle({}, { locale })}</Text>;
  return (
    <Stack gap="sm">
      <Stack gap="sm">
        <ScopeHeader title={name} subtitle={branch} right={state} />
        {asked ? <OwnerQuestion t={t} {...asked} /> : null}
        {shown ? <TotalsGrid totals={shown.totals} state={shown.state} findings={shown.findings} steps={steps} locale={locale} /> : null}
        <DiffLine t={t} /><SyncLine t={t} /><StaleLine t={t} />
      </Stack>
      <Separator />
      <PendingDecisions t={t} items={pendingDecisions.filter(({ caseId }) => cases.has(caseId))} />
      {shown ? <StepList t={t} pipeline={shown} askedKey={asked?.step.key} /> : <EmptyWorktree t={t} />}
    </Stack>
  );
}
