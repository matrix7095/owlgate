import { Badge, Box, Button, Code, Row, Separator, Spinner, Stack, Text, type OrcaNode } from "orca";
import type { DelegationDecisionRecord } from "../../../../ports/store.js";
import { classifyPipelineAttention, needsAttention } from "../../../../kernel/pipeline/attention.js";
import { resolveBlockerCounts } from "../../../../kernel/pipeline/blockers.js";
import { type FindingView, type PipelineGroupState, type PipelineStepRiskMatchView, type PipelineStepView, type PipelineTotals, type WorktreePipelineView } from "../../../../kernel/pipeline/types.js";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { parseCompensationSummary } from "../policy/compensation.js";
import { isStopped, unconfirmedActivity } from "../format/status.js";
import { formatDurationCompact, formatTokensCompact } from "../format/values.js";
import { Grow, HRow, NoShrink, RelTime, Segmented, SplitRow, StateIndicator } from "../ui/layout.js";
import { CARD, INSET } from "../ui/surfaces.js";
import type { TimelineContext } from "./context.js";

export const ScopeHeader = ({ title, subtitle, right }: { readonly title: string; readonly subtitle: string; readonly right: OrcaNode }) => (
  <Stack gap="none">
    <SplitRow>
      <Grow><Text size="sm" weight="semibold" truncate>{title}</Text></Grow>
      <NoShrink>{right}</NoShrink>
    </SplitRow>
    {subtitle ? <Text size="xs" muted truncate>{subtitle}</Text> : null}
  </Stack>
);

interface TotalsProps { /** Which worktrees the figures count, when not all of them. */ readonly caption?: string; readonly totals: PipelineTotals; readonly state?: PipelineGroupState; readonly findings?: readonly FindingView[]; readonly steps?: readonly PipelineStepView[]; readonly locale: SupportedLocale }
function IssueCount({ totals, state, findings, steps, locale }: TotalsProps) {
  const lo = { locale }, { open, resolved, blockers, advisories } = resolveBlockerCounts(totals, findings, steps);
  if (open > 0 && resolved > 0) {
    return (
      <HRow wrap>
        <NoShrink><Text size="sm" weight="medium">{m.timeline_totals_issues_left_sep({ count: open }, lo)}</Text></NoShrink>
        <Text size="sm" weight="medium" tone="success">{m.timeline_totals_issues_fixed({ count: resolved }, lo)}</Text>
      </HRow>
    );
  }
  if (open > 0) return <Text size="sm" weight="medium">{m.timeline_totals_issues_left({ count: open }, lo)}</Text>;
  if (blockers > 0) return <Text size="sm" weight="medium" tone="success">{m.timeline_totals_issues_fixed({ count: resolved }, lo)}</Text>;
  if (advisories > 0) {
    return (
      <HRow wrap>
        <NoShrink><Text size="sm" weight="medium" tone="success">{m.timeline_totals_issues_clean({}, lo)}</Text></NoShrink>
        <Text size="xs" muted>{m.timeline_totals_issues_tips({ count: advisories }, lo)}</Text>
      </HRow>
    );
  }
  return state === "pass" ? <Text size="sm" weight="medium" tone="success">{m.common_none({}, lo)}</Text> : <Text size="sm" weight="medium">—</Text>;
}
export const Figure = ({ label, value }: { readonly label: string; readonly value: string }) => <Stack gap="none"><Text size="xs" muted>{label}</Text><Text size="sm" weight="medium">{value}</Text></Stack>;
export const TotalsGrid = (props: TotalsProps) => {
  const { caption, totals: { durationMs, tokens }, locale } = props, lo = { locale };
  return (
    <Box {...CARD}>
      {caption ? <Text size="xs" muted>{caption}</Text> : null}
      <Row gap="sm" align="start">
      <Box width="27%" shrink={false}><Figure label={m.timeline_totals_time({}, lo)} value={formatDurationCompact(durationMs)} /></Box>
      <Box width="28%" shrink={false}><Figure label={m.timeline_totals_tokens({}, lo)} value={tokens !== null ? `${formatTokensCompact(tokens)} tok` : "—"} /></Box>
      <Grow><Stack gap="none"><Text size="xs" muted>{m.timeline_totals_issues({}, lo)}</Text><IssueCount {...props} /></Stack></Grow>
      </Row>
    </Box>
  );
};

type StateKey = keyof typeof countLabels;
function kindOf(pipeline: WorktreePipelineView): StateKey {
  const { state, steps } = pipeline, attention = classifyPipelineAttention(pipeline);
  if (attention) return attention;
  if (state === "running" && unconfirmedActivity(steps)) return "unconfirmed";
  if (state === "pass") return steps[0]?.verdict === "skipped" ? "skipped" : steps[0] && isStopped(steps[0]) ? "stopped" : "pass";
  return state;
}

