import { Box, Button, Code, CodeView, Collapsible, Input, List, ListItem, read, Row, Separator, Stack, Switch, Text } from "orca";
import { m, type SupportedLocale } from "../../i18n/index.js";
import type { RubricCatalogItemView } from "../../views/snapshot.js";
import { patchDraft } from "../flow/draft.js";
import { openFile } from "../flow/navigation.js";
import { createRubric, patchRubricsView, readRubricsView } from "../flow/rubrics.js";
import {
  computeRubricsBudgetSummary, findDuplicateCustomRubricSlugs, formatRubricDisplay, formatRubricsBudgetHint, formatRubricsSectionSummary, getEffectiveRubricEnforcement, getEffectiveRubricPaths, groupRubricsCatalog, isRubricNameShared, type RubricEnforcement, rubricStageLabel,
} from "../policy/rubrics.js";
import { checkSeedAtom, draftAtom, type RubricsView } from "../state/atoms.js";
import { SectionCard } from "../ui/cards.js";
import { CARD, disclosure } from "../ui/surfaces.js";
import { Btn, GhostIcon, Grow, HRow, Muted, NoShrink, Segmented, SplitRow } from "../ui/layout.js";
import { isOverridden, type SettingsView } from "../view/settings-view.js";
import { SourceReset } from "./source-reset.js";

/** The rules that a review follows, and how strict each one is. */
const isBuiltIn = ({ namespace }: RubricCatalogItemView): boolean => namespace === "owlgate";
const LEVELS: Readonly<Record<RubricEnforcement, typeof m.rubrics_enforcement_off>> = { off: m.rubrics_enforcement_off, blocking: m.rubrics_enforcement_blocking, advisory: m.rubrics_enforcement_advisory };
const ORIGINS: Readonly<Record<string, typeof m.rubrics_source_repo>> = { owlgate: m.rubrics_source_builtin, user: m.rubrics_source_global };
const originOf = ({ namespace }: RubricCatalogItemView, locale: SupportedLocale): string => (ORIGINS[namespace] ?? m.rubrics_source_repo)({}, { locale });
function setLevel(id: string, enforcement: RubricEnforcement): void {
  const { rubrics } = read(draftAtom);
  patchDraft({ rubrics: { ...rubrics, items: { ...rubrics.items, [id]: { ...rubrics.items[id], enforcement } } } });
}

