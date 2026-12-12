import { Box, Button, Input, List, ListItem, Row, Select, Separator, Stack, Text } from "orca";
import { m, type SupportedLocale } from "../i18n/index.js";
import { KNOWN_AGENTS } from "../policy-utils.js";
import type { OrcaAgentQuotaSnapshot } from "../../../ports/orca.js";
import type { ModelOptionView } from "../v1-panel-service.js";
import { agentLabel } from "./format.js";
import {
  normalizeFamilyMode, type CandidateDraft, type DraftState, type Effort, type ReviewerFamilyMode,
} from "./policy-draft.js";
import {
  Btn, GhostIcon, Grow, HRow, IconTitleRow, modelIconPath, Muted, NoShrink,
  OWLGATE_ICON_PATH, PICKER_BOX, SplitRow, StatusPill,
} from "./primitives.js";
import { classifyAgentCatalogIssue, evaluateCandidateQuotaHint, type QuotaDraftMap } from "./quota.js";
import { Segmented } from "./timeline.js";

export type RoleKey = "reviewer" | "oracle";
type ModelKind = "model" | "alias" | "group";

export interface PickerState {
  readonly open: { readonly role: RoleKey; readonly index: number } | null;
  readonly agent: string;
  readonly query: string;
}

export const CLOSED_PICKER: PickerState = { open: null, agent: "", query: "" };

const EFFORT_VALUES: readonly Effort[] = ["low", "medium", "high", "xhigh"];
const KIND_ORDER: Record<ModelKind, number> = { model: 0, alias: 1, group: 2 };

function getFamilyModeOptions(locale: SupportedLocale): readonly { readonly value: ReviewerFamilyMode; readonly label: string }[] {
  return [
    { value: "prefer_cross", label: m.policy_family_prefer({}, { locale }) },
    { value: "require_cross", label: m.policy_family_require({}, { locale }) },
    { value: "any", label: m.policy_family_any({}, { locale }) },
  ];
}

function getKindBadge(kind: ModelKind, locale: SupportedLocale): string | undefined {
  if (kind === "alias") return m.policy_kind_alias({}, { locale });
  if (kind === "group") return m.policy_kind_group({}, { locale });
  return undefined;
}

const modelKind = (opt: ModelOptionView): ModelKind =>
  opt.model.startsWith("group/") || opt.model.includes("/group/") ? "group"
    : !/\d/.test(opt.model) && !opt.model.includes("-") && !opt.model.includes("/") ? "alias" : "model";

export const sortModels = (list: readonly ModelOptionView[]): ModelOptionView[] =>
  [...list].sort((a, b) => KIND_ORDER[modelKind(a)] - KIND_ORDER[modelKind(b)]);

export const modelDisplayName = (opt: ModelOptionView): string =>
  (opt.label ?? opt.model).replace(/\s*·\s*routing group$/i, "").replace(/^Group\s+/i, "").trim() || opt.model;

export function filterModels(catalog: readonly ModelOptionView[], agent: string, query: string): readonly ModelOptionView[] {
  const q = query.trim().toLowerCase();
  return sortModels(
    q
      ? catalog.filter((opt) => [opt.agent, agentLabel(opt.agent), opt.model, opt.family, modelDisplayName(opt)].some((s) => s.toLowerCase().includes(q)))
      : catalog.filter((opt) => opt.agent === agent),
  );
}

export function SourceBadgeOrReset(p: {
  readonly isGlobalScope: boolean;
  readonly fieldSources: Readonly<Record<string, string>> | undefined;
  readonly keys: readonly string[];
  readonly disabled: boolean;
  readonly isDirty: boolean;
  readonly scopeLoading: boolean;
  readonly laneSaveInFlight: boolean;
  readonly locale: SupportedLocale;
  readonly onUnset: (keys: readonly string[]) => void;
}) {
  const lo = { locale: p.locale };
  if (p.isGlobalScope) return null;
  if (!p.keys.some((k) => p.fieldSources?.[k] === "repo")) return <Muted>{m.settings_inherit_global({}, lo)}</Muted>;
  return (
    <Button
      variant="ghost"
      tone="accent"
      size="xs"
      disabled={p.disabled || p.isDirty || p.scopeLoading || p.laneSaveInFlight}
      tooltip={p.isDirty ? m.settings_repo_override_reset_dirty_tip({}, lo) : m.settings_repo_override_reset_tip({}, lo)}
      onPress={() => p.onUnset(p.keys)}
    >
      {m.settings_repo_override_badge({}, lo)}
    </Button>
  );
}