const countLabels = {
  human: m.timeline_count_human, error: m.timeline_count_error, unconfirmed: m.timeline_count_unconfirmed,
  running: m.timeline_count_running, blocked: m.timeline_count_blocked, pass: m.timeline_count_passed,
  skipped: m.timeline_count_skipped, stopped: m.timeline_count_stopped, idle: m.timeline_count_idle,
};

/** One category per worktree, most urgent first. Only unanimous results get an unqualified verdict. */
export function groupStates(items: readonly WorktreePipelineView[], locale: SupportedLocale) {
  const counts: Record<StateKey, number> = { human: 0, error: 0, unconfirmed: 0, running: 0, blocked: 0, pass: 0, skipped: 0, stopped: 0, idle: 0 };
  for (const item of items) counts[kindOf(item)]++;
  const lo = { locale }, whole: Partial<Record<StateKey, typeof m.status_idle>> = { pass: m.timeline_all_pass, skipped: m.status_skipped, stopped: m.status_not_worth, idle: m.status_idle };
  return (Object.keys(countLabels) as StateKey[]).filter((key) => counts[key]).map((key) => {
    const single = counts[key] === items.length ? whole[key] : undefined;
    return { key, label: single ? single({}, lo) : countLabels[key]({ count: counts[key] }, lo) };
  });
}

export function GroupHeader({ t: { locale, isCurrent }, items, title, subtitle }: {
  readonly t: TimelineContext; readonly items: readonly WorktreePipelineView[]; readonly title: string; readonly subtitle?: string;
}) {
  const states = groupStates(items, locale);
  return (
    <Stack gap="xs">
      <Text size="sm" weight="semibold">{title}</Text>
      <HRow wrap gap="sm">
        {subtitle ? <Text size="xs" muted>{subtitle}</Text> : null}
        {states.length === 0 ? <Text size="xs" muted>{m.status_idle({}, { locale })}</Text> : null}
        {states.map(({ key, label }) => {
          if (key === "human" || key === "error") return <Badge key={key} tone="danger">{label}</Badge>;
          if (key === "running") return <StateIndicator key={key} running={isCurrent} tone="neutral" label={label} />;
          return <Text key={key} size="xs" tone={key === "pass" ? "success" : key === "skipped" ? "warning" : "neutral"}>{label}</Text>;
        })}
      </HRow>
    </Stack>
  );
}
export function AttentionFilter({ t: { locale, attentionOnly, actions }, items }: { readonly t: TimelineContext; readonly items: readonly WorktreePipelineView[] }) {
  const count = items.filter(needsAttention).length;
  if (!attentionOnly && !count) return null;
  return <Segmented items={[
    { id: "all", label: m.timeline_filter_all({ count: items.length }, { locale }), active: !attentionOnly, onPress: () => actions.filter(false) },
    { id: "attention", label: m.timeline_filter_attention({ count }, { locale }), active: attentionOnly, onPress: () => actions.filter(true) },
  ]} />;
}
export const StaleLine = ({ t: { locale, isStale, hidesStaleLine, lastSuccessClock } }: { readonly t: TimelineContext }) =>
  !isStale || hidesStaleLine ? null : <Text size="xs" muted>{lastSuccessClock ? m.timeline_stale_prior({ clock: lastSuccessClock }, { locale }) : m.timeline_stale_never({}, { locale })}</Text>;

export const CopyCommand = ({ t: { locale, actions }, command }: { readonly t: TimelineContext; readonly command: string }) => (
  <>
    <Code>{command}</Code>
    <Button variant="ghost" size="xs" icon="copy" onPress={() => actions.copyCommand(command)}>{m.common_copy({}, { locale })}</Button>
  </>
);
export const WhyCommandRow = ({ t, caseId }: { readonly t: TimelineContext; readonly caseId: string }) => (
  <HRow wrap>
    <Text size="xs" muted>{t.hostId === "local" ? m.timeline_why_label({}, { locale: t.locale }) : m.timeline_why_remote_label({ host: t.hostLabel }, { locale: t.locale })}</Text>
    <CopyCommand t={t} command={`owlgate why ${caseId}`} />
  </HRow>
);
export function StepJumpControl({ t, step, worktreePath, alive }: { readonly t: TimelineContext; readonly step: PipelineStepView; readonly worktreePath: string; readonly alive: boolean }) {
  const { locale, jumpingStepKey, suppressAccentPrimary, actions } = t, lo = { locale }, isBusy = jumpingStepKey === step.key, hasAccent = alive && !suppressAccentPrimary;
  const busyLabel = alive ? m.timeline_btn_opening({}, lo) : m.timeline_btn_resuming({}, lo), label = alive ? m.timeline_btn_open({}, lo) : m.timeline_btn_resume({}, lo);
  return (
    <HRow>
      {isBusy ? <Spinner label={busyLabel} labelHidden /> : null}
      <Button variant={hasAccent ? "solid" : "outline"} tone={hasAccent ? "accent" : "neutral"} size="xs" disabled={Boolean(jumpingStepKey)} onPress={() => actions.jump(step, worktreePath, alive ? "open" : "resume")}>{isBusy ? busyLabel : label}</Button>
    </HRow>
  );
}

