import { Box, plugin, Row, Skeleton, Stack, Switch, Text } from "orca";
import { m, type SupportedLocale } from "../i18n/index.js";
import type { GuidanceAgentStatus } from "../../../kernel/guidance.js";
import { flipGuidanceStatusEnabled as applyOptimisticGuidanceEnabled, isHooksOnlyCli } from "../policy-utils.js";
import type {
  GuidanceAgentState, GuidanceStatusPayload, V1GuidanceActionResponse, WorktreeBadgeConfig, WorktreeBadgeStyle,
} from "../v1-panel-service.js";
import { formatGuidanceAgentActionHint, formatGuidanceAgentReason } from "./format.js";
import {
  BrandIcon, Btn, GhostIcon, HRow, modelIconPath, Muted, NoShrink, SplitRow, StatusPill, SysCard,
  type NoticeView, type Tone,
} from "./primitives.js";

const REQ_TIMEOUT_MS = 60_000;
export const DEFAULT_BADGE_CFG: WorktreeBadgeConfig = { enabled: true, style: "emoji" };

const UNINSTALLABLE_GUIDANCE_STATES = new Set<GuidanceAgentState>([
  "active", "needs_trust", "disabled_by_user", "paused_by_switch",
]);
const AGENT_STATE_BADGES: Readonly<Record<GuidanceAgentState, readonly [Tone, (p: Record<string, never>, o: { locale: SupportedLocale }) => string]>> = {
  active: ["success", m.guidance_state_active],
  needs_trust: ["warning", m.guidance_state_needs_trust],
  disabled_by_user: ["neutral", m.guidance_state_disabled_by_user],
  partial: ["warning", m.guidance_state_partial],
  paused_by_switch: ["neutral", m.guidance_state_paused_by_switch],
  not_installed: ["neutral", m.guidance_state_not_installed],
  unsupported: ["neutral", m.guidance_state_unsupported],
};
const needsSkill = (ag: GuidanceAgentStatus): boolean =>
  UNINSTALLABLE_GUIDANCE_STATES.has(ag.state) && (ag.skill?.state === "missing" || ag.skill?.state === "outdated");
const needsSetup = (ag: GuidanceAgentStatus): boolean =>
  ag.supported && (ag.state === "not_installed" || ag.state === "partial" || needsSkill(ag));
const getAgentStateBadge = (ag: GuidanceAgentStatus, locale: SupportedLocale): { readonly tone: Tone; readonly label: string } => {
  if (needsSkill(ag)) return { tone: "warning", label: ag.skill?.state === "missing" ? m.guidance_state_skill_missing({}, { locale }) : m.guidance_state_skill_outdated({}, { locale }) };
  if (ag.state === "active" && ag.skill) return { tone: "success", label: m.guidance_state_ready({}, { locale }) };
  const [tone, fn] = AGENT_STATE_BADGES[ag.state];
  return { tone, label: fn({}, { locale }) };
};

function formatWorktreeBadgeTooltip(style: WorktreeBadgeStyle, locale: SupportedLocale): string {
  if (style === "minimal") return m.settings_badge_desc_minimal({}, { locale });
  if (style === "text") return m.settings_badge_desc_text({}, { locale });
  return m.settings_badge_desc_emoji({}, { locale });
}

export interface GuidanceHostState {
  readonly hostId: string | null;
  readonly loading: boolean;
  readonly status: GuidanceStatusPayload | null;
  readonly error: string | null;
}

const guidanceToggleSeqByHost = new Map<string, number>();
const guidanceRollbackByHost = new Map<string, GuidanceStatusPayload>();

