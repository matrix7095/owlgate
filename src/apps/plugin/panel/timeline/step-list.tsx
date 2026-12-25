import { Box, List, ListItem, Separator, Stack, Text, type OrcaNode } from "orca";
import { formatRiskMatchesInline } from "../../../../kernel/risk.js";
import type { PipelineStepView, WorktreePipelineView } from "../../../../kernel/pipeline/types.js";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { formatStepAgentModel } from "../format/agents.js";
import { formatStepLabel, formatStepResultSnippet, isStopped, stepTone, stepVerdictLabel } from "../format/status.js";
import { formatDurationCompact, formatTokensCompact } from "../format/values.js";
import { Grow, HRow, NoShrink, RelTime, SplitRow, StateIndicator } from "../ui/layout.js";
import type { TimelineContext } from "./context.js";
import { StepJumpControl, WhyCommandRow } from "./parts.js";
import { StepDetail, StopReason } from "./step-detail.js";

/** What the owner has to do now. */
function describeNextStep({ attention, terminalHandle, risk, role, kind, conclusion }: PipelineStepView, locale: SupportedLocale): string {
  const lo = { locale };
  if (attention === "reviewer_question") return terminalHandle ? m.timeline_next_question({}, lo) : m.timeline_next_question_no_handle({}, lo);
  if (attention === "invalid_conclusion") return m.timeline_next_invalid({}, lo);
  if (risk?.reviewBlocking === true && risk.matches.length > 0) return m.timeline_next_l2_block({ detail: formatRiskMatchesInline(risk.matches) }, lo);
  if (role === "oracle" && kind === "decide") return m.timeline_next_decide({}, lo);
  if (role === "oracle" && kind === "arbitrate") return m.timeline_next_arbitrate({}, lo);
  if (role === "oracle" && kind === "plan") return conclusion === "CONFIRM" ? m.timeline_next_confirm({}, lo) : conclusion === "ASK_OWNER" ? m.timeline_next_owner({}, lo) : m.timeline_next_plan({}, lo);
  return conclusion === "BLOCK" ? m.timeline_next_blockers({}, lo) : m.timeline_next_review({}, lo);
}

interface StepProps { readonly t: TimelineContext; readonly step: PipelineStepView }
function StepRow({ t: { locale, localePref, models, expandedStepKey, isCurrent, actions }, step, hidesResult }: StepProps & { /** The result stands in full below the row, or above the list. */ readonly hidesResult?: boolean }) {
  const lo = { locale }, { key, verdict, conclusion, caseId, risk, unconfirmedSince } = step, isOpen = expandedStepKey === key, tone = stepTone(step), agentModel = formatStepAgentModel(step, models);
  const figures = [formatDurationCompact(step.durationMs), formatTokensCompact(step.tokens), risk && !risk.reviewBlocking ? risk.ruleIds.join(", ") : "", hidesResult ? "" : formatStepResultSnippet(step, locale)].filter((text) => text && text !== "—").join(" · ") || "—";
  return (
    <ListItem current={isOpen} onPress={() => actions.toggleStep(key)}>
      <Stack gap="none">
        <SplitRow>
          <Grow>
            <HRow>
              <Text size="xs" tone={tone}>●</Text>
              <NoShrink><Text size="sm" weight={isOpen || verdict === "running" ? "semibold" : "medium"}>{`${isOpen ? "▾" : "▸"} ${formatStepLabel(step, locale)}`}</Text></NoShrink>
              {agentModel && !isOpen ? <Grow><Text size="xs" muted truncate>{agentModel}</Text></Grow> : null}
            </HRow>
          </Grow>
          <NoShrink><StateIndicator running={isCurrent && verdict === "running" && !unconfirmedSince} tone={tone} label={unconfirmedSince ? m.status_unconfirmed({}, lo) : stepVerdictLabel(verdict, conclusion, locale)} pillForDanger /></NoShrink>
        </SplitRow>
        {agentModel && isOpen ? <Text size="xs" muted>{agentModel}</Text> : null}
        <SplitRow>
          <Grow><Text size="xs" muted truncate>{unconfirmedSince ? `${caseId} · ${m.timeline_last_update({}, lo)}` : figures}</Text></Grow>
          <NoShrink><RelTime at={unconfirmedSince || step.endedAt || step.startedAt} locale={locale} localePref={localePref} /></NoShrink>
        </SplitRow>
      </Stack>
    </ListItem>
  );
}