/** Without `openFile` the files are plain text. */
export function RiskMatches({ matches, isBlocking, locale, openFile }: { readonly matches: readonly PipelineStepRiskMatchView[]; readonly isBlocking: boolean; readonly locale: SupportedLocale; readonly openFile?: (file: string) => void }) {
  if (matches.length === 0) return null;
  const lo = { locale };
  return (
    <Stack gap="xs">
      <Text size="xs" weight="semibold" tone={isBlocking ? "danger" : "warning"}>{isBlocking ? m.timeline_risk_block_heading({}, lo) : m.timeline_risk_warn_heading({}, lo)}</Text>
      {matches.map(({ id, reviewMode, reason, matchedPaths }, index) => (
        <Stack key={`${id}:${reviewMode}:${index}`} gap="none">
          <HRow wrap><Code>{id}</Code>{reason ? <Grow><Text size="xs">{reason}</Text></Grow> : null}</HRow>
          {matchedPaths.length > 0 ? (
            <HRow wrap>
              <Text size="xs" muted>{m.timeline_risk_files_label({}, lo)}</Text>
              {matchedPaths.map((path, pathIndex) => openFile
                ? <Button key={`${path}:${pathIndex}`} variant="ghost" tone="accent" size="xs" tooltip={m.timeline_open_file_tip({ loc: path }, lo)} onPress={() => openFile(path)}>{path}</Button>
                : <Code key={`${path}:${pathIndex}`}>{path}</Code>)}
            </HRow>
          ) : null}
        </Stack>
      ))}
    </Stack>
  );
}

/** How to undo a decision, and the two answers of the owner. */
export function DecisionReview({ t, decision }: { readonly t: TimelineContext; readonly decision: DelegationDecisionRecord }) {
  const { locale, reviewingCaseId, actions: { reviewDecision } } = t, lo = { locale }, { caseId, compensationJson, reviewStatus } = decision, undo = parseCompensationSummary(compensationJson, locale), isBusy = Boolean(reviewingCaseId);
  const answers = !reviewDecision ? null : (
    <HRow wrap>
      <Button variant="outline" size="xs" disabled={isBusy} onPress={() => reviewDecision(caseId, "accept")}>{reviewingCaseId === caseId ? m.common_submitting({}, lo) : m.delegation_accept({}, lo)}</Button>
      <Button variant="outline" size="xs" tooltip={undo ? `${undo.label} ${undo.detail}` : m.delegation_rollback_tip({}, lo)} disabled={isBusy} onPress={() => reviewDecision(caseId, "rollback")}>{m.delegation_rollback({}, lo)}</Button>
    </HRow>
  );
  return (
    <>
      {undo ? <HRow wrap><Text size="xs" muted>{undo.label}</Text><Code>{undo.detail}</Code></HRow> : <Text size="xs" muted>{m.delegation_rollback_tip({}, lo)}</Text>}
      {reviewStatus === "accepted" ? <Text size="xs" tone="success">{m.delegation_accepted({}, lo)}</Text> : reviewStatus === "rolled_back" ? <Text size="xs" tone="warning">{m.delegation_rolled_back({}, lo)}</Text> : answers}
    </>
  );
}
export function PendingDecisions({ t, items }: { readonly t: TimelineContext; readonly items: readonly DelegationDecisionRecord[] }) {
  const { locale, localePref } = t, lo = { locale };
  if (items.length === 0) return null;
  return (
    <Box {...INSET}>
      <SplitRow><Text size="sm" weight="semibold">{m.delegation_pending_title({}, lo)}</Text><Badge tone="warning">{m.delegation_pending_count({ count: items.length }, lo)}</Badge></SplitRow>
      {items.map((decision, index) => (
        <Stack key={decision.caseId} gap="xs">
          {index > 0 ? <Separator /> : null}
          <SplitRow>
            <Grow><Text size="xs" weight="semibold" tone="success" truncate>{decision.optionId ? m.status_decided_opt({ option: decision.optionId }, lo) : decision.route}</Text></Grow>
            <NoShrink><RelTime at={decision.createdAt} locale={locale} localePref={localePref} /></NoShrink>
          </SplitRow>
          {decision.rationale ? <Text size="xs" muted>{decision.rationale}</Text> : null}
          <DecisionReview t={t} decision={decision} />
        </Stack>
      ))}
    </Box>
  );
}