export function GuidanceCard(p: {
  readonly hostId: string;
  readonly hostReady: boolean;
  readonly isBusy: boolean;
  readonly isDarkTheme: boolean;
  readonly locale: SupportedLocale;
  readonly gState: GuidanceHostState;
  readonly gBusy: string | null;
  readonly readCurHost: () => string;
  readonly readGuidanceState: () => GuidanceHostState;
  readonly readCachedGuidance: (hostId: string) => GuidanceStatusPayload | null;
  readonly saveCachedGuidance: (hostId: string, status: GuidanceStatusPayload) => void;
  readonly clearCachedGuidance: (hostId: string) => void;
  readonly setGuidanceState: (next: GuidanceHostState) => void;
  readonly readGuidanceBusy: () => string | null;
  readonly setGuidanceBusy: (key: string | null) => void;
  readonly setNotice: (notice: NoticeView | null) => void;
  readonly onRefreshGuidance: () => void;
}) {
  const {
    hostId, hostReady, isBusy, isDarkTheme, locale, gState, gBusy,
    readCurHost, readGuidanceState, readCachedGuidance, saveCachedGuidance, clearCachedGuidance,
    setGuidanceState, readGuidanceBusy, setGuidanceBusy, setNotice, onRefreshGuidance,
  } = p;
  const lo = { locale };
  const gStatus = gState.hostId === hostId ? gState.status : null;
  const gLoading = gState.loading && gState.hostId === hostId, gAgents = gStatus?.agents ?? [];
  const activeCount = gAgents.filter((a) => a.state === "active" && !needsSkill(a)).length;
  const supportedCount = gAgents.filter((a) => a.supported).length;
  const ratioArgs = { active: String(activeCount), supported: String(supportedCount) };
  const ratioLabel = gAgents.some((a) => a.skill) ? m.guidance_badge_ready_ratio(ratioArgs, lo) : m.guidance_badge_active_ratio(ratioArgs, lo);
  const anyHooked = gAgents.some((a) => a.supported && a.state !== "not_installed");
  const gBadge: { readonly tone: Tone; readonly label: string } =
    gLoading && !gStatus ? { tone: "neutral", label: m.guidance_badge_loading({}, lo) }
      : gState.error && gState.hostId === hostId ? { tone: "warning", label: m.guidance_badge_unavailable({}, lo) }
        : !gStatus ? { tone: "neutral", label: "—" }
          : !gStatus.enabled ? { tone: "neutral", label: m.guidance_badge_off({}, lo) }
            : supportedCount > 0 && activeCount === supportedCount ? { tone: "success", label: ratioLabel }
              : anyHooked ? { tone: "warning", label: ratioLabel }
                : { tone: "neutral", label: m.guidance_badge_not_installed({}, lo) };
  const gDisabled = isBusy || gBusy !== null || gLoading || !hostReady;
  const applyGuidance = (h: string, st: GuidanceStatusPayload) => {
    saveCachedGuidance(h, st);
    if (readCurHost() === h) setGuidanceState({ hostId: h, loading: false, status: st, error: null });
  };
  const setGuidanceNotice = (res: V1GuidanceActionResponse, fallbackOk: string) =>
    setNotice({ tone: Array.isArray(res.warnings) && res.warnings.length > 0 ? "warning" : "success", text: res.message ?? fallbackOk });
  const toggleGuidanceEnabled = (nextEnabled: boolean) => {
    const actionHost = hostId, curSt = readGuidanceState();
    const baseStatus = (curSt.hostId === actionHost ? curSt.status : null) ?? readCachedGuidance(actionHost);
    if (!baseStatus) return;
    const reqSeq = (guidanceToggleSeqByHost.get(actionHost) ?? 0) + 1;
    guidanceToggleSeqByHost.set(actionHost, reqSeq);
    if (!guidanceRollbackByHost.has(actionHost)) guidanceRollbackByHost.set(actionHost, baseStatus);
    const optimistic = applyOptimisticGuidanceEnabled(baseStatus, nextEnabled, locale);
    applyGuidance(actionHost, optimistic);
    setNotice(null);
    const rollbackOnErr = (text: string) => {
      const rb = guidanceRollbackByHost.get(actionHost);
      guidanceRollbackByHost.delete(actionHost);
      if (rb) applyGuidance(actionHost, rb);
      if (readCurHost() === actionHost) setNotice({ tone: "danger", text });
    };
    void plugin.request<V1GuidanceActionResponse>("v1.guidance.action", { hostId: actionHost, action: nextEnabled ? "on" : "off", locale }, { timeoutMs: REQ_TIMEOUT_MS })
      .then((res) => {
        if (guidanceToggleSeqByHost.get(actionHost) !== reqSeq) return;
        if (!res?.ok) { rollbackOnErr(res?.error ?? m.guidance_update_failed({}, lo)); return; }
        guidanceRollbackByHost.delete(actionHost);
        if (res.status) applyGuidance(actionHost, res.status);
        if (readCurHost() === actionHost) setGuidanceNotice(res, nextEnabled ? m.guidance_on_ok({}, lo) : m.guidance_off_ok({}, lo));
      })
      .catch((err) => {
        if (guidanceToggleSeqByHost.get(actionHost) === reqSeq) rollbackOnErr(err instanceof Error ? err.message : m.guidance_update_failed({}, lo));
      });
  };
  const runGuidance = async (action: "install" | "uninstall", agent?: string) => {
    const actionHost = hostId, pKey = `guidance-${action}-${agent ?? "all"}`;
    setGuidanceBusy(pKey);
    setNotice(null);
    try {
      const res = await plugin.request<V1GuidanceActionResponse>("v1.guidance.action", { hostId: actionHost, action, ...(agent ? { agent } : {}), locale }, { timeoutMs: REQ_TIMEOUT_MS });
      if (readCurHost() !== actionHost) return;
      if (res?.ok) {
        if (res.status) applyGuidance(actionHost, res.status);
        else { clearCachedGuidance(actionHost); onRefreshGuidance(); }
        setGuidanceNotice(res, m.guidance_updated({}, lo));
      } else setNotice({ tone: "danger", text: res?.error ?? m.guidance_update_failed({}, lo) });
    } catch (err) {
      if (readCurHost() === actionHost) setNotice({ tone: "danger", text: err instanceof Error ? err.message : m.guidance_update_failed({}, lo) });
    } finally {
      if (readGuidanceBusy() === pKey) setGuidanceBusy(null);
    }
  };

  return (
    <SysCard
      title={m.guidance_card_title({}, lo)}
      right={
        <HRow>
          <StatusPill tone={gBadge.tone} label={gBadge.label} />
          <GhostIcon icon="refresh" label={m.guidance_refresh_label({}, lo)} disabled={gLoading || !hostReady} onPress={onRefreshGuidance} />
        </HRow>
      }
    >
      <Muted>{gStatus && isHooksOnlyCli(gStatus) ? m.guidance_card_desc_hooks_only({}, lo) : m.guidance_card_desc({}, lo)}</Muted>
      {gState.error && gState.hostId === hostId ? <Text size="xs" tone="warning">{gState.error}</Text>
        : gLoading && !gStatus ? <Skeleton shape="text" lines={2} label={m.guidance_loading_skeleton({}, lo)} />
          : gStatus ? (
            <Stack gap="xs">
              <Switch label={m.guidance_enable_switch({}, lo)} checked={gStatus.enabled} disabled={gDisabled} onChange={(c: boolean) => toggleGuidanceEnabled(c)} />
              <Row gap="xs" wrap>
                <Btn v={gAgents.some(needsSetup) ? "solid" : "outline"} disabled={gDisabled || supportedCount === 0} onPress={() => void runGuidance("install")}>{gBusy === "guidance-install-all" ? m.common_installing({}, lo) : m.guidance_install_all({}, lo)}</Btn>
                <Btn disabled={gDisabled || supportedCount === 0} onPress={() => void runGuidance("uninstall")}>{gBusy === "guidance-uninstall-all" ? m.guidance_removing({}, lo) : m.guidance_remove_all({}, lo)}</Btn>
              </Row>
              {gAgents.length === 0 ? <Muted>{m.guidance_no_agents({}, lo)}</Muted> : (
                <Stack gap="xs">
                  {gAgents.map((ag) => {
                    const badge = getAgentStateBadge(ag, locale), canInstall = needsSetup(ag);
                    const canUninstall = ag.supported && UNINSTALLABLE_GUIDANCE_STATES.has(ag.state);
                    const subText = ag.state === "active"
                      ? ag.skill?.state === "external" ? m.guidance_skill_external({}, lo) : null
                      : canInstall && ag.state !== "partial" ? null
                      : (formatGuidanceAgentActionHint(ag, locale) ?? formatGuidanceAgentReason(ag, locale));
                    return (
                      <Stack key={ag.id} gap="none">
                        <SplitRow>
                          <HRow><BrandIcon src={modelIconPath(ag.id, "", isDarkTheme)} size={16} /><Text size="sm" weight="medium">{ag.name}</Text></HRow>
                          <HRow>
                            <StatusPill tone={badge.tone} label={badge.label} />
                            {canInstall ? <Btn disabled={gDisabled} onPress={() => void runGuidance("install", ag.id)}>{ag.state === "not_installed" ? m.common_install({}, lo) : m.common_repair({}, lo)}</Btn>
                              : canUninstall ? <Btn disabled={gDisabled} onPress={() => void runGuidance("uninstall", ag.id)}>{m.common_remove({}, lo)}</Btn> : null}
                          </HRow>
                        </SplitRow>
                        {subText ? <Muted>{subText}</Muted> : null}
                      </Stack>
                    );
                  })}
                </Stack>
              )}
            </Stack>
          ) : null}
    </SysCard>
  );
}

export function WorktreeBadgeCard(p: {
  readonly badgeCfg: WorktreeBadgeConfig;
  readonly disabled: boolean;
  readonly tipOpen: boolean;
  readonly locale: SupportedLocale;
  readonly onToggleTip: () => void;
  readonly onToggleEnabled: (checked: boolean) => void;
}) {
  const lo = { locale: p.locale };
  const tipText = formatWorktreeBadgeTooltip(p.badgeCfg.style, p.locale);
  return (
    <Box direction="column" gap="xs" padding="sm" radius="md" background="card" border>
      <SplitRow>
        <HRow>
          <Text size="sm" weight="medium">{m.settings_badge_title({}, lo)}</Text>
          <GhostIcon icon="info" label={m.settings_badge_info_label({}, lo)} tooltip={tipText} onPress={p.onToggleTip} />
        </HRow>
        <NoShrink>
          <Switch
            label={p.badgeCfg.enabled ? m.common_on({}, lo) : m.common_off({}, lo)}
            checked={p.badgeCfg.enabled}
            disabled={p.disabled}
            onChange={p.onToggleEnabled}
          />
        </NoShrink>
      </SplitRow>
      {p.tipOpen ? <Muted>{tipText}</Muted> : null}
    </Box>
  );
}
