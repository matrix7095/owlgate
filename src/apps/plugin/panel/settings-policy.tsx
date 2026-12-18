import { Box, Button, Collapsible, Field, Input, Row, Select, Separator, Skeleton, Stack, Switch, Text, type OrcaNode } from "orca";
import type { OrcaAgentQuotaSnapshot } from "../../../ports/orca.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import { KNOWN_AGENTS } from "../policy-utils.js";
import type { ModelOptionView, PolicySummaryView, V1PanelSnapshot } from "../v1-panel-service.js";
import { normalizeWorktreePath } from "../worktree-path.js";
import type { DelegationDraftState, DelegationScriptDemo, DelegationScriptDemoId } from "./delegation.js";
import { DelegationSection, IDLE_SCRIPT_TEST, type ScriptTestState } from "./delegation-section.js";
import { agentLabel, formatTokensCompact } from "./format.js";
import { GLOBAL_SCOPE, parsePositiveInt, sameScopePath, type DraftState } from "./policy-draft.js";
import {
  BrandIcon, Btn, GhostIcon, Grow, HRow, modelIconPath, Muted, NoShrink,
  OWLGATE_ICON_PATH, RESULT_BOX, SplitRow,
} from "./primitives.js";
import {
  buildQuotaWindowOptions, formatAgentQuotaLines, formatQuotaSectionSummary, getQuotaRule, type QuotaDraftMap,
} from "./quota.js";
import { Segmented } from "./timeline.js";

export { IDLE_SCRIPT_TEST, type ScriptTestState };

export interface ResolvedRepoEntry {
  readonly path: string;
  readonly name: string;
  readonly hasOverride?: boolean;
}

export interface ResolvedSettingsRepoScope {
  readonly workspaceRepo: ResolvedRepoEntry | null;
  readonly currentRepo: ResolvedRepoEntry | null;
  readonly activeRepoScopeKey: string | null;
  readonly activeRepoDisplayName: string | null;
}

export function resolveSettingsRepoScope(args: {
  readonly snap: V1PanelSnapshot | null;
  readonly hostId: string;
  readonly scopeKey: string;
  readonly isGlobalScope: boolean;
  readonly activeWtSummary: { readonly hostId: string; readonly path: string; readonly repoRoot: string | null } | null;
  readonly resolveWorktreeDisplayName: (path: string) => string;
}): ResolvedSettingsRepoScope {
  const { snap, hostId, scopeKey, isGlobalScope, activeWtSummary, resolveWorktreeDisplayName } = args;
  const rawRepos = snap?.repos ?? [];
  const findRepoEntry = (targetPath: string | null | undefined): ResolvedRepoEntry | null => {
    const normP = normalizeWorktreePath(targetPath);
    if (!normP) return null;
    for (const r of rawRepos) {
      if (normalizeWorktreePath(r.path) === normP) return { path: r.path, name: r.name, ...(r.hasOverride === true ? { hasOverride: true } : {}) };
      if (r.aliasPaths?.some((a) => normalizeWorktreePath(a) === normP)) return { path: r.path, name: r.name, ...(r.hasOverride === true ? { hasOverride: true } : {}) };
    }
    return null;
  };
  const workspaceRepo =
    (activeWtSummary?.hostId === hostId ? (findRepoEntry(activeWtSummary.path) ?? findRepoEntry(activeWtSummary.repoRoot)) : null)
    ?? findRepoEntry(snap?.repoRoot)
    ?? (rawRepos[0] ? { path: rawRepos[0].path, name: rawRepos[0].name, ...(rawRepos[0].hasOverride === true ? { hasOverride: true } : {}) } : null);
  const currentRepo = !isGlobalScope
    ? (findRepoEntry(scopeKey) ?? { path: scopeKey, name: resolveWorktreeDisplayName(scopeKey) })
    : workspaceRepo;
  return {
    workspaceRepo,
    currentRepo,
    activeRepoScopeKey: currentRepo?.path ?? null,
    activeRepoDisplayName: currentRepo?.name ?? null,
  };
}

