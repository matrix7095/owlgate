import { Box, Button, Code, CodeView, Collapsible, Input, List, ListItem, plugin, Row, Separator, Stack, Switch, Text, type OrcaNode } from "orca";
import { m, type SupportedLocale } from "../i18n/index.js";
import type { RubricCatalogItemView, V1OpenFileResponse, V1PanelSnapshot } from "../v1-panel-service.js";
import type { RubricsView } from "./panel-store.js";
import type { DraftState } from "./policy-draft.js";
import { Btn, GhostIcon, Grow, HRow, Muted, NoShrink, PICKER_BOX, SplitRow, type NoticeView } from "./primitives.js";
import {
  computeRubricsBudgetSummary, findDuplicateCustomRubricSlugs, formatRubricDisplay,
  formatRubricsSectionSummary, getEffectiveRubricEnforcement, getEffectiveRubricPaths,
  formatRubricsBudgetHint, groupRubricsCatalog, rubricStageLabel, type RubricEnforcement, type RubricsDraftState,
} from "./rubrics.js";
import { Segmented } from "./timeline.js";

export function RubricsSection(p: {
  readonly rubricsCatalog: readonly RubricCatalogItemView[];
  readonly rubricsDraft: RubricsDraftState;
  readonly fieldSources: Readonly<Record<string, string>> | undefined;
  readonly isGlobalScope: boolean;
  readonly hostId: string;
  readonly activeRepoScopeKey: string | null;
  readonly locked: boolean;
  readonly suppressAccentPrimary: boolean;
  readonly view: RubricsView;
  readonly updateView: (patch: Partial<RubricsView>) => void;
  readonly confirmPlans: boolean;
  readonly confirmPlansCliOldHost: string | null;
  readonly locale: SupportedLocale;
  readonly renderSourceBadgeOrReset: (keys: readonly string[], disabled: boolean) => OrcaNode;
  readonly readLatestRubrics: () => RubricsDraftState;
  readonly readNewSlug: () => string;
  readonly isCurrentScope: () => boolean;
  readonly patchDraft: (update: Partial<DraftState>) => void;
  readonly applySnapshot: (snap: V1PanelSnapshot) => void;
  readonly setNotice: (notice: NoticeView) => void;
}) {
  const {
    rubricsCatalog, rubricsDraft, fieldSources, isGlobalScope, hostId, activeRepoScopeKey,
    locked, suppressAccentPrimary, view, updateView, locale, confirmPlans, confirmPlansCliOldHost,
    renderSourceBadgeOrReset, readLatestRubrics, readNewSlug,
    patchDraft, applySnapshot, setNotice,
  } = p;
  const { group, expandedId, newOpen, newSlug } = view;
  const lo = { locale };
  const groups = groupRubricsCatalog(rubricsCatalog);
  const items = groups[group];
  const duplicateCustomSlugs = findDuplicateCustomRubricSlugs(rubricsCatalog);
  const rubricStats = computeRubricsBudgetSummary(rubricsCatalog, rubricsDraft);
  const isLocalHost = hostId === "local";

  const setRubricEnforcement = (id: string, nextEnf: RubricEnforcement) => {
    const cur = readLatestRubrics();
    const prevEntry = cur.items[id] ?? {};
    patchDraft({
      rubrics: {
        ...cur,
        items: { ...cur.items, [id]: { ...prevEntry, enforcement: nextEnf } },
      },
    });
  };
  const stageLabel = (st: string): string => rubricStageLabel(st, locale);
  const hint = formatRubricsBudgetHint(rubricStats, locale);
  const sourceTag = (ns: string): string =>
    ns === "owlgate" ? m.rubrics_source_builtin({}, lo)
      : ns === "user" ? m.rubrics_source_global({}, lo)
        : m.rubrics_source_repo({}, lo);
  const enfLabel = (enf: RubricEnforcement): string =>
    enf === "off" ? m.rubrics_enforcement_off({}, lo)
      : enf === "blocking" ? m.rubrics_enforcement_blocking({}, lo)
        : m.rubrics_enforcement_advisory({}, lo);

  const renderRubricRow = (item: RubricCatalogItemView, idx: number) => {
    const enf = getEffectiveRubricEnforcement(rubricsDraft, item);
    const isOn = enf !== "off";
    const isOpen = expandedId === item.id;
    const display = formatRubricDisplay(item, locale, duplicateCustomSlugs);
    const stagesText = item.stages.map(stageLabel).join(" · ");
    const roles = item.roles.map((r) => (r === "oracle" ? "Oracle" : "Reviewer")).join(" · ") || m.rubrics_unknown_role({}, lo);
    const effPaths = getEffectiveRubricPaths(rubricsDraft, item);
    const isRepoOverridden = !isGlobalScope && fieldSources?.[`rubrics.items.${item.id}`] === "repo";
    const detailMetaParts = [
      ...(item.namespace !== "owlgate" ? [sourceTag(item.namespace)] : []),
      ...(item.roles.includes("oracle") || item.namespace !== "owlgate" ? [stagesText] : []),
      ...(item.hasPrecheck ? [m.rubrics_precheck_tag({}, lo)] : []),
      `${item.estimatedTokens} tok`,
    ];
    const canOpenLocal = isLocalHost && item.namespace !== "owlgate" && Boolean(activeRepoScopeKey) && Boolean(item.sourcePath);
    return (
      <Stack key={item.id} gap="none">
        {idx > 0 ? <Separator /> : null}
        <Switch
          label={display.title}
          checked={isOn}
          disabled={locked}
          onChange={(checked: boolean) => setRubricEnforcement(item.id, checked ? (item.defaultEnforcement === "off" ? "advisory" : item.defaultEnforcement) : "off")}
        />
        <List label={`rubric:${item.id}`}>
          <ListItem current={isOpen} disabled={locked} onPress={() => updateView({ expandedId: isOpen ? null : item.id })}>
            <SplitRow align="start">
              <Grow><Text size="xs" muted>{display.description}</Text></Grow>
              <NoShrink>
                <HRow>
                  {item.namespace !== "owlgate" && !duplicateCustomSlugs.has(item.id.replace(/^(?:repo|user)\//, "") || item.id) ? (
                    <Muted>{sourceTag(item.namespace)}</Muted>
                  ) : null}
                  {isRepoOverridden ? <Text size="xs" tone="accent">{m.rubrics_override_indicator({}, lo)}</Text> : null}
                  <Text size="xs" tone={enf === "blocking" ? "accent" : "neutral"} muted={enf !== "blocking"}>{enfLabel(enf)}</Text>
                  <Text size="xs" muted>{isOpen ? "▾" : "▸"}</Text>
                </HRow>
              </NoShrink>
            </SplitRow>
          </ListItem>
        </List>
        {isOpen ? (
          <Box {...PICKER_BOX}>
            <Stack gap="xs">
              {isOn ? (
                <SplitRow>
                  <Text size="xs">{m.rubrics_enforcement_label({}, lo)}</Text>
                  <Segmented
                    items={[
                      { id: "advisory", label: m.rubrics_enforcement_advisory({}, lo), active: enf === "advisory", disabled: locked, onPress: () => setRubricEnforcement(item.id, "advisory") },
                      { id: "blocking", label: m.rubrics_enforcement_blocking({}, lo), active: enf === "blocking", disabled: locked, onPress: () => setRubricEnforcement(item.id, "blocking") },
                    ]}
                  />
                </SplitRow>
              ) : null}
              <SplitRow>
                <Grow><Code>{item.id}</Code></Grow>
                {!isGlobalScope ? <NoShrink>{renderSourceBadgeOrReset([`rubrics.items.${item.id}`], locked)}</NoShrink> : null}
              </SplitRow>
              <Muted>{`${m.rubrics_meta_roles_tokens({ roles, tokens: String(item.estimatedTokens) }, lo)}${detailMetaParts.length > 1 ? ` · ${detailMetaParts.slice(0, -1).join(" · ")}` : ""}`}</Muted>
              <SplitRow>
                <Grow><Muted>{m.rubrics_meta_source({ path: item.sourcePath }, lo)}</Muted></Grow>
                {item.namespace !== "owlgate" ? (
                  <NoShrink>
                    {canOpenLocal ? (
                      <Button variant="ghost" tone="accent" size="xs" onPress={() => {
                        void plugin.request<V1OpenFileResponse>("v1.openFile", { hostId, worktreePath: activeRepoScopeKey!, file: item.sourcePath, locale });
                      }}>{m.rubrics_open_file({}, lo)}</Button>
                    ) : (
                      <Muted>{m.rubrics_remote_local_only({}, lo)}</Muted>
                    )}
                  </NoShrink>
                ) : null}
              </SplitRow>
              <Muted>{item.stages.includes("review") ? m.rubrics_meta_paths({ paths: effPaths.join(", ") }, lo) : m.rubrics_meta_paths_nondiff({}, lo)}</Muted>
              {item.preview ? <CodeView code={item.preview} language="markdown" /> : null}
            </Stack>
          </Box>
        ) : null}
      </Stack>
    );
  };

  return (
    <>
      <Collapsible
        title={m.rubrics_title({}, lo)}
        description={formatRubricsSectionSummary(rubricStats.activeCount, confirmPlans, locale)}
        defaultOpen={false}
      >
        <Stack gap="xs">
          <Segmented columns={3} items={[
            { id: "reviewer", label: "Reviewer", active: group === "reviewer", onPress: () => updateView({ group: "reviewer" }) },
            { id: "oracle", label: "Oracle", active: group === "oracle", onPress: () => updateView({ group: "oracle" }) },
            { id: "shared", label: m.rubrics_shared({}, lo), active: group === "shared", onPress: () => updateView({ group: "shared" }) },
          ]} />
          {group === "oracle" ? (
            <>
              <SplitRow>
                <Muted>{m.rubrics_group_oracle({}, lo)}</Muted>
                <GhostIcon icon="info" label={m.settings_confirm_plans_help({}, lo)} tooltip={m.settings_confirm_plans_desc({}, lo)}
                  onPress={() => updateView({ helpOpen: !view.helpOpen })} />
              </SplitRow>
              <Switch label={m.settings_confirm_plans_label({}, lo)} checked={confirmPlans}
                disabled={locked || Boolean(confirmPlansCliOldHost)} onChange={(checked: boolean) => patchDraft({ confirmPlans: checked })} />
              {!isGlobalScope ? <Row>{renderSourceBadgeOrReset(["oracle.confirm_plans"], locked)}</Row> : null}
              {view.helpOpen ? <Muted>{m.settings_confirm_plans_desc({}, lo)}</Muted> : null}
              {confirmPlansCliOldHost ? <Text size="xs" tone="warning">{m.settings_confirm_plans_cli_old({ host: confirmPlansCliOldHost }, lo)}</Text> : null}
              <Separator />
            </>
          ) : <Muted>{group === "shared" ? m.rubrics_group_shared({}, lo) : m.rubrics_group_reviewer({}, lo)}</Muted>}
          {items.length ? items.map(renderRubricRow) : <Muted>{m.rubrics_empty_group({}, lo)}</Muted>}
          {groups.unassigned.length ? (
            <>
              <Separator />
              <Muted>{m.rubrics_unknown_role({}, lo)}</Muted>
              {groups.unassigned.map(renderRubricRow)}
            </>
          ) : null}
          <Separator />
          <List label={m.rubrics_usage({}, lo)}>
            <ListItem current={view.usageOpen} onPress={() => updateView({ usageOpen: !view.usageOpen })}>
              <SplitRow wrap>
                <Grow>{hint ? <Text size="xs" tone={rubricStats.overBudget ? "warning" : "neutral"} muted={!rubricStats.overBudget}>{hint}</Text> : null}</Grow>
                <NoShrink><Muted>{m.rubrics_usage({}, lo)} {view.usageOpen ? "▾" : "▸"}</Muted></NoShrink>
              </SplitRow>
            </ListItem>
          </List>
          {view.usageOpen ? (
            <Stack gap="xs">
              <SplitRow>
                <Grow><Muted>{m.rubrics_baseline_title({}, lo)}</Muted></Grow>
                <NoShrink><Muted>{m.rubrics_baseline_always({}, lo)}</Muted></NoShrink>
              </SplitRow>
              {rubricStats.byStage.map((s) => (
                <SplitRow key={s.stage}>
                  <Muted>{stageLabel(s.stage)}</Muted>
                  <Muted>{`${s.tokens}/${rubricStats.maxTokensPerStage} tok`}</Muted>
                </SplitRow>
              ))}
              <Muted>{m.rubrics_usage_note({}, lo)}</Muted>
            </Stack>
          ) : null}
          {!rubricsCatalog.length ? null : isLocalHost && activeRepoScopeKey ? (
            newOpen ? (
              <Row gap="xs">
                <Box grow minWidth={0}>
                  <Input
                    label={m.rubrics_new_placeholder({}, lo)}
                    labelHidden
                    value={newSlug}
                    placeholder={m.rubrics_new_placeholder({}, lo)}
                    disabled={locked}
                    onChange={(v: string) => updateView({ newSlug: v })}
                  />
                </Box>
                <Btn
                  v={suppressAccentPrimary ? "outline" : "solid"}
                  {...(suppressAccentPrimary ? {} : { tone: "accent" as const })}
                  disabled={locked || !newSlug.trim()}
                  onPress={() => {
                    const slug = readNewSlug().trim();
                    if (!slug) return;
                    const stillEditing = () => p.isCurrentScope() && readNewSlug().trim() === slug;
                    void plugin.request<{ readonly ok: boolean; readonly id?: string; readonly error?: string; readonly snapshot?: V1PanelSnapshot }>(
                      "v1.rubrics.createTemplate",
                      { hostId, repoRoot: activeRepoScopeKey, slug, locale },
                    ).then((res) => {
                      if (!stillEditing()) return;
                      if (res?.ok) {
                        updateView({ newSlug: "", newOpen: false });
                        if (res.snapshot) applySnapshot(res.snapshot);
                        setNotice({ tone: "success", text: m.rubrics_created_notice({ id: res.id ?? slug }, lo) });
                      } else {
                        setNotice({ tone: "danger", text: res?.error ?? m.common_operation_failed({}, lo) });
                      }
                    }).catch((err) => {
                      if (!stillEditing()) return;
                      setNotice({ tone: "danger", text: err instanceof Error ? err.message : m.common_operation_failed({}, lo) });
                    });
                  }}
                >
                  {m.rubrics_new_create({}, lo)}
                </Btn>
                <Btn onPress={() => updateView({ newOpen: false, newSlug: "" })}>{m.common_cancel({}, lo)}</Btn>
              </Row>
            ) : (
              <Btn disabled={locked} onPress={() => updateView({ newOpen: true })}>{m.rubrics_new_template({}, lo)}</Btn>
            )
          ) : (
            <Muted>{`${m.rubrics_new_template({}, lo)} · ${m.rubrics_remote_local_only({}, lo)}`}</Muted>
          )}
        </Stack>
      </Collapsible>
      <Separator />
    </>
  );
}