/** What a step shows below its row. The newest step tells more, because it decides the state of the worktree. */
function hintsOf({ isCurrent, expandedStepKey, snap: { cliMissing } }: TimelineContext, { state }: WorktreePipelineView, step: PipelineStepView, { isNewest, isAsked }: { readonly isNewest: boolean; /** Its question stands above the list. */ readonly isAsked: boolean }) {
  const { verdict, risk, caseId, attention, terminalHandle } = step, tellsMore = isCurrent && isNewest, isOpen = expandedStepKey === step.key, isClosedNewest = tellsMore && !isOpen;
  const isRunning = isCurrent && verdict === "running", needsOwner = tellsMore && !isAsked && state === "human" && verdict === "human", hasQuestion = needsOwner && attention === "reviewer_question" && Boolean(terminalHandle);
  const warnings = isClosedNewest && risk && !risk.reviewBlocking ? risk.matches : [], hasWhy = isClosedNewest && !isAsked && !cliMissing && Boolean(caseId) && (state === "human" || state === "blocked"), hasJump = (isRunning && !isOpen) || hasQuestion;
  const hasStop = isClosedNewest && isStopped(step) && Boolean(step.summary);
  return { isOpen, isRunning, hidesResult: isAsked || hasStop, needsOwner, warnings, hasWhy, hasJump, hasStop, hasNotes: needsOwner || warnings.length > 0 || hasWhy || hasJump || hasStop };
}
function StepBlock({ t, step, pipeline, hints: { isOpen, isRunning, hidesResult, needsOwner, warnings, hasWhy, hasJump, hasStop, hasNotes }, isLast }: StepProps & { readonly pipeline: WorktreePipelineView; readonly hints: ReturnType<typeof hintsOf>; readonly isLast: boolean }) {
  const { locale } = t, lo = { locale }, padding = isRunning ? "xs" : "none";
  return (
    <Stack gap="xs">
      <Box direction="column" gap="xs" background={isRunning ? "muted" : "none"} {...(isRunning ? { border: true } : {})} radius="sm" paddingX={padding} paddingY={padding}>
        <List label={m.timeline_list_step_aria({ label: formatStepLabel(step, locale) }, lo)}><StepRow key={step.key} t={t} step={step} hidesResult={hidesResult} /></List>
        {hasStop ? <Box paddingX="xs"><StopReason step={step} locale={locale} /></Box> : null}
        {needsOwner ? <Box paddingX="xs"><Text size="xs">{describeNextStep(step, locale)}</Text></Box> : null}
        {warnings.length > 0 ? <Box paddingX="xs"><Text size="xs" tone="warning">{m.timeline_risk_warn_inline({ detail: formatRiskMatchesInline(warnings) }, lo)}</Text></Box> : null}
        {hasWhy ? <Box paddingX="xs"><WhyCommandRow t={t} caseId={step.caseId} /></Box> : null}
        {hasJump ? <Box paddingX="xs"><StepJumpControl t={t} step={step} worktreePath={pipeline.worktreePath} alive /></Box> : null}
      </Box>
      {!isOpen && !isRunning && hasNotes && !isLast ? <Separator /> : null}
      {isOpen ? <StepDetail t={t} step={step} pipeline={pipeline} /> : null}
    </Stack>
  );
}

/** Steps with nothing to add share one list. Each other step has a block of its own. */
export function StepList({ t, pipeline, askedKey }: { readonly t: TimelineContext; readonly pipeline: WorktreePipelineView; readonly askedKey: string | undefined }) {
  const { steps } = pipeline, blocks: OrcaNode[] = [];
  let plain: PipelineStepView[] = [];
  const flush = () => {
    if (plain[0]) blocks.push(<List key={`steps-${plain[0].key}`} label={m.timeline_list_step_aria({ label: t.worktree.name }, { locale: t.locale })}>{plain.map((step) => <StepRow key={step.key} t={t} step={step} hidesResult={step.key === askedKey} />)}</List>);
    plain = [];
  };
  steps.forEach((step, index) => {
    const hints = hintsOf(t, pipeline, step, { isNewest: index === 0, isAsked: step.key === askedKey });
    if (!hints.isOpen && !hints.isRunning && !hints.hasNotes) return void plain.push(step);
    flush();
    blocks.push(<StepBlock key={step.key} t={t} step={step} pipeline={pipeline} hints={hints} isLast={index === steps.length - 1} />);
  });
  flush();
  return <Stack gap="none">{blocks}</Stack>;
}
