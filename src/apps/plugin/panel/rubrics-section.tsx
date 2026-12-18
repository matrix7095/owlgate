import { Box, Button, Code, CodeView, Collapsible, Input, List, ListItem, plugin, Row, Separator, Stack, Switch, Text, type OrcaNode } from "orca";
import { m, type SupportedLocale } from "../i18n/index.js";
import type { RubricCatalogItemView, V1OpenFileResponse, V1PanelSnapshot } from "../v1-panel-service.js";
import type { DraftState } from "./policy-draft.js";
import { Btn, Grow, HRow, Muted, NoShrink, PICKER_BOX, SplitRow, type NoticeView } from "./primitives.js";
import {
  computeRubricsBudgetSummary, findDuplicateCustomRubricSlugs, formatRubricDisplay,
  formatRubricsSectionSummary, getEffectiveRubricEnforcement, getEffectiveRubricPaths,
  groupRubricsCatalog, RUBRIC_NEAR_BUDGET_RATIO, rubricStageLabel, type RubricEnforcement, type RubricsDraftState,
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
  readonly expandedId: string | null;
  readonly newOpen: boolean;
  readonly newSlug: string;
  readonly locale: SupportedLocale;
  readonly renderSourceBadgeOrReset: (keys: readonly string[], disabled: boolean) => OrcaNode;
  readonly readLatestRubrics: () => RubricsDraftState;
  readonly readNewSlug: () => string;
  readonly setExpandedId: (id: string | null) => void;
  readonly setNewOpen: (open: boolean) => void;
  readonly setNewSlug: (slug: string) => void;
  readonly patchDraft: (update: Partial<DraftState>) => void;
  readonly applySnapshot: (snap: V1PanelSnapshot) => void;
  readonly setNotice: (notice: NoticeView) => void;
}) {
  const {
    rubricsCatalog, rubricsDraft, fieldSources, isGlobalScope, hostId, activeRepoScopeKey,
    locked, suppressAccentPrimary, expandedId, newOpen, newSlug, locale,
    renderSourceBadgeOrReset, readLatestRubrics, readNewSlug,
    setExpandedId, setNewOpen, setNewSlug, patchDraft, applySnapshot, setNotice,
  } = p;
  if (rubricsCatalog.length === 0) return null;
  const lo = { locale };
  const groupedRubrics = groupRubricsCatalog(rubricsCatalog);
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
  const nearStage = rubricStats.overBudget ? undefined
    : rubricStats.byStage.find((s) => s.tokens >= rubricStats.maxTokensPerStage * RUBRIC_NEAR_BUDGET_RATIO);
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
          <ListItem current={isOpen} disabled={locked} onPress={() => setExpandedId(isOpen ? null : item.id)}>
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
              <Muted>{`${m.rubrics_meta_roles_tokens({ roles: item.roles.map((r) => (r === "oracle" ? "Oracle" : "Reviewer")).join(" · "), tokens: String(item.estimatedTokens) }, lo)}${detailMetaParts.length > 1 ? ` · ${detailMetaParts.slice(0, -1).join(" · ")}` : ""}`}</Muted>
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
        description={formatRubricsSectionSummary(rubricsCatalog, rubricsDraft, locale)}
        defaultOpen={false}
      >
        <Stack gap="xs">
          <SplitRow>
            <Grow><Muted>{m.rubrics_baseline_title({}, lo)}</Muted></Grow>
            <NoShrink><Muted>{m.rubrics_baseline_always({}, lo)}</Muted></NoShrink>
          </SplitRow>
          {rubricStats.byStage.map((s) => (
            <SplitRow key={`stage:${s.stage}`}>
              <NoShrink><Box width={44}><Muted>{stageLabel(s.stage)}</Muted></Box></NoShrink>
              <Grow>
                <Box background="muted" radius="full" height={4}>
                  <Box background="neutral" radius="full" height={4} width={`${Math.min(100, Math.round((s.tokens / rubricStats.maxTokensPerStage) * 100))}%`} />
                </Box>
              </Grow>
              <NoShrink><Muted>{`${s.tokens}/${rubricStats.maxTokensPerStage}`}</Muted></NoShrink>
            </SplitRow>
          ))}
          {rubricStats.overBudget ? (
            <Text size="xs" tone="warning">{m.rubrics_over_budget({ tokens: String(rubricStats.maxStageTokens), max: String(rubricStats.maxTokensPerStage) }, lo)}</Text>
          ) : nearStage ? <Muted>{m.rubrics_near_budget({ stage: stageLabel(nearStage.stage) }, lo)}</Muted> : null}
          {groupedRubrics.reviewerBuiltin.length > 0 ? (
            <>
              <Separator />
              <Muted>{m.rubrics_group_reviewer({}, lo)}</Muted>
              {groupedRubrics.reviewerBuiltin.map((item, idx) => renderRubricRow(item, idx))}
            </>
          ) : null}
          {groupedRubrics.oracleBuiltin.length > 0 ? (
            <>
              <Separator />
              <Muted>{m.rubrics_group_oracle({}, lo)}</Muted>
              {groupedRubrics.oracleBuiltin.map((item, idx) => renderRubricRow(item, idx))}
            </>
          ) : null}
          <Separator />
          <Muted>{m.rubrics_group_custom({}, lo)}</Muted>
          {groupedRubrics.custom.length > 0
            ? groupedRubrics.custom.map((item, idx) => renderRubricRow(item, idx))
            : <Muted>{m.rubrics_empty_custom({}, lo)}</Muted>}
          <Separator />
          {isLocalHost && activeRepoScopeKey ? (
            newOpen ? (
              <Row gap="xs">
                <Box grow minWidth={0}>
                  <Input
                    label={m.rubrics_new_placeholder({}, lo)}
                    labelHidden
                    value={newSlug}
                    placeholder={m.rubrics_new_placeholder({}, lo)}
                    disabled={locked}
                    onChange={(v: string) => setNewSlug(v)}
                  />
                </Box>
                <Btn
                  v={suppressAccentPrimary ? "outline" : "solid"}
                  {...(suppressAccentPrimary ? {} : { tone: "accent" as const })}
                  disabled={locked || !newSlug.trim()}
                  onPress={() => {
                    const slug = readNewSlug().trim();
                    if (!slug) return;
                    void plugin.request<{ readonly ok: boolean; readonly id?: string; readonly error?: string; readonly snapshot?: V1PanelSnapshot }>(
                      "v1.rubrics.createTemplate",
                      { hostId, repoRoot: activeRepoScopeKey, slug, locale },
                    ).then((res) => {
                      if (res?.ok) {
                        setNewSlug("");
                        setNewOpen(false);
                        if (res.snapshot) applySnapshot(res.snapshot);
                        setNotice({ tone: "success", text: m.rubrics_created_notice({ id: res.id ?? slug }, lo) });
                      } else {
                        setNotice({ tone: "danger", text: res?.error ?? m.common_operation_failed({}, lo) });
                      }
                    }).catch((err) => {
                      setNotice({ tone: "danger", text: err instanceof Error ? err.message : m.common_operation_failed({}, lo) });
                    });
                  }}
                >
                  {m.rubrics_new_create({}, lo)}
                </Btn>
                <Btn onPress={() => { setNewOpen(false); setNewSlug(""); }}>{m.common_cancel({}, lo)}</Btn>
              </Row>
            ) : (
              <Btn disabled={locked} onPress={() => setNewOpen(true)}>{m.rubrics_new_template({}, lo)}</Btn>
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
