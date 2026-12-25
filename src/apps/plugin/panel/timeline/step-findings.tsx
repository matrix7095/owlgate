import { Button, Code, Row, Stack, Text } from "orca";
import type { FindingView, PipelineStepView } from "../../../../kernel/pipeline/types.js";
import { m } from "../../i18n/index.js";
import { findingSeverityLabel, findingSeverityTone, findingStatusInfo } from "../format/status.js";
import { Grow, HRow } from "../ui/layout.js";
import type { TimelineContext } from "./context.js";

interface Dispute { readonly key: string; readonly dispute: string | null; readonly ruling: string | null }
export interface StepFindings { readonly raised: readonly FindingView[]; readonly remaining: readonly FindingView[]; readonly resolved: readonly FindingView[]; readonly disputes: readonly Dispute[] }

/** The findings that a step names. A finding from an old CLI has no case, so it counts for every step, but the one of the case wins. */
export function findingsOf(step: PipelineStepView, findings: readonly FindingView[]): StepFindings {
  const { key, caseId, raised, resolved, remaining = [] } = step, byId = new Map<string, FindingView>();
  for (const finding of findings) if (finding.caseId ? finding.caseId === caseId : !byId.has(finding.id)) byId.set(finding.id, finding);
  const named = new Set([...raised, ...resolved]), pick = (ids: readonly string[]) => ids.flatMap((id) => byId.get(id) ?? []);
  const disputesOfCase = () => [...byId.values()].filter(({ id }) => named.has(id) || remaining.includes(id)).map((finding) => ({ key: `${finding.caseId || caseId}:${finding.id}`, dispute: finding.dispute, ruling: finding.rulingReason }));
  const disputes = step.kind === "arbitrate" ? rulingsOf(step, findings).map(({ id, ...rest }) => ({ key: `${key}:${id}`, ...rest })) : disputesOfCase();
  return { raised: pick(raised), remaining: pick(remaining.filter((id) => !named.has(id))), resolved: pick(resolved), disputes: disputes.filter(({ dispute, ruling }) => dispute || ruling) };
}
/** An arbitration rules on the findings of another case. */
const rulingsOf = ({ targetCaseId, rulings = [] }: PipelineStepView, findings: readonly FindingView[]) =>
  rulings.map(({ findingId: id, reason }) => ({ id, dispute: (targetCaseId && findings.findLast((finding) => finding.caseId === targetCaseId && finding.id === id)?.dispute) || null, ruling: reason || null }));

function Finding({ t: { locale, actions }, step, worktreePath, finding }: { readonly t: TimelineContext; readonly step: PipelineStepView; readonly worktreePath: string; readonly finding: FindingView }) {
  const lo = { locale }, { file, line, claim, severity } = finding, status = findingStatusInfo(finding, step, locale), place = file && line !== null ? `${file}:${line}` : file;
  const criteria = finding.acceptanceCriteria?.trim(), evidence = finding.evidence?.trim(), repro = finding.repro?.trim();
  return (
    <Stack gap="none">
      <Row gap="xs" align="center" wrap>
        <Text size="xs" weight="semibold" tone={findingSeverityTone(severity)}>{findingSeverityLabel(severity, locale)}</Text>
        <Grow><Text size="xs">{claim}</Text></Grow>
        {file && place ? (
          <Button variant="ghost" tone="accent" size="xs" tooltip={line !== null ? m.timeline_open_file_line_tip({ loc: place, line }, lo) : m.timeline_open_file_tip({ loc: place }, lo)} onPress={() => actions.openFile(worktreePath, file, line)}>{place}</Button>
        ) : null}
        {status ? <Text size="xs" tone={status.tone} {...(status.tone === "neutral" ? { muted: true } : {})}>{status.label}</Text> : null}
      </Row>
      {criteria ? <Text size="xs" muted>{m.timeline_fix_criteria_prefix({ text: criteria }, lo)}</Text> : null}
      {evidence ? <Text size="xs" muted>{m.timeline_evidence_prefix({ text: evidence }, lo)}</Text> : null}
      {repro ? <HRow wrap><Text size="xs" muted>{m.timeline_repro_label({}, lo)}</Text><Code>{repro}</Code></HRow> : null}
    </Stack>
  );
}

export function FindingSections({ t, step, worktreePath, findings: { raised, remaining, resolved, disputes } }: { readonly t: TimelineContext; readonly step: PipelineStepView; readonly worktreePath: string; readonly findings: StepFindings }) {
  const lo = { locale: t.locale }, keyOf = ({ caseId, id }: FindingView) => `${caseId || step.caseId}-${id}`;
  const list = (items: readonly FindingView[], prefix: string) => items.map((finding) => <Finding key={`${prefix}-${keyOf(finding)}`} t={t} step={step} worktreePath={worktreePath} finding={finding} />);
  return (
    <>
      {raised.length > 0 ? <Stack gap="xs">{list(raised, "raised")}</Stack> : null}
      {remaining.length > 0 ? <Stack gap="xs"><Text size="xs" weight="medium" muted>{m.timeline_remaining_heading({ count: remaining.length }, lo)}</Text>{list(remaining, "rem")}</Stack> : null}
      {resolved.length > 0 ? (
        <Stack gap="xs">
          <Text size="xs" tone="success" weight="medium">{m.timeline_fixed_heading({ count: resolved.length }, lo)}</Text>
          {resolved.map((finding) => (
            <Row key={`res-${keyOf(finding)}`} gap="xs" align="center" wrap><Text size="xs" tone="success">{m.timeline_fixed_badge({}, lo)}</Text><Grow><Text size="xs" muted>{finding.claim}</Text></Grow></Row>
          ))}
        </Stack>
      ) : null}
      {disputes.length > 0 ? (
        <Stack gap="xs">
          {disputes.map(({ key, dispute, ruling }) => (
            <Stack key={`disp-${key}`} gap="none">
              {dispute ? <Text size="xs" muted>{m.timeline_dispute_prefix({ text: dispute }, lo)}</Text> : null}
              {ruling ? <Text size="xs">{m.timeline_ruling_prefix({ text: ruling }, lo)}</Text> : null}
            </Stack>
          ))}
        </Stack>
      ) : null}
    </>
  );
}