interface RowProps { readonly view: SettingsView; readonly item: RubricCatalogItemView; readonly isOpen: boolean; /** Two rubrics have the same name, so each one also shows where it comes from. */ readonly isNameShared: boolean }
function detailsLine(item: RubricCatalogItemView, locale: SupportedLocale): string {
  const { roles, stages, hasPrecheck, estimatedTokens } = item, lo = { locale }, isOwn = !isBuiltIn(item), roleNames = roles.map((role) => (role === "oracle" ? "Oracle" : "Reviewer")).join(" · ") || m.rubrics_unknown_role({}, lo);
  const notes = [isOwn ? originOf(item, locale) : null, isOwn || roles.includes("oracle") ? stages.map((stage) => rubricStageLabel(stage, locale)).join(" · ") : null, hasPrecheck ? m.rubrics_precheck_tag({}, lo) : null].filter((note) => note !== null);
  return [m.rubrics_meta_roles_tokens({ roles: roleNames, tokens: String(estimatedTokens) }, lo), ...notes].join(" · ");
}
function RubricDetails({ view, item }: RowProps) {
  const { host: { locale, hostId, isLocked: disabled }, edited: { isGlobal }, draft, repo } = view, lo = { locale }, { id, sourcePath, stages, preview } = item, level = getEffectiveRubricEnforcement(draft.rubrics, item), canOpen = hostId === "local" && repo?.path && sourcePath;
  const levels = (["advisory", "blocking"] as const).map((value) => ({ id: value, label: LEVELS[value]({}, lo), active: level === value, disabled, onPress: () => setLevel(id, value) }));
  return (
    <Box {...CARD}>
      <Stack gap="xs">
        {level === "off" ? null : <SplitRow><Text size="xs">{m.rubrics_enforcement_label({}, lo)}</Text><Segmented items={levels} /></SplitRow>}
        <SplitRow><Grow><Code>{id}</Code></Grow>{isGlobal ? null : <NoShrink><SourceReset view={view} keys={[`rubrics.items.${id}`]} /></NoShrink>}</SplitRow>
        <Muted>{detailsLine(item, locale)}</Muted>
        <SplitRow>
          <Grow><Muted>{m.rubrics_meta_source({ path: sourcePath }, lo)}</Muted></Grow>
          {isBuiltIn(item) ? null : <NoShrink>{canOpen ? <Button variant="ghost" tone="accent" size="xs" onPress={() => void openFile(repo.path, sourcePath, null)}>{m.rubrics_open_file({}, lo)}</Button> : <Muted>{m.rubrics_remote_local_only({}, lo)}</Muted>}</NoShrink>}
        </SplitRow>
        <Muted>{stages.includes("review") ? m.rubrics_meta_paths({ paths: getEffectiveRubricPaths(draft.rubrics, item).join(", ") }, lo) : m.rubrics_meta_paths_nondiff({}, lo)}</Muted>
        {preview ? <CodeView code={preview} language="markdown" /> : null}
      </Stack>
    </Box>
  );
}
function RubricRow(props: RowProps & { readonly shared: ReadonlySet<string> }) {
  const { view, item, isOpen, isNameShared, shared } = props, { host: { locale, isLocked }, draft } = view, lo = { locale }, { id, defaultEnforcement } = item, level = getEffectiveRubricEnforcement(draft.rubrics, item), isBlocking = level === "blocking", { title, description } = formatRubricDisplay(item, locale, shared);
  return (
    <>
      <Switch label={title} checked={level !== "off"} disabled={isLocked} onChange={(isOn: boolean) => setLevel(id, !isOn ? "off" : defaultEnforcement === "off" ? "advisory" : defaultEnforcement)} />
      <List label={`rubric:${id}`}>
        <ListItem icon={disclosure(isOpen)} current={isOpen} disabled={isLocked} onPress={() => patchRubricsView({ expandedId: isOpen ? null : id })}>
          <SplitRow align="start">
            <Grow><Text size="xs" muted>{description}</Text></Grow>
            <NoShrink>
              <HRow>
                {isBuiltIn(item) || isNameShared ? null : <Muted>{originOf(item, locale)}</Muted>}
                {isOverridden(view, `rubrics.items.${id}`) ? <Text size="xs" tone="accent">{m.rubrics_override_indicator({}, lo)}</Text> : null}
                <Text size="xs" tone={isBlocking ? "accent" : "neutral"} muted={!isBlocking}>{LEVELS[level]({}, lo)}</Text>
              </HRow>
            </NoShrink>
          </SplitRow>
        </ListItem>
      </List>
      {isOpen ? <RubricDetails {...props} /> : null}
    </>
  );
}
function RubricList({ view, items, expandedId }: { readonly view: SettingsView; readonly items: readonly RubricCatalogItemView[]; readonly expandedId: string | null }) {
  const shared = findDuplicateCustomRubricSlugs(view.host.snap?.rubricsCatalog ?? []);
  return items.map((item, index) => (
    <Stack key={item.id} gap="none">
      {index > 0 ? <Separator /> : null}
      <RubricRow view={view} item={item} isOpen={expandedId === item.id} isNameShared={isRubricNameShared(item, shared)} shared={shared} />
    </Stack>
  ));
}

