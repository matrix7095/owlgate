import { Box, Input, List, ListItem, Separator, Text } from "orca";
import { m } from "../../i18n/index.js";
import type { ModelOptionView } from "../../hosts/types.js";
import { loadModels } from "../flow/settings-data.js";
import { agentLabel } from "../format/agents.js";
import type { CandidateDraft, RoleKey } from "../policy/draft.js";
import type { PickerState } from "../state/atoms.js";
import { IconTitleRow, modelIconPath } from "../ui/cards.js";
import { CARD } from "../ui/surfaces.js";
import { Btn, GhostIcon, Grow, HRow, Muted, NoShrink, Segmented, SplitRow, StatusPill } from "../ui/layout.js";
import type { SettingsView } from "../view/settings-view.js";
import { type CandidateInfo, chooseModel, closePicker, findModels, isSameModel, issueOf, kindBadge, modelName, patchCandidate, patchPicker, pickerAgents } from "./candidates.js";

export interface CandidateProps { readonly view: SettingsView; readonly role: RoleKey; readonly title: string; readonly index: number; readonly candidate: CandidateDraft; readonly info: CandidateInfo; readonly picker: PickerState }

function IssueNote({ view, agent: id, hasModels }: { readonly view: SettingsView; readonly agent: string; readonly hasModels: boolean }) {
  const lo = { locale: view.host.locale }, agent = agentLabel(id), issue = issueOf(view, id);
  if (issue === "stale_token") return <Text size="xs" tone="warning">{m.settings_picker_stale_token({ agent, cmd: id }, lo)}</Text>;
  if (issue === "not_signed_in") return <Text size="xs" tone="warning">{m.settings_picker_signed_out({ agent }, lo)}</Text>;
  return issue === "catalog_unavailable" ? <Muted>{hasModels ? m.settings_picker_cached_hint({}, lo) : m.settings_picker_unavail_hint({}, lo)}</Muted> : null;
}
function ModelRow({ option, isSearch, ...props }: CandidateProps & { readonly option: ModelOptionView; readonly isSearch: boolean }) {
  const { view: { host: { locale, isLocked, isDark } }, role, index, candidate } = props, isChosen = isSameModel(option, candidate), icon = modelIconPath(option.agent, option.model, isDark), badge = kindBadge(option, locale);
  return (
    <ListItem {...(icon ? {} : { icon: isChosen ? "check" : "bot" })} current={isChosen} disabled={isLocked} onPress={() => chooseModel(role, index, option)}>
      <IconTitleRow
        icon={icon} title={modelName(option)} titleSize="xs" titleWeight={isChosen ? "semibold" : "regular"} meta={(isSearch ? [agentLabel(option.agent), badge].filter(Boolean).join(" · ") : badge) ?? null}
        right={isChosen ? <StatusPill tone="accent" label={m.common_current({}, { locale })} /> : null}
      />
    </ListItem>
  );
}
function ModelList({ agent, options, ...props }: CandidateProps & { readonly agent: string; readonly options: readonly ModelOptionView[] }) {
  const { view, role, title, index, candidate, picker } = props, { host: { locale, isLocked }, models: { models, loading } } = view, lo = { locale }, place = { role: title, index: String(index + 1) }, isSearch = picker.query.trim() !== "", { model } = candidate;
  if (models.length === 0 && !loading) return <Input label={m.settings_cand_model_id_aria(place, lo)} labelHidden value={model} placeholder={m.settings_cand_model_placeholder({}, lo)} disabled={isLocked} onChange={(value: string) => patchCandidate(role, index, () => ({ agent, model: value }))} />;
  if (options.length === 0 && (isSearch || !model)) {
    const isExplained = !isSearch && issueOf(view, agent) !== null;
    return <Box maxHeight={200} scroll="y">{isExplained ? null : <Muted>{loading ? m.settings_cand_loading_models({}, lo) : m.settings_cand_no_match({}, lo)}</Muted>}</Box>;
  }
  const isUnlisted = !isSearch && agent === candidate.agent && model !== "" && !options.some((option) => isSameModel(option, candidate));
  return (
    <Box maxHeight={200} scroll="y">
      <List label={m.settings_cand_options_aria(place, lo)}>
        {isUnlisted ? <ListItem key={`cur-${candidate.agent}-${model}`} title={model} description={m.settings_cand_current_cfg({}, lo)} icon="check" current disabled={isLocked} onPress={() => {}} /> : null}
        {options.map((option) => <ModelRow key={option.id} option={option} isSearch={isSearch} {...props} />)}
      </List>
    </Box>
  );
}
function EffortChoice({ view: { host: { isLocked: disabled } }, role, index, candidate, info: { efforts } }: CandidateProps) {
  const items = efforts.map((effort) => ({ id: effort, label: effort, active: candidate.effort === effort, disabled, onPress: () => patchCandidate(role, index, () => ({ effort })) })), columns = efforts.length;
  if (columns === 2 || columns === 3 || columns === 4) return <Segmented columns={columns} items={items} />;
  return <HRow wrap>{items.map(({ id, onPress }) => <Btn key={id} v="outline" disabled={disabled} onPress={onPress}>{id}</Btn>)}</HRow>;
}

/** Chooses the model and the effort of one candidate. */
export function CandidatePicker(props: CandidateProps) {
  const { view, role, title, index, candidate, picker } = props, { host: { locale, isLocked }, models: { models, loading }, draft } = view, lo = { locale }, place = { role: title, index: String(index + 1) }, isSearch = picker.query.trim() !== "";
  const agent = picker.agent || candidate.agent, options = findModels(models, agent, picker.query);
  return (
    <Box {...CARD}>
      <HRow>
        <Grow><Input type="search" label={m.settings_cand_search_aria(place, lo)} labelHidden value={picker.query} placeholder={m.settings_cand_search_placeholder({}, lo)} disabled={isLocked} onChange={(query: string) => patchPicker({ query })} /></Grow>
        <GhostIcon icon="refresh" label={m.settings_cand_refresh_models_aria({}, lo)} tooltip={m.settings_cand_refresh_models_tip({}, lo)} disabled={loading} onPress={() => void loadModels(true)} />
        <GhostIcon icon="close" label={m.settings_cand_picker_close_aria({}, lo)} tooltip={m.common_collapse({}, lo)} onPress={closePicker} />
      </HRow>
      <HRow wrap>{pickerAgents(models, draft[role]).map((id) => <Btn key={id} v={!isSearch && agent === id ? "solid" : "ghost"} disabled={isLocked} onPress={() => patchPicker({ agent: id, query: "" })}>{agentLabel(id)}</Btn>)}</HRow>
      {isSearch ? null : <IssueNote view={view} agent={agent} hasModels={options.length > 0} />}
      <ModelList {...props} agent={agent} options={options} />
      <Separator />
      <SplitRow><NoShrink><Muted>{m.settings_cand_effort({}, lo)}</Muted></NoShrink><EffortChoice {...props} /></SplitRow>
    </Box>
  );
}
