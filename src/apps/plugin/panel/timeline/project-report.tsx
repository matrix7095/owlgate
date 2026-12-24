import { Box, Collapsible, Separator, Stack, Text } from "orca";
import type { ProjectQualityReportView } from "../../../../usecases/status/project-reports.js";
import { m } from "../../i18n/index.js";
import { formatDurationCompact } from "../format/values.js";
import { formatRubricTitleById } from "../policy/rubrics.js";
import { Grow, NoShrink, SplitRow } from "../ui/layout.js";
import type { TimelineContext } from "./context.js";
import { Figure } from "./parts.js";

const Row = ({ label, value }: { readonly label: string; readonly value: string }) => <SplitRow><Text size="xs" muted>{label}</Text><Text size="xs" weight="medium">{value}</Text></SplitRow>;
const Count = ({ label, value }: { readonly label: string; readonly value: string }) => <SplitRow><Grow><Text size="xs" truncate>{label}</Text></Grow><NoShrink><Text size="xs" muted>{value}</Text></NoShrink></SplitRow>;

/** How well the reviews of a project went. */
export function ProjectReport({ t: { locale, snap }, report }: { readonly t: TimelineContext; readonly report: ProjectQualityReportView }) {
  const lo = { locale }, { reviewedCases: total, firstPassCount: firstPass, averageRounds, medianRoundDurationMs, multiRoundBlockers, hotspotFiles, rubricStats } = report;
  return (
    <Collapsible title={m.timeline_project_report_title({}, lo)} description={m.timeline_project_report_desc({ firstPass, total }, lo)} defaultOpen={false}>
      <Stack gap="xs">
        <Box columns={3} gap="sm">
          <Figure label={m.timeline_project_kpi_reviews({}, lo)} value={String(total)} />
          <Figure label={m.timeline_project_kpi_first_pass({}, lo)} value={`${firstPass} / ${total}`} />
          <Figure label={m.timeline_project_kpi_avg_rounds({}, lo)} value={averageRounds !== null ? String(averageRounds) : "—"} />
        </Box>
        <Row label={m.timeline_project_median_round({}, lo)} value={formatDurationCompact(medianRoundDurationMs)} />
        <Row label={m.timeline_project_multi_blockers({}, lo)} value={String(multiRoundBlockers)} />
        {hotspotFiles.length > 0 ? (
          <Stack gap="xs">
            <Separator />
            <Text size="xs" muted>{m.timeline_project_hotfiles_heading({}, lo)}</Text>
            {hotspotFiles.slice(0, 3).map(({ file, casesCount: cases, findingsCount: findings }) => <Count key={file} label={file} value={m.timeline_project_hotfile_counts({ cases, findings }, lo)} />)}
          </Stack>
        ) : null}
        {rubricStats.length > 0 ? (
          <Stack gap="xs">
            <Separator />
            <Text size="xs" muted>{m.timeline_project_rubrics_heading({}, lo)}</Text>
            {rubricStats.slice(0, 4).map(({ rubricId, total: found, overruled }) => <Count key={rubricId} label={formatRubricTitleById(rubricId, snap.rubricsCatalog, locale)} value={m.timeline_project_rubric_counts({ total: found, overruled }, lo)} />)}
            <Text size="xs" muted>{m.timeline_project_rubrics_caveat({}, lo)}</Text>
          </Stack>
        ) : null}
      </Stack>
    </Collapsible>
  );
}
