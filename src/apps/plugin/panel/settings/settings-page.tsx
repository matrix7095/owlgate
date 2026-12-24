import { Button, Stack, Text } from "orca";
import { m } from "../../i18n/index.js";
import { openSettingsTab, openTab } from "../flow/tabs.js";
import { curSettingsTab } from "../state/reads.js";
import { HRow, Segmented, SplitRow, StatusPill } from "../ui/layout.js";
import type { SettingsView } from "../view/settings-view.js";
import { PolicyPage } from "./policy-page.js";
import { SystemPage } from "./system-page.js";

export function SettingsPage({ view, canAccent, isSyncing }: { readonly view: SettingsView; /** Nothing else on the panel has the accent color. */ readonly canAccent: boolean; /** A change is on its way to the host. */ readonly isSyncing: boolean }) {
  const { host: { locale }, edited: { isDirty } } = view, lo = { locale }, tab = curSettingsTab();
  const tabs = ([["review", isDirty ? m.settings_tab_policy_dirty({}, lo) : m.settings_tab_policy({}, lo)], ["system", m.settings_tab_system({}, lo)]] as const).map(([id, label]) => ({ id, label, active: tab === id, onPress: () => openSettingsTab(id) }));
  return (
    <Stack gap="sm">
      <SplitRow>
        <HRow>
          <Button variant="ghost" size="xs" onPress={() => openTab("timeline")}>{m.settings_back_timeline({}, lo)}</Button>
          <Text size="sm" weight="semibold">{isDirty ? m.settings_title_dirty({}, lo) : m.settings_title({}, lo)}</Text>
        </HRow>
        <HRow>
          {isSyncing ? <StatusPill tone="neutral" label={m.common_syncing({}, lo)} /> : null}
          {isDirty ? <StatusPill tone="warning" label={m.common_unsaved({}, lo)} /> : null}
        </HRow>
      </SplitRow>
      <Segmented items={tabs} />
      {tab === "review" ? <PolicyPage view={view} canAccent={canAccent} /> : <SystemPage view={view} canAccent={canAccent} />}
    </Stack>
  );
}
