import { Box, Button, Separator, Stack, Text } from "orca";
import type { PipelineOwnerQuestionView, PipelineStepView } from "../../../../kernel/pipeline/types.js";
import { m } from "../../i18n/index.js";
import { Chip, Grow, HRow, NoShrink, SplitRow } from "../ui/layout.js";
import type { TimelineContext } from "./context.js";
import { INSET } from "../ui/surfaces.js";

const REASONS = new Map([
  ["scope_change", m.timeline_owner_why_scope_change], ["new_responsibility", m.timeline_owner_why_new_responsibility], ["user_cost", m.timeline_owner_why_user_cost],
  ["low_confidence", m.timeline_owner_why_low_confidence], ["red_line", m.timeline_owner_why_red_line],
]);

interface QuestionProps { readonly t: TimelineContext; readonly step: PipelineStepView; readonly question: PipelineOwnerQuestionView }
function Option({ t: { locale, actions }, step: { caseId }, question: { recommendation }, option: { id, label, tradeoffs, reversible } }: QuestionProps & { readonly option: PipelineOwnerQuestionView["options"][number] }) {
  const lo = { locale };
  return (
    <Box {...INSET}>
      <SplitRow align="start">
        <Grow><HRow wrap><Text size="sm" weight="medium">{label}</Text>{id === recommendation ? <Chip label={m.timeline_owner_recommended({}, lo)} background="card" /> : null}</HRow></Grow>
        <NoShrink><Button variant="outline" size="xs" icon="copy" onPress={() => actions.copyAnswer(m.timeline_owner_answer({ caseId, label, id }, { locale: "en" }))}>{m.timeline_owner_copy({}, lo)}</Button></NoShrink>
      </SplitRow>
      {tradeoffs ? <Text size="xs" muted>{tradeoffs}</Text> : null}
      {reversible ? null : <Text size="xs" tone="warning">{m.timeline_owner_irreversible({}, lo)}</Text>}
    </Box>
  );
}
/** What Oracle asks the owner. The panel records nothing: the answer goes to the conversation in which the plan was made. */
export function OwnerQuestion(props: QuestionProps) {
  const { t: { locale }, step: { summary }, question: { reason, options, ifNoDecision } } = props, lo = { locale }, why = REASONS.get(reason ?? "");
  return (
    <Stack gap="sm">
      <Stack gap="xs">
        {summary ? <Text size="sm" weight="semibold">{summary}</Text> : null}
        {why ? <Text size="xs" muted>{m.timeline_owner_why({ why: why({}, lo) }, lo)}</Text> : null}
      </Stack>
      {options.map((option) => <Option key={option.id} {...props} option={option} />)}
      <Stack gap="none">
        <Text size="xs" muted>{m.timeline_owner_hint({}, lo)}</Text>
        {ifNoDecision ? <Text size="xs" muted>{m.timeline_owner_if_silent({ what: ifNoDecision }, lo)}</Text> : null}
      </Stack>
      <Separator />
    </Stack>
  );
}
