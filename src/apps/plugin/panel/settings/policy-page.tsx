import { Box, Button, read, Row, Separator, set, Skeleton, Stack, Text } from "orca";
import { m } from "../../i18n/index.js";
import { unrestorableKeys } from "../../policy/restore.js";
import { unsetKeys } from "../flow/save-policy.js";
import { chooseScope, openScope } from "../flow/tabs.js";
import { GLOBAL_SCOPE, sameScopePath } from "../policy/draft.js";
import { pendingScopeAtom } from "../state/atoms.js";
import { SectionCard } from "../ui/cards.js";
import { Btn, Muted, Segmented, SplitRow } from "../ui/layout.js";
import { INSET } from "../ui/surfaces.js";
import { isOverridden, type SettingsView } from "../view/settings-view.js";
import { CandidateEditor } from "./candidate-editor.js";
import { DelegationSection } from "./delegation-section.js";
import { LoopSection } from "./loop-section.js";
import { QuotaSection } from "./quota-section.js";
import { RubricsSection } from "./rubrics-section.js";

/** How many values the project has of its own, and the way to drop them all. */
function Overrides({ view }: { readonly view: SettingsView }) {
  const { host: { locale, isLocked }, edited: { policy, isDirty }, isSaving } = view, lo = { locale }, keys = Object.keys(policy?.fieldSources ?? {}).filter((key) => isOverridden(view, key)), hasOwn = keys.length > 0;
  const lost = policy ? unrestorableKeys(policy, keys).join(locale === "zh-CN" ? "、" : ", ") : "";
  return (
    <SplitRow wrap>
      <Muted>{hasOwn ? m.settings_override_count({ count: String(keys.length) }, lo) : m.settings_inherit_all({}, lo)}</Muted>
      {hasOwn ? <Button variant="ghost" tone="danger" size="xs" disabled={isLocked || isDirty || isSaving} {...(lost ? { tooltip: m.settings_clear_lost({ keys: lost }, lo) } : {})} onPress={() => void unsetKeys(keys)}>{m.settings_clear_overrides({}, lo)}</Button> : null}
    </SplitRow>
  );
}
/** For all projects, or for one. */
function ScopeChoice({ view }: { readonly view: SettingsView }) {
  const { host: { locale, isBusy }, edited: { isGlobal, scopeKey }, repo, workspaceRepo } = view, lo = { locale }, other = !isGlobal && workspaceRepo && !sameScopePath(workspaceRepo.path, scopeKey) ? workspaceRepo : null;
  const items = [
    { id: "repo", label: repo?.name ? m.settings_repo_named({ name: repo.name }, lo) : m.settings_repo_label({}, lo), active: !isGlobal, disabled: isBusy || !repo?.path, onPress: () => { if (repo?.path) chooseScope(repo.path); } },
    { id: "global", label: m.settings_global_default({}, lo), active: isGlobal, disabled: isBusy, onPress: () => chooseScope(GLOBAL_SCOPE) },
  ];
  return (
    <Stack gap="xs">
      <Muted>{m.settings_scope_label({}, lo)}</Muted>
      <Segmented items={items} />
      {other && repo ? (
        <SplitRow wrap>
          <Muted>{m.settings_editing_repo({ name: repo.hasOverride ? m.settings_repo_override_opt({ name: repo.name }, lo) : repo.name }, lo)}</Muted>
          <Button variant="ghost" tone="accent" size="xs" disabled={isBusy} onPress={() => chooseScope(other.path)}>{m.settings_switch_repo({ name: other.name }, lo)}</Button>
        </SplitRow>
      ) : null}
      {isGlobal ? null : <Overrides view={view} />}
    </Stack>
  );
}
/** Asks before a change of the scope drops what the owner typed. */
function ScopeQuestion({ view: { host: { locale } } }: { readonly view: SettingsView }) {
  const lo = { locale }, wanted = read(pendingScopeAtom);
  if (!wanted) return null;
  return (
    <Box {...INSET}>
      <Text size="xs" weight="medium">{m.settings_discard_prompt({}, lo)}</Text>
      <Row gap="xs">
        <Btn v="outline" onPress={() => set(pendingScopeAtom, null)}>{m.common_cancel({}, lo)}</Btn>
        <Btn v="outline" tone="warning" onPress={() => openScope(wanted)}>{m.settings_discard_btn({}, lo)}</Btn>
      </Row>
    </Box>
  );
}

export function PolicyPage({ view, canAccent }: { readonly view: SettingsView; readonly canAccent: boolean }) {
  const { host: { snap, isLoading, locale }, models: { models, loading, warnings } } = view, lo = { locale };
  if (!snap && !isLoading) return <Muted>{m.panel_no_snapshot_body({}, lo)}</Muted>;
  if (!snap) return <Stack gap="sm"><Skeleton shape="text" lines={2} label={m.settings_loading_title({}, lo)} /><Separator /><Skeleton shape="block" lines={3} label={m.settings_loading_policy({}, lo)} /></Stack>;
  return (
    <Stack gap="sm">
      <ScopeChoice view={view} />
      <ScopeQuestion view={view} />
      {models.length === 0 && !loading && warnings.length > 0 ? <Muted>{m.settings_no_models_warn({}, lo)}</Muted> : null}
      <SectionCard><CandidateEditor view={view} role="reviewer" /></SectionCard>
      <SectionCard><CandidateEditor view={view} role="oracle" /></SectionCard>
      <RubricsSection view={view} canAccent={canAccent} />
      <SectionCard fold><DelegationSection view={view} /></SectionCard>
      <SectionCard fold><QuotaSection view={view} /></SectionCard>
      <SectionCard fold><LoopSection view={view} /></SectionCard>
    </Stack>
  );
}