/** The owner can ask to see each plan before the work starts. CLIs before 5 do not know that. */
function ConfirmPlans({ view, isHelpOpen }: { readonly view: SettingsView; readonly isHelpOpen: boolean }) {
  const { host: { locale, hostId, label, cli, isLocked }, edited: { isGlobal }, draft } = view, lo = { locale }, isTooOld = hostId !== "local" && cli.isOld, about = m.settings_confirm_plans_desc({}, lo);
  return (
    <>
      <SplitRow>
        <Muted>{m.rubrics_group_oracle({}, lo)}</Muted>
        <GhostIcon icon="info" label={m.settings_confirm_plans_help({}, lo)} tooltip={about} onPress={() => patchRubricsView({ helpOpen: !isHelpOpen })} />
      </SplitRow>
      <Switch label={m.settings_confirm_plans_label({}, lo)} checked={draft.confirmPlans} disabled={isLocked || isTooOld} onChange={(confirmPlans: boolean) => patchDraft({ confirmPlans })} />
      {isGlobal ? null : <Row><SourceReset view={view} keys={["oracle.confirm_plans"]} /></Row>}
      {isHelpOpen ? <Muted>{about}</Muted> : null}
      {isTooOld ? <Text size="xs" tone="warning">{m.settings_confirm_plans_cli_old({ host: label }, lo)}</Text> : null}
      <Separator />
    </>
  );
}
/** How much of each prompt the rubrics fill. */
function Usage({ budget, isOpen, locale }: { readonly budget: ReturnType<typeof computeRubricsBudgetSummary>; readonly isOpen: boolean; readonly locale: SupportedLocale }) {
  const lo = { locale }, hint = formatRubricsBudgetHint(budget, locale), { overBudget, byStage, maxTokensPerStage } = budget;
  return (
    <>
      <List label={m.rubrics_usage({}, lo)}>
        <ListItem icon={disclosure(isOpen)} current={isOpen} onPress={() => patchRubricsView({ usageOpen: !isOpen })}>
          <SplitRow wrap>
            <NoShrink><Muted>{m.rubrics_usage({}, lo)}</Muted></NoShrink>
            {hint ? <Text size="xs" tone={overBudget ? "warning" : "neutral"} muted={!overBudget}>{hint}</Text> : null}
          </SplitRow>
        </ListItem>
      </List>
      {isOpen ? (
        <Stack gap="xs">
          <SplitRow><Grow><Muted>{m.rubrics_baseline_title({}, lo)}</Muted></Grow><NoShrink><Muted>{m.rubrics_baseline_always({}, lo)}</Muted></NoShrink></SplitRow>
          {byStage.map(({ stage, tokens }) => <SplitRow key={stage}><Muted>{rubricStageLabel(stage, locale)}</Muted><Muted>{`${tokens}/${maxTokensPerStage} tok`}</Muted></SplitRow>)}
          <Muted>{m.rubrics_usage_note({}, lo)}</Muted>
        </Stack>
      ) : null}
    </>
  );
}
function NewRubric({ view: { host: { locale, hostId, isLocked }, repo }, shown: { newOpen, newSlug }, canAccent }: { readonly view: SettingsView; readonly shown: RubricsView; readonly canAccent: boolean }) {
  const lo = { locale }, label = m.rubrics_new_placeholder({}, lo);
  if (hostId !== "local" || !repo?.path) return <Muted>{`${m.rubrics_new_template({}, lo)} · ${m.rubrics_remote_local_only({}, lo)}`}</Muted>;
  if (!newOpen) return <Btn disabled={isLocked} onPress={() => patchRubricsView({ newOpen: true })}>{m.rubrics_new_template({}, lo)}</Btn>;
  return (
    <Row gap="xs">
      <Box grow minWidth={0}><Input label={label} labelHidden value={newSlug} placeholder={label} disabled={isLocked} onChange={(slug: string) => patchRubricsView({ newSlug: slug })} /></Box>
      <Btn {...(canAccent ? { v: "solid", tone: "accent" } : { v: "outline" })} disabled={isLocked || !newSlug.trim()} onPress={() => void createRubric(repo.path)}>{m.rubrics_new_create({}, lo)}</Btn>
      <Btn onPress={() => patchRubricsView({ newOpen: false, newSlug: "" })}>{m.common_cancel({}, lo)}</Btn>
    </Row>
  );
}

export function RubricsSection({ view, canAccent }: { readonly view: SettingsView; readonly canAccent: boolean }) {
  const { host: { snap, locale }, draft } = view, lo = { locale }, catalog = snap?.rubricsCatalog ?? [], shown = readRubricsView(), { group, expandedId } = shown, groups = groupRubricsCatalog(catalog), { [group]: items, unassigned } = groups, budget = computeRubricsBudgetSummary(catalog, draft.rubrics);
  const tabs = ([["reviewer", "Reviewer"], ["oracle", "Oracle"], ["shared", m.rubrics_shared({}, lo)]] as const).map(([id, label]) => ({ id, label, active: group === id, onPress: () => patchRubricsView({ group: id }) }));
  return (
    <SectionCard fold>
      <Collapsible title={m.rubrics_title({}, lo)} description={formatRubricsSectionSummary(budget.activeCount, draft.confirmPlans, locale)} defaultOpen={Boolean(read(checkSeedAtom)?.rubricOpen)}>
        <Stack gap="xs">
          <Segmented columns={3} items={tabs} />
          {group === "oracle" ? <ConfirmPlans view={view} isHelpOpen={shown.helpOpen} /> : <Muted>{group === "shared" ? m.rubrics_group_shared({}, lo) : m.rubrics_group_reviewer({}, lo)}</Muted>}
          {items.length > 0 ? <RubricList view={view} items={items} expandedId={expandedId} /> : <Muted>{m.rubrics_empty_group({}, lo)}</Muted>}
          {unassigned.length > 0 ? <><Separator /><Muted>{m.rubrics_unknown_role({}, lo)}</Muted><RubricList view={view} items={unassigned} expandedId={expandedId} /></> : null}
          <Separator />
          <Usage budget={budget} isOpen={shown.usageOpen} locale={locale} />
          {catalog.length > 0 ? <NewRubric view={view} shown={shown} canAccent={canAccent} /> : null}
        </Stack>
      </Collapsible>
    </SectionCard>
  );
}