export function SettingsPolicyView(p: {
  readonly snap: V1PanelSnapshot | null;
  readonly isLoading: boolean;
  readonly hostReady: boolean;
  readonly isStaleSnapshot: boolean;
  readonly scopeKey: string;
  readonly isGlobalScope: boolean;
  readonly isDirty: boolean;
  readonly isBusy: boolean;
  readonly locked: boolean;
  readonly laneSaveInFlight: boolean;
  readonly pendingScope: string | null;
  readonly activePol: PolicySummaryView | null;
  readonly draft: DraftState;
  readonly fieldErrors: Readonly<Record<string, string>>;
  readonly models: readonly ModelOptionView[];
  readonly modelsLoading: boolean;
  readonly modelsWarnings: readonly string[];
  readonly quotaSnapshots: readonly OrcaAgentQuotaSnapshot[];
  readonly quotaInstalledAgents: readonly string[];
  readonly quotaLoading: boolean;
  readonly quotaError: string | null;
  readonly resolvedRepoScope: ResolvedSettingsRepoScope;
  readonly scriptTest: ScriptTestState;
  readonly customTzMode: boolean;
  readonly demoOpen: boolean;
  readonly demoId: DelegationScriptDemoId;
  readonly isDarkTheme: boolean;
  readonly locale: SupportedLocale;
  readonly reviewerEditor: OrcaNode;
  readonly oracleEditor: OrcaNode;
  readonly rubricsSection: OrcaNode;
  readonly renderSourceBadgeOrReset: (keys: readonly string[], disabled: boolean) => OrcaNode;
  /** Host label when its older CLI cannot store `oracle.confirm_plans`; the switch is then read-only. */
  readonly confirmPlansCliOldHost?: string | null;
  readonly readLatestQuota: () => QuotaDraftMap;
  readonly readLatestDelegation: () => DelegationDraftState;
  readonly readScriptTest: () => ScriptTestState;
  readonly patchDraft: (update: Partial<DraftState>) => void;
  readonly onSwitchScopeSegment: (nextScope: string) => void;
  readonly onConfirmDiscardScope: (nextScope: string) => void;
  readonly onCancelPendingScope: () => void;
  readonly onUnsetKeys: (keys: readonly string[]) => void;
  readonly onRefreshQuotas: () => void;
  readonly onSetCustomTzMode: (enabled: boolean) => void;
  readonly onSetScriptTest: (next: ScriptTestState) => void;
  readonly onSetDemoOpen: (open: boolean) => void;
  readonly onSetDemoId: (id: DelegationScriptDemoId) => void;
  readonly onTestDelegationScript: () => void;
  readonly onSaveScriptDemo: (demo: DelegationScriptDemo) => void;
  readonly onCopyText: (text: string, okText: string) => void;
}) {
  const {
    snap, isLoading, hostReady, isStaleSnapshot, scopeKey, isGlobalScope, isDirty, isBusy, locked,
    laneSaveInFlight, pendingScope, activePol, draft, fieldErrors, models, modelsLoading, modelsWarnings,
    quotaSnapshots, quotaInstalledAgents, quotaLoading, quotaError, resolvedRepoScope, scriptTest,
    customTzMode, demoOpen, demoId, isDarkTheme, locale, reviewerEditor, oracleEditor, rubricsSection,
    renderSourceBadgeOrReset, confirmPlansCliOldHost, readLatestQuota, readLatestDelegation, readScriptTest,
    patchDraft, onSwitchScopeSegment, onConfirmDiscardScope, onCancelPendingScope, onUnsetKeys,
    onRefreshQuotas, onSetCustomTzMode, onSetScriptTest, onSetDemoOpen, onSetDemoId,
    onTestDelegationScript, onSaveScriptDemo, onCopyText,
  } = p;
  const lo = { locale };

  if (!snap) {
    return isLoading ? (
      <Stack gap="sm">
        <Skeleton shape="text" lines={2} label={m.settings_loading_title({}, lo)} />
        <Separator />
        <Skeleton shape="block" lines={3} label={m.settings_loading_policy({}, lo)} />
      </Stack>
    ) : (
      <Muted>{m.panel_no_snapshot_body({}, lo)}</Muted>
    );
  }

  const { workspaceRepo, currentRepo, activeRepoScopeKey, activeRepoDisplayName } = resolvedRepoScope;
  const switchableWorkspaceRepo = !isGlobalScope && workspaceRepo && !sameScopePath(workspaceRepo.path, scopeKey)
    ? { value: workspaceRepo.path, name: workspaceRepo.name }
    : null;
  const overriddenKeys = isGlobalScope
    ? []
    : Object.entries(activePol?.fieldSources ?? {}).filter(([, src]) => src === "repo").map(([k]) => k);

  const quotaUnavailable = Boolean(!hostReady || isStaleSnapshot || (!quotaLoading && Boolean(quotaError) && quotaSnapshots.length === 0));
  const discoveredAgents = Array.from(new Set(models.map((opt) => opt.agent.trim().toLowerCase()).filter(Boolean)));
  const liveOkQuotaAgents = quotaSnapshots.filter((s) => s.status === "ok").map((s) => s.agent.trim().toLowerCase()).filter(Boolean);
  const baseDiscovered = Array.from(new Set([...quotaInstalledAgents, ...discoveredAgents, ...liveOkQuotaAgents]));
  const orderedQuotaAgents = Array.from(new Set([
    ...(baseDiscovered.length > 0 ? baseDiscovered : [...KNOWN_AGENTS]),
    ...draft.reviewer.map((c) => c.agent.trim().toLowerCase()).filter(Boolean),
    ...draft.oracle.map((c) => c.agent.trim().toLowerCase()).filter(Boolean),
    ...Object.keys(draft.quota),
    ...Object.keys(activePol?.quota?.agents ?? {}),
  ])).sort((a, b) => {
    const ia = KNOWN_AGENTS.indexOf(a as (typeof KNOWN_AGENTS)[number]), ib = KNOWN_AGENTS.indexOf(b as (typeof KNOWN_AGENTS)[number]);
    return ia !== ib ? (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) : a.localeCompare(b);
  });
  const quotaFieldKeys = Array.from(new Set([
    ...orderedQuotaAgents.map((ag) => `quota.agents.${ag}`),
    ...Object.keys(activePol?.fieldSources ?? {}).filter((k) => k.startsWith("quota.agents.")),
  ]));
  const setAgentQuota = (ag: string, field: "session" | "weekly", raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    const val = Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 0;
    const cur = readLatestQuota();
    const prevRule = getQuotaRule(cur, ag);
    patchDraft({ quota: { ...cur, [ag]: { ...prevRule, [field]: val } } });
  };

  const fieldProps = (label: string, key: string) => {
    const src = !isGlobalScope ? activePol?.fieldSources?.[key] : undefined;
    const tag = src === "repo" ? m.settings_override_repo({}, lo) : src === "global" ? m.settings_inherit_global({}, lo) : src === "default" ? m.settings_inherit_default({}, lo) : undefined;
    const err = fieldErrors[key];
    return { label, ...(tag ? { description: tag } : {}), ...(err ? { error: err } : {}) };
  };

  const rotTokensNum = parsePositiveInt(draft.rotateTokens);
  const rotTokensDisplay = rotTokensNum ? formatTokensCompact(rotTokensNum) : draft.rotateTokens;
  const loopFieldRows = [
    [
      { label: m.settings_loop_arb_label({}, lo), key: "review.arbitrate_after", field: "arbitrateAfter" as const, placeholder: "3" },
      { label: m.settings_loop_max_label({}, lo), key: "review.max_rounds", field: "maxRounds" as const, placeholder: "6" },
    ],
    [
      { label: m.settings_loop_rot_rounds_label({}, lo), key: "review.rotate_after_rounds", field: "rotateRounds" as const, placeholder: "3" },
      { label: m.settings_loop_rot_tokens_label({}, lo), key: "review.rotate_after_tokens", field: "rotateTokens" as const, placeholder: "400000" },
    ],
  ] as const;
  const hasLoopError = Boolean(
    fieldErrors["review.arbitrate_after"] || fieldErrors["review.max_rounds"]
    || fieldErrors["review.rotate_after_rounds"] || fieldErrors["review.rotate_after_tokens"],
  );

  return (
    <Stack gap="sm">
      <Stack gap="xs">
        <Muted>{m.settings_scope_label({}, lo)}</Muted>
        <Segmented
          items={[
            {
              id: "repo",
              label: activeRepoDisplayName ? m.settings_repo_named({ name: activeRepoDisplayName }, lo) : m.settings_repo_label({}, lo),
              active: !isGlobalScope,
              disabled: isBusy || !activeRepoScopeKey,
              onPress: () => { if (activeRepoScopeKey) onSwitchScopeSegment(activeRepoScopeKey); },
            },
            {
              id: "global",
              label: m.settings_global_default({}, lo),
              active: isGlobalScope,
              disabled: isBusy,
              onPress: () => onSwitchScopeSegment(GLOBAL_SCOPE),
            },
          ]}
        />
        {switchableWorkspaceRepo ? (
          <SplitRow wrap>
            <Muted>{m.settings_editing_repo({ name: currentRepo?.hasOverride ? m.settings_repo_override_opt({ name: currentRepo.name }, lo) : (activeRepoDisplayName ?? scopeKey) }, lo)}</Muted>
            <Button variant="ghost" tone="accent" size="xs" disabled={isBusy} onPress={() => onSwitchScopeSegment(switchableWorkspaceRepo.value)}>
              {m.settings_switch_repo({ name: switchableWorkspaceRepo.name }, lo)}
            </Button>
          </SplitRow>
        ) : null}
        {!isGlobalScope ? (
          <SplitRow wrap>
            <Muted>{overriddenKeys.length > 0 ? m.settings_override_count({ count: String(overriddenKeys.length) }, lo) : m.settings_inherit_all({}, lo)}</Muted>
            {overriddenKeys.length > 0 ? (
              <Button variant="ghost" tone="danger" size="xs" disabled={locked || isDirty || laneSaveInFlight} onPress={() => onUnsetKeys(overriddenKeys)}>
                {m.settings_clear_overrides({}, lo)}
              </Button>
            ) : null}
          </SplitRow>
        ) : null}
      </Stack>
      {pendingScope ? (
        <Box {...RESULT_BOX}>
          <Text size="xs" weight="medium">{m.settings_discard_prompt({}, lo)}</Text>
          <Row gap="xs">
            <Btn v="solid" tone="warning" onPress={() => onConfirmDiscardScope(pendingScope)}>{m.settings_discard_btn({}, lo)}</Btn>
            <Btn onPress={onCancelPendingScope}>{m.common_cancel({}, lo)}</Btn>
          </Row>
        </Box>
      ) : null}
      <Separator />
      <Stack gap="xs">
        <SplitRow>
          <Switch label={m.settings_confirm_plans_label({}, lo)} checked={draft.confirmPlans} disabled={locked || Boolean(confirmPlansCliOldHost)} onChange={(checked: boolean) => patchDraft({ confirmPlans: checked })} />
          {!isGlobalScope ? <NoShrink>{renderSourceBadgeOrReset(["oracle.confirm_plans"], locked)}</NoShrink> : null}
        </SplitRow>
        <Muted>{m.settings_confirm_plans_desc({}, lo)}</Muted>
        {confirmPlansCliOldHost ? <Text size="xs" tone="warning">{m.settings_confirm_plans_cli_old({ host: confirmPlansCliOldHost }, lo)}</Text> : null}
      </Stack>
      <Separator />
      {models.length === 0 && !modelsLoading && modelsWarnings.length > 0 ? <Muted>{m.settings_no_models_warn({}, lo)}</Muted> : null}
      {reviewerEditor}
      <Separator />
      {oracleEditor}
      <Separator />
      {rubricsSection}
      <DelegationSection
        delegationDraft={draft.delegation} snapDelegation={snap.delegation}
        savedScript={activePol?.delegation?.script ?? snap.delegation?.script ?? null}
        paused={snap.paused}
        isGlobalScope={isGlobalScope} locked={locked} fieldErrors={fieldErrors}
        scriptTest={scriptTest} customTzMode={customTzMode} demoOpen={demoOpen} demoId={demoId}
        locale={locale} renderSourceBadgeOrReset={renderSourceBadgeOrReset}
        readLatestDelegation={readLatestDelegation} readScriptTest={readScriptTest}
        patchDraft={patchDraft} onSetCustomTzMode={onSetCustomTzMode}
        onSetScriptTest={onSetScriptTest} onSetDemoOpen={onSetDemoOpen} onSetDemoId={onSetDemoId}
        onTestDelegationScript={onTestDelegationScript} onSaveScriptDemo={onSaveScriptDemo}
        onCopyText={onCopyText}
      />
      <Separator />
      <Collapsible title={m.quota_section_title({}, lo)} description={formatQuotaSectionSummary(draft.quota, agentLabel, orderedQuotaAgents, locale)} defaultOpen={false}>
        <Stack gap="xs">
          <SplitRow>
            <Grow><Muted>{m.quota_section_desc({}, lo)}</Muted></Grow>
            <NoShrink>
              <HRow>
                {renderSourceBadgeOrReset(quotaFieldKeys, locked)}
                <GhostIcon icon="refresh" label={m.quota_refresh_label({}, lo)} tooltip={m.quota_refresh_tip({}, lo)} disabled={!hostReady || quotaLoading} onPress={onRefreshQuotas} />
              </HRow>
            </NoShrink>
          </SplitRow>
          {orderedQuotaAgents.map((ag, agIdx) => {
            const rule = getQuotaRule(draft.quota, ag);
            const lines = quotaUnavailable
              ? [{ text: m.quota_unavailable({}, lo), warning: false }]
              : formatAgentQuotaLines(ag, quotaSnapshots, rule, Date.now(), locale);
            return (
              <Stack key={ag} gap="xs">
                {agIdx > 0 ? <Separator /> : null}
                <Stack gap="none">
                  <HRow>
                    <BrandIcon src={modelIconPath(ag, "", isDarkTheme) ?? OWLGATE_ICON_PATH} size={16} />
                    <Text size="sm" weight="medium" truncate>{agentLabel(ag)}</Text>
                  </HRow>
                  {quotaLoading ? <Skeleton shape="text" lines={1} label={m.quota_skeleton_label({ agent: agentLabel(ag) }, lo)} /> : (
                    <Stack gap="none">
                      {lines.map((ln, lnIdx) => (
                        <Text key={lnIdx} size="xs" muted={!ln.warning} {...(ln.warning ? { tone: "warning" as const } : {})} truncate>{ln.text}</Text>
                      ))}
                    </Stack>
                  )}
                </Stack>
                <Row gap="xs">
                  <Box grow minWidth={0}>
                    <Select
                      label={m.quota_select_5h_aria({ agent: agentLabel(ag) }, lo)}
                      labelHidden
                      value={String(rule.session)}
                      options={buildQuotaWindowOptions("session", rule.session, locale)}
                      disabled={locked}
                      onChange={(v: string) => setAgentQuota(ag, "session", v)}
                    />
                  </Box>
                  <Box grow minWidth={0}>
                    <Select
                      label={m.quota_select_weekly_aria({ agent: agentLabel(ag) }, lo)}
                      labelHidden
                      value={String(rule.weekly)}
                      options={buildQuotaWindowOptions("weekly", rule.weekly, locale)}
                      disabled={locked}
                      onChange={(v: string) => setAgentQuota(ag, "weekly", v)}
                    />
                  </Box>
                </Row>
              </Stack>
            );
          })}
        </Stack>
      </Collapsible>
      <Separator />
      <Collapsible
        title={m.settings_loop_title({}, lo)}
        description={m.settings_loop_summary({ arb: draft.arbitrateAfter || "3", max: draft.maxRounds || "6" }, lo)}
        defaultOpen={hasLoopError}
      >
        <Stack gap="xs">
          <SplitRow>
            <Grow>
              <Text size="xs" muted>
                {m.settings_loop_desc({
                  arb: draft.arbitrateAfter || "3",
                  max: draft.maxRounds || "6",
                  rotRounds: draft.rotateRounds || "3",
                  rotTokens: rotTokensDisplay,
                }, lo)}
              </Text>
            </Grow>
            {renderSourceBadgeOrReset(["review.arbitrate_after", "review.max_rounds", "review.rotate_after_rounds", "review.rotate_after_tokens"], locked)}
          </SplitRow>
          {loopFieldRows.map((rowItems, rowIdx) => (
            <Row key={rowIdx} gap="xs">
              {rowItems.map((item) => {
                const hasErr = Boolean(fieldErrors[item.key]);
                return (
                  <Box key={item.key} grow minWidth={0}>
                    <Field {...fieldProps(item.label, item.key)}>
                      <Input
                        label={item.label}
                        labelHidden
                        value={draft[item.field]}
                        placeholder={item.placeholder}
                        {...(hasErr ? { invalid: true } : {})}
                        disabled={locked}
                        onChange={(v: string) => patchDraft({ [item.field]: v })}
                      />
                    </Field>
                  </Box>
                );
              })}
            </Row>
          ))}
        </Stack>
      </Collapsible>
    </Stack>
  );
}
