import { Box, Code, Stack, Text } from "orca";
import type { PipelineStepView, StepVerdict, WorktreePipelineView } from "../../../../kernel/pipeline/types.js";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { isStopped } from "../format/status.js";
import { shortSha7 } from "../format/values.js";
import { HRow } from "../ui/layout.js";
import type { TimelineContext } from "./context.js";
import { DecisionReview, RiskMatches, StepJumpControl, WhyCommandRow } from "./parts.js";
import { FindingSections, findingsOf } from "./step-findings.js";
import { INSET } from "../ui/surfaces.js";

/** The owner may want to know the reason of these. */
const EXPLAINED: readonly StepVerdict[] = ["block", "revise", "human", "error", "tampered"];

function Trigger({ t: { locale }, step: { trigger: { kind, ruleIndex, reason, headSha } } }: { readonly t: TimelineContext; readonly step: PipelineStepView }) {
  const sha = shortSha7(headSha), cause = [ruleIndex !== null ? m.timeline_rule_index({ index: ruleIndex }, { locale }) : "", reason].filter(Boolean).join(" · ");
  return !cause && !sha ? null : <HRow wrap><Text size="xs" muted>{m.timeline_trigger_prefix({ text: cause || kind }, { locale })}</Text>{sha ? <Code>{sha}</Code> : null}</HRow>;
}

/** Why Oracle stopped the plan, and what would change its mind. */
export const StopReason = ({ step: { summary, revisitWhen }, locale }: { readonly step: PipelineStepView; readonly locale: SupportedLocale }) => (
  <Stack gap="xs">
    {summary ? <Text size="xs">{summary}</Text> : null}
    {revisitWhen ? <Text size="xs" muted>{m.timeline_look_again({ when: revisitWhen }, { locale })}</Text> : null}
  </Stack>
);

/** All that is known about the open step. */
export function StepDetail({ t, step, pipeline: { worktreePath, findings } }: { readonly t: TimelineContext; readonly step: PipelineStepView; readonly pipeline: WorktreePipelineView }) {
  const { locale, snap, actions } = t, { risk, summary, caseId, kind, attention } = step, matches = risk?.matches ?? [], isBlocking = Boolean(risk?.reviewBlocking), named = findingsOf(step, findings), decision = kind === "decide" ? t.decisionOf(caseId) : undefined;
  const isSaid = named.raised.length + named.remaining.length + named.resolved.length > 0 || (isBlocking && matches.length > 0), canJump = attention !== "reviewer_question" && (step.sessionId !== null || step.terminalHandle !== null);
  return (
    <Box {...INSET}>
      <Trigger t={t} step={step} />
      <RiskMatches matches={matches} isBlocking={isBlocking} locale={locale} openFile={(file) => actions.openFile(worktreePath, file, null)} />
      <FindingSections t={t} step={step} worktreePath={worktreePath} findings={named} />
      {isStopped(step) ? <StopReason step={step} locale={locale} /> : summary && !isSaid ? <Text size="xs">{summary}</Text> : null}
      {!snap.cliMissing && caseId && EXPLAINED.includes(step.verdict) ? <WhyCommandRow t={t} caseId={caseId} /> : null}
      {decision ? <Stack gap="xs">{decision.rationale && decision.rationale !== summary ? <Text size="xs" muted>{decision.rationale}</Text> : null}<DecisionReview t={t} decision={decision} /></Stack> : null}
      {canJump ? <StepJumpControl t={t} step={step} worktreePath={worktreePath} alive={attention !== "invalid_conclusion" && step.sessionAlive} /> : null}
    </Box>
  );
}