export function CandidateEditor(p: {
  readonly role: RoleKey;
  readonly title: string;
  readonly roleDesc: string;
  readonly list: readonly CandidateDraft[];
  readonly familyMode: ReviewerFamilyMode;
  readonly quotaDraft: QuotaDraftMap;
  readonly quotaSnapshots: readonly OrcaAgentQuotaSnapshot[];
  readonly models: readonly ModelOptionView[];
  readonly modelsLoading: boolean;
  readonly modelsHostMatches: boolean;
  readonly modelsFetchedAt: number | null;
  readonly modelsWarnings: readonly string[];
  readonly modelsError: string | null;
  readonly picker: PickerState;
  readonly locked: boolean;
  readonly isDarkTheme: boolean;
  readonly locale: SupportedLocale;
  readonly sourceResetNode: ReturnType<typeof SourceBadgeOrReset>;
  readonly readLatestList: () => readonly CandidateDraft[];
  readonly readPicker: () => PickerState;
  readonly setPicker: (next: PickerState) => void;
  readonly patchDraft: (update: Partial<DraftState>) => void;
  readonly updateCandidates: (role: RoleKey, fn: (prev: readonly CandidateDraft[]) => readonly CandidateDraft[]) => void;
  readonly onRefreshModels: () => void;
}) {
  const {
    role, title, roleDesc, list, familyMode, quotaDraft, quotaSnapshots, models,
    modelsLoading, modelsHostMatches, modelsFetchedAt, modelsWarnings, modelsError,
    picker, locked, isDarkTheme, locale, sourceResetNode, readLatestList, readPicker,
    setPicker, patchDraft, updateCandidates, onRefreshModels,
  } = p;
  const lo = { locale };
  const defaultEffort: Effort = role === "oracle" ? "xhigh" : "high";
  const catalogLoaded = (modelsHostMatches && modelsFetchedAt !== null) || models.length > 0;
  const catalogComplete = catalogLoaded && !(models.length === 0 && (modelsError || modelsWarnings.length > 0));
  const discoveredAgents = Array.from(new Set(models.map((opt) => opt.agent)));
  const orderedAgents = Array.from(new Set([...(discoveredAgents.length > 0 ? discoveredAgents : [...KNOWN_AGENTS]), ...list.map((c) => c.agent)])).sort((a, b) => {
    const ia = KNOWN_AGENTS.indexOf(a as (typeof KNOWN_AGENTS)[number]), ib = KNOWN_AGENTS.indexOf(b as (typeof KNOWN_AGENTS)[number]);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  const patchItem = (idx: number, fn: (it: CandidateDraft) => CandidateDraft) =>
    updateCandidates(role, (prev) => prev.map((it, j) => (j === idx ? fn(it) : it)));
  const togglePicker = (index: number, item: CandidateDraft) => {
    const cur = readPicker();
    setPicker(cur.open?.role === role && cur.open.index === index ? CLOSED_PICKER : { open: { role, index }, agent: item.agent, query: "" });
  };
  const moveItem = (index: number, delta: -1 | 1) => {
    const next = index + delta;
    if (next < 0 || next >= list.length) return;
    const cur = readPicker();
    if (cur.open?.role === role && (cur.open.index === index || cur.open.index === next)) {
      setPicker({ ...cur, open: { role, index: cur.open.index === index ? next : index } });
    }
    updateCandidates(role, (prev) => {
      const c = [...prev];
      [c[index], c[next]] = [c[next]!, c[index]!];
      return c;
    });
  };
  const removeItem = (index: number) => {
    const cur = readPicker();
    if (cur.open?.role === role) {
      setPicker(cur.open.index === index ? { ...cur, open: null } : cur.open.index > index ? { ...cur, open: { role, index: cur.open.index - 1 } } : cur);
    }
    updateCandidates(role, (prev) => prev.filter((_, i) => i !== index));
  };
  const addItem = () => {
    const pool = discoveredAgents.length > 0 ? discoveredAgents : ["claude", "codex"];
    const curList = readLatestList(), last = curList[curList.length - 1];
    const nextAgent = last && pool.includes(last.agent) ? pool[(pool.indexOf(last.agent) + 1) % pool.length]! : pool[0]!;
    const firstModel = sortModels(models.filter((opt) => opt.agent === nextAgent))[0]?.model ?? "";
    updateCandidates(role, (prev) => [...prev, { agent: nextAgent, model: firstModel, effort: defaultEffort }]);
    setPicker({ open: { role, index: curList.length }, agent: nextAgent, query: "" });
  };
  const nowMs = Date.now();
  const familyModeOptions = getFamilyModeOptions(locale);

  return (
    <Stack key={role} gap="xs">
      <SplitRow>
        <HRow><Text size="sm" weight="semibold">{title}</Text><Muted>{roleDesc}</Muted></HRow>
        {sourceResetNode}
      </SplitRow>
      <SplitRow>
        <Grow><Muted truncate>{m.settings_cand_subtitle({}, lo)}</Muted></Grow>
        <Box maxWidth={152} shrink={false}>
          <Select
            label={m.settings_cand_family_aria({ role: title }, lo)}
            labelHidden
            value={familyMode}
            options={familyModeOptions}
            disabled={locked}
            onChange={(v: string) => patchDraft(role === "oracle" ? { oracleFamily: normalizeFamilyMode(v) } : { reviewerFamily: normalizeFamilyMode(v) })}
          />
        </Box>
      </SplitRow>
      {list.map((cand, idx) => {
        const isOpen = Boolean(picker.open?.role === role && picker.open.index === idx);
        const tabAgent = picker.agent || cand.agent, q = picker.query.trim();
        const filtered = isOpen ? filterModels(models, tabAgent, picker.query) : [];
        const modelMeta = models.find((item) => item.agent === cand.agent && item.model === cand.model);
        const candIcon = modelIconPath(cand.agent, cand.model, isDarkTheme) ?? OWLGATE_ICON_PATH;
        const candName = modelMeta ? modelDisplayName(modelMeta) : cand.model || m.settings_cand_pick_model({}, lo);
        const agentIssue = classifyAgentCatalogIssue(cand.agent, modelsWarnings, quotaSnapshots);
        const availWarn = catalogLoaded && !modelMeta
          ? (agentIssue === "stale_token"
            ? m.settings_cand_unavail_renewal({}, lo)
            : agentIssue === "not_signed_in"
              ? m.settings_cand_unavail_signed_out({}, lo)
              : agentIssue === "cli_missing"
                ? m.settings_cand_unavail_host({}, lo)
                : !catalogComplete || agentIssue === "catalog_unavailable"
                  ? m.settings_cand_unavail_catalog({}, lo)
                  : m.settings_cand_unavail_host({}, lo))
          : null;
        const cachedMeta = modelMeta && agentIssue === "catalog_unavailable" ? m.settings_cand_cached_catalog({}, lo) : null;
        const candMeta = [agentLabel(cand.agent), cand.effort, availWarn, cachedMeta].filter(Boolean).join(" · ");
        const qHint = !availWarn ? evaluateCandidateQuotaHint(cand.agent, cand.model, modelMeta?.family, quotaSnapshots, quotaDraft, nowMs, locale) : { state: "healthy" as const };
        const warnMeta = qHint.hint ?? (modelMeta && agentIssue === "stale_token"
          ? m.settings_cand_unavail_renewal({}, lo)
          : modelMeta && agentIssue === "not_signed_in"
            ? m.settings_cand_unavail_signed_out({}, lo)
            : null);
        const tabIssue = isOpen && !q ? classifyAgentCatalogIssue(tabAgent, modelsWarnings, quotaSnapshots) : null;
        const allowedEfforts: readonly Effort[] = modelMeta?.efforts?.length ? EFFORT_VALUES.filter((e) => modelMeta.efforts!.includes(e) || e === cand.effort) : EFFORT_VALUES;
        const hasCurrentInList = filtered.some((item) => item.agent === cand.agent && item.model === cand.model);
        const idxStr = String(idx + 1);
        return (
          <Stack key={`${role}-${idx}`} gap="xs">
            <HRow>
              <Text size="xs" muted weight={idx === 0 ? "semibold" : "regular"}>{idx + 1}</Text>
              <Box grow minWidth={0} {...(isOpen ? { border: "accent", radius: "md" } : {})}>
                <List label={m.settings_cand_list_aria({ role: title, index: idxStr }, lo)}>
                  <ListItem current={isOpen} disabled={locked} onPress={() => togglePicker(idx, cand)}>
                    <IconTitleRow
                      icon={candIcon}
                      title={candName}
                      {...(idx === 0 ? { badge: m.settings_cand_primary({}, lo), badgeTone: isOpen ? "accent" : "neutral" } : {})}
                      meta={candMeta}
                      {...(warnMeta ? { warnMeta } : {})}
                      right={isOpen ? <NoShrink><Text size="xs" tone="accent">{`${m.common_collapse({}, lo)} ▴`}</Text></NoShrink> : null}
                    />
                  </ListItem>
                </List>
              </Box>
              {!isOpen ? (
                <NoShrink>
                  <HRow>
                    <GhostIcon icon="collapse" label={m.settings_cand_move_up_aria({ role: title, index: idxStr }, lo)} tooltip={m.settings_cand_move_up_tip({}, lo)} disabled={locked || idx === 0} onPress={() => moveItem(idx, -1)} />
                    <GhostIcon icon="expand" label={m.settings_cand_move_down_aria({ role: title, index: idxStr }, lo)} tooltip={m.settings_cand_move_down_tip({}, lo)} disabled={locked || idx === list.length - 1} onPress={() => moveItem(idx, 1)} />
                    <GhostIcon icon="delete" label={m.settings_cand_delete_aria({ role: title, index: idxStr }, lo)} tooltip={m.settings_cand_delete_tip({}, lo)} disabled={locked} onPress={() => removeItem(idx)} />
                  </HRow>
                </NoShrink>
              ) : null}
            </HRow>
            {isOpen ? (
              <Box {...PICKER_BOX}>
                <HRow>
                  <Grow>
                    <Input
                      type="search"
                      label={m.settings_cand_search_aria({ role: title, index: idxStr }, lo)}
                      labelHidden
                      value={picker.query}
                      placeholder={m.settings_cand_search_placeholder({}, lo)}
                      disabled={locked}
                      onChange={(v: string) => setPicker({ ...readPicker(), query: v })}
                    />
                  </Grow>
                  <GhostIcon icon="refresh" label={m.settings_cand_refresh_models_aria({}, lo)} tooltip={m.settings_cand_refresh_models_tip({}, lo)} disabled={modelsLoading} onPress={onRefreshModels} />
                  <GhostIcon icon="close" label={m.settings_cand_picker_close_aria({}, lo)} tooltip={m.common_collapse({}, lo)} onPress={() => setPicker(CLOSED_PICKER)} />
                </HRow>
                <HRow wrap>
                  {orderedAgents.map((ag) => (
                    <Btn key={ag} v={!q && tabAgent === ag ? "solid" : "ghost"} disabled={locked} onPress={() => setPicker({ ...readPicker(), agent: ag, query: "" })}>{agentLabel(ag)}</Btn>
                  ))}
                </HRow>
                {tabIssue === "stale_token" ? (
                  <Text size="xs" tone="warning">{m.settings_picker_stale_token({ agent: agentLabel(tabAgent), cmd: tabAgent }, lo)}</Text>
                ) : tabIssue === "not_signed_in" ? (
                  <Text size="xs" tone="warning">{m.settings_picker_signed_out({ agent: agentLabel(tabAgent) }, lo)}</Text>
                ) : tabIssue === "catalog_unavailable" ? (
                  <Muted>{filtered.length > 0 ? m.settings_picker_cached_hint({}, lo) : m.settings_picker_unavail_hint({}, lo)}</Muted>
                ) : null}
                {models.length === 0 && !modelsLoading ? (
                  <Input
                    label={m.settings_cand_model_id_aria({ role: title, index: idxStr }, lo)}
                    labelHidden
                    value={cand.model}
                    placeholder={m.settings_cand_model_placeholder({}, lo)}
                    disabled={locked}
                    onChange={(v: string) => patchItem(idx, (it) => ({ ...it, agent: tabAgent, model: v }))}
                  />
                ) : (
                  <Box maxHeight={200} scroll="y">
                    {filtered.length === 0 && (q || !cand.model) ? (tabIssue ? null : <Muted>{modelsLoading ? m.settings_cand_loading_models({}, lo) : m.settings_cand_no_match({}, lo)}</Muted>) : (
                      <List label={m.settings_cand_options_aria({ role: title, index: idxStr }, lo)}>
                        {!q && tabAgent === cand.agent && cand.model && !hasCurrentInList ? (
                          <ListItem key={`cur-${cand.agent}-${cand.model}`} title={cand.model} description={m.settings_cand_current_cfg({}, lo)} icon="check" current disabled={locked} onPress={() => {}} />
                        ) : null}
                        {filtered.map((opt) => {
                          const isSelected = opt.agent === cand.agent && opt.model === cand.model;
                          const badge = getKindBadge(modelKind(opt), locale), desc = q ? [agentLabel(opt.agent), badge].filter(Boolean).join(" · ") : badge;
                          const iconSrc = modelIconPath(opt.agent, opt.model, isDarkTheme);
                          return (
                            <ListItem
                              key={opt.id}
                              {...(!iconSrc ? { icon: isSelected ? "check" : "bot" } : {})}
                              current={isSelected}
                              disabled={locked}
                              onPress={() => patchItem(idx, (it) => ({
                                ...it, agent: opt.agent, model: opt.model,
                                effort: opt.efforts?.length && !opt.efforts.includes(it.effort) ? opt.efforts[opt.efforts.length - 1]! : it.effort,
                              }))}
                            >
                              <IconTitleRow
                                icon={iconSrc}
                                title={modelDisplayName(opt)}
                                titleSize="xs"
                                titleWeight={isSelected ? "semibold" : "regular"}
                                meta={desc ?? null}
                                right={isSelected ? <StatusPill tone="accent" label={m.common_current({}, lo)} /> : null}
                              />
                            </ListItem>
                          );
                        })}
                      </List>
                    )}
                  </Box>
                )}
                <Separator />
                <SplitRow>
                  <NoShrink><Muted>{m.settings_cand_effort({}, lo)}</Muted></NoShrink>
                  {allowedEfforts.length >= 2 && allowedEfforts.length <= 4 ? (
                    <Segmented
                      columns={allowedEfforts.length as 2 | 3 | 4}
                      items={allowedEfforts.map((eff) => ({
                        id: eff,
                        label: eff,
                        active: cand.effort === eff,
                        disabled: locked,
                        onPress: () => patchItem(idx, (it) => ({ ...it, effort: eff })),
                      }))}
                    />
                  ) : (
                    <HRow wrap>
                      {allowedEfforts.map((eff) => (
                        <Btn key={eff} v="outline" disabled={locked} onPress={() => patchItem(idx, (it) => ({ ...it, effort: eff }))}>{eff}</Btn>
                      ))}
                    </HRow>
                  )}
                </SplitRow>
              </Box>
            ) : null}
            {idx < list.length - 1 ? <Separator /> : null}
          </Stack>
        );
      })}
      <Row><Btn icon="add" disabled={locked} onPress={addItem}>{m.settings_add_candidate({}, lo)}</Btn></Row>
    </Stack>
  );
}
