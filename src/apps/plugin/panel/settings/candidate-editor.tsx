import { Box, List, ListItem, read, Row, Select, Separator, Stack, Text } from "orca";
import { m } from "../../i18n/index.js";
import { patchDraft } from "../flow/draft.js";
import { normalizeFamilyMode, type RoleKey } from "../policy/draft.js";
import { pickerAtom } from "../state/atoms.js";
import { IconTitleRow, modelIconPath, OWLGATE_ICON_PATH } from "../ui/cards.js";
import { Btn, GhostIcon, Grow, HRow, Muted, NoShrink, SplitRow } from "../ui/layout.js";
import type { SettingsView } from "../view/settings-view.js";
import { CandidatePicker, type CandidateProps } from "./candidate-picker.js";
import { addCandidate, describeCandidate, moveCandidate, removeCandidate, togglePicker } from "./candidates.js";
import { EDITING } from "../ui/surfaces.js";
import { SourceReset } from "./source-reset.js";

function OrderButtons({ view: { host: { locale, isLocked }, draft }, role, title, index }: CandidateProps) {
  const lo = { locale }, place = { role: title, index: String(index + 1) };
  return (
    <NoShrink>
      <HRow>
        <GhostIcon icon="collapse" label={m.settings_cand_move_up_aria(place, lo)} tooltip={m.settings_cand_move_up_tip({}, lo)} disabled={isLocked || index === 0} onPress={() => moveCandidate(role, index, -1)} />
        <GhostIcon icon="expand" label={m.settings_cand_move_down_aria(place, lo)} tooltip={m.settings_cand_move_down_tip({}, lo)} disabled={isLocked || index === draft[role].length - 1} onPress={() => moveCandidate(role, index, 1)} />
        <GhostIcon icon="delete" label={m.settings_cand_delete_aria(place, lo)} tooltip={m.settings_cand_delete_tip({}, lo)} disabled={isLocked} onPress={() => removeCandidate(role, index)} />
      </HRow>
    </NoShrink>
  );
}
function CandidateRow(props: CandidateProps) {
  const { view: { host: { locale, isLocked, isDark }, draft }, role, title, index, candidate, info: { name, meta, warning }, picker: { open } } = props, lo = { locale }, isOpen = open?.role === role && open.index === index, isFirst = index === 0;
  return (
    <>
      <HRow>
        <Text size="xs" muted weight="regular">{index + 1}</Text>
        <Box grow minWidth={0} {...(isOpen ? EDITING : {})}>
          <List label={m.settings_cand_list_aria({ role: title, index: String(index + 1) }, lo)}>
            {/* A row that is only read is not pale. */}
            <ListItem current={isOpen} {...(isLocked ? {} : { onPress: () => togglePicker(role, index, candidate.agent) })}>
              <IconTitleRow
                icon={modelIconPath(candidate.agent, candidate.model, isDark) ?? OWLGATE_ICON_PATH} title={name} titleSize="xs" titleWeight="medium" {...(isFirst ? { badge: m.settings_cand_primary({}, lo), badgeTone: isOpen ? "accent" : "neutral" } : {})}
                meta={meta} warnMeta={warning} right={isOpen ? <NoShrink><Text size="xs" tone="accent">{m.common_collapse({}, lo)}</Text></NoShrink> : null}
              />
            </ListItem>
          </List>
        </Box>
        {isOpen ? null : <OrderButtons {...props} />}
      </HRow>
      {isOpen ? <CandidatePicker {...props} /> : null}
      {index < draft[role].length - 1 ? <Separator /> : null}
    </>
  );
}

const ROLES = { reviewer: { title: "Reviewer", family: "reviewerFamily", about: m.settings_reviewer_desc }, oracle: { title: "Oracle", family: "oracleFamily", about: m.settings_oracle_desc } } as const;
/** The models that a role may use. */
export function CandidateEditor({ view, role }: { readonly view: SettingsView; readonly role: RoleKey }) {
  const { host: { locale, isLocked }, draft } = view, lo = { locale }, { title, family, about } = ROLES[role], picker = read(pickerAtom);
  const families = [{ value: "prefer_cross", label: m.policy_family_prefer({}, lo) }, { value: "require_cross", label: m.policy_family_require({}, lo) }, { value: "any", label: m.policy_family_any({}, lo) }];
  return (
    <Stack key={role} gap="xs">
      <SplitRow>
        <HRow><Text size="sm" weight="semibold">{title}</Text><Muted>{about({}, lo)}</Muted></HRow>
        <SourceReset view={view} keys={[`roles.${role}`, `cross_family.${role}`]} />
      </SplitRow>
      <SplitRow>
        <Grow><Muted>{m.settings_cand_subtitle({}, lo)}</Muted></Grow>
        <Box maxWidth={152} shrink={false}><Select label={m.settings_cand_family_aria({ role: title }, lo)} labelHidden value={draft[family]} options={families} disabled={isLocked} onChange={(value: string) => patchDraft({ [family]: normalizeFamilyMode(value) })} /></Box>
      </SplitRow>
      {draft[role].map((candidate, index) => <Stack key={`${role}-${index}`} gap="xs"><CandidateRow view={view} role={role} title={title} index={index} candidate={candidate} info={describeCandidate(view, candidate)} picker={picker} /></Stack>)}
      <Row><Btn icon="add" disabled={isLocked} onPress={() => addCandidate(role)}>{m.settings_add_candidate({}, lo)}</Btn></Row>
    </Stack>
  );
}
