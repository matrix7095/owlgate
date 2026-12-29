import { CodeView, Collapsible, read, Separator, Stack, Text } from "orca";
import { m } from "../../i18n/index.js";
import { clearReport, copyShownReport, exportReport, shownReport } from "../flow/diagnostics.js";
import { copyText } from "../flow/navigation.js";
import { loadDiagnostics } from "../flow/settings-data.js";
import { diagnosticsAtom } from "../state/atoms.js";
import { CopyPathRow, SectionCard, SysRow } from "../ui/cards.js";
import { Btn, GhostIcon, HRow, Muted } from "../ui/layout.js";
import { ago } from "../ui/time.js";
import type { SettingsView } from "../view/settings-view.js";
import { BadgeCard } from "./badge-card.js";
import { ConnectionCard } from "./connection-card.js";
import { GuidanceCard } from "./guidance-card.js";
import { VersionCard } from "./version-card.js";

interface Props { readonly view: SettingsView }
/** The report that the owner can send with a bug. */
function Diagnostics({ view: { host: { hostId, snap, locale }, models, edited: { policy } } }: Props) {
  const lo = { locale }, report = read(diagnosticsAtom), isShown = report.hostId === hostId, isWaiting = report.loading && !isShown, count = isShown ? report.count : 0;
  const warns = (isShown ? report.warnCount : 0) + models.warnings.length + Number(Boolean(snap?.hostError)) + Number(Boolean(policy?.error));
  const summary = count > 0 || warns > 0 ? m.system_diag_desc({ count: String(count), warns: warns > 0 ? m.system_diag_desc_warns({ count: String(warns) }, lo) : "" }, lo) : m.system_diag_desc_empty({}, lo);
  return (
    <SectionCard fold>
    <Collapsible title={m.system_diag_title({}, lo)} description={summary}>
      <Stack gap="xs">
        <HRow>
          <Btn v="outline" icon="download" disabled={isWaiting} onPress={() => void exportReport()}>{m.common_export({}, lo)}</Btn>
          <Btn v="outline" icon="copy" disabled={isWaiting} onPress={() => void copyShownReport()}>{m.system_diag_copy({}, lo)}</Btn>
          <GhostIcon icon="refresh" label={m.system_diag_refresh_aria({}, lo)} disabled={report.loading} onPress={() => void loadDiagnostics()} />
          <GhostIcon icon="delete" label={m.system_diag_clear_aria({}, lo)} tooltip={m.system_diag_clear_tip({}, lo)} disabled={report.count === 0} onPress={() => void clearReport()} />
        </HRow>
        <CodeView code={shownReport()} language="log" maxHeight="md" wrap />
      </Stack>
    </Collapsible>
    </SectionCard>
  );
}

/** The own file of the project, or null when it has none. */
function repoPolicyPath({ host: { snap } }: SettingsView): string | null {
  const { policy, policyPlaceholder } = snap ?? {};
  if (policyPlaceholder) return null;
  if (policy?.layers) return policy.layers.repo ?? null;
  return policy?.source === "repo" || policy?.source === "error" ? policy.path || null : null;
}
/** Where the files of OwlGate are, and the models that it found. */
function Environment({ view }: Props) {
  const { host, models } = view, { hostId, snap, locale } = host, lo = { locale }, isLoaded = models.hostId === hostId && models.fetchedAt !== null;
  const { fetchedAt = null, count = 0, warningCount = 0 } = isLoaded ? { fetchedAt: models.fetchedAt, count: models.models.length, warningCount: models.warnings.length } : (snap?.modelCatalog ?? {}), time = fetchedAt === null ? null : ago(fetchedAt, host);
  return (
    <SectionCard fold>
    <Collapsible title={m.system_env_title({}, lo)} description={fetchedAt === null ? m.system_env_desc_default({}, lo) : m.system_env_desc_counts({ count: String(count) }, lo)}>
      <Stack gap="xs">
        <CopyPathRow label={m.system_env_global_label({}, lo)} fullPath={snap?.policy?.layers?.global ?? null} emptyText={m.system_env_global_empty({}, lo)} copyLabel={m.system_env_global_copy_aria({}, lo)} onCopy={(path) => void copyText(path, m.system_env_global_copied({}, lo))} />
        <CopyPathRow label={m.system_env_repo_label({}, lo)} fullPath={repoPolicyPath(view)} emptyText={m.system_env_repo_empty({}, lo)} copyLabel={m.system_env_repo_copy_aria({}, lo)} onCopy={(path) => void copyText(path, m.system_env_repo_copied({}, lo))} />
        {snap?.localCliPath ? <CopyPathRow label={m.system_path_label({}, lo)} fullPath={snap.localCliPath} emptyText="—" copyLabel={m.system_cli_path_copy_aria({}, lo)} onCopy={(path) => void copyText(path, m.system_cli_path_copied({}, lo))} /> : null}
        <Separator />
        <SysRow label={m.system_env_model_label({}, lo)} right={fetchedAt === null ? <Muted>—</Muted> : m.system_env_model_count({ count: String(count) }, lo)} />
        <SysRow label={m.system_env_last_fetch({}, lo)} right={time === null ? <Muted>—</Muted> : typeof time === "string" ? <Text size="xs">{time}</Text> : time} />
        <SysRow label={m.system_env_warnings_label({}, lo)} right={m.system_env_warnings_count({ count: String(warningCount) }, lo)} />
      </Stack>
    </Collapsible>
    </SectionCard>
  );
}
export const SystemPage = ({ view, canAccent }: Props & { readonly canAccent: boolean }) => (
  <Stack gap="sm">
    <ConnectionCard view={view.host} />
    <GuidanceCard view={view.host} />
    <BadgeCard view={view.host} />
    <VersionCard view={view.host} canAccent={canAccent} />
    <Diagnostics view={view} />
    <Environment view={view} />
  </Stack>
);
