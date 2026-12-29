import { read, Row, Separator, set, Skeleton, Stack, Text } from "orca";
import type { GuidanceAgentState, GuidanceAgentStatus, GuidanceStatusPayload } from "../../../../kernel/guidance-types.js";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { isHooksOnlyCli, needsGuidanceAttention } from "../../views/guidance.js";
import { changeGuidance, setGuidanceEnabled } from "../flow/guidance.js";
import { loadGuidance } from "../flow/settings-data.js";
import { formatGuidanceAgentActionHint, formatGuidanceAgentReason } from "../format/agents.js";
import type { Tone } from "../format/status.js";
import { guidanceAtom, guidanceBusyAtom, NO_GUIDANCE, openTipAtom } from "../state/atoms.js";
import { BrandIcon, modelIconPath, SectionCard, SwitchRow } from "../ui/cards.js";
import { Btn, GhostIcon, HRow, Muted, SplitRow, StatusPill } from "../ui/layout.js";
import type { HostView } from "../view/host-view.js";

/** The reminders for the agents on the host. */
interface Badge { readonly tone: Tone; readonly label: string }
const STATES: Readonly<Record<GuidanceAgentState, { readonly tone: Tone; readonly label: typeof m.guidance_state_active; /** Something of OwlGate is there. */ readonly isInstalled: boolean }>> = {
  active: { tone: "success", label: m.guidance_state_active, isInstalled: true }, needs_trust: { tone: "warning", label: m.guidance_state_needs_trust, isInstalled: true },
  disabled_by_user: { tone: "neutral", label: m.guidance_state_disabled_by_user, isInstalled: true }, paused_by_switch: { tone: "neutral", label: m.guidance_state_paused_by_switch, isInstalled: true },
  partial: { tone: "warning", label: m.guidance_state_partial, isInstalled: false }, not_installed: { tone: "neutral", label: m.guidance_state_not_installed, isInstalled: false }, unsupported: { tone: "neutral", label: m.guidance_state_unsupported, isInstalled: false },
};
const needsSkill = ({ state, skill }: GuidanceAgentStatus): boolean => STATES[state].isInstalled && (skill?.state === "missing" || skill?.state === "outdated");
const needsSetup = (agent: GuidanceAgentStatus): boolean => agent.supported && (agent.state === "not_installed" || agent.state === "partial" || needsSkill(agent));

function agentBadge(agent: GuidanceAgentStatus, locale: SupportedLocale): Badge {
  const lo = { locale }, { state, skill } = agent, { tone, label } = STATES[state];
  if (needsSkill(agent)) return { tone: "warning", label: skill?.state === "missing" ? m.guidance_state_skill_missing({}, lo) : m.guidance_state_skill_outdated({}, lo) };
  return state === "active" && skill ? { tone: "success", label: m.guidance_state_ready({}, lo) } : { tone, label: label({}, lo) };
}
function statusBadge({ enabled, agents }: GuidanceStatusPayload, locale: SupportedLocale): Badge {
  const lo = { locale }, supported = agents.filter((agent) => agent.supported), ready = agents.filter((agent) => agent.state === "active" && !needsSkill(agent)).length, counts = { active: String(ready), supported: String(supported.length) };
  if (!enabled) return { tone: "neutral", label: m.guidance_badge_off({}, lo) };
  const label = agents.some(({ skill }) => skill) ? m.guidance_badge_ready_ratio(counts, lo) : m.guidance_badge_active_ratio(counts, lo);
  if (supported.length > 0 && ready === supported.length) return { tone: "success", label };
  return supported.some(({ state }) => state !== "not_installed") ? { tone: "warning", label } : { tone: "neutral", label: m.guidance_badge_not_installed({}, lo) };
}
/** What the owner can do or has to know, when the badge does not say it. */
function agentNote(agent: GuidanceAgentStatus, locale: SupportedLocale): string | null {
  const { state } = agent;
  if (state === "active") return null;
  return needsSetup(agent) && state !== "partial" ? null : (formatGuidanceAgentActionHint(agent, locale) ?? formatGuidanceAgentReason(agent, locale));
}

function AgentRow({ agent, view: { locale, isDark }, disabled }: { readonly agent: GuidanceAgentStatus; readonly view: HostView; readonly disabled: boolean }) {
  const lo = { locale }, { id, name, state, supported } = agent, note = agentNote(agent, locale);
  const badge = agentBadge(agent, locale);
  const change = (action: "install" | "uninstall", label: string) => <Btn disabled={disabled} onPress={() => void changeGuidance(action, id)}>{label}</Btn>;
  return (
    <Stack gap="xs">
      <SplitRow wrap>
        <HRow><BrandIcon src={modelIconPath(id, "", isDark)} /><Text size="sm">{name}</Text></HRow>
        <HRow>
          <Text size="xs" tone={badge.tone}>{badge.label}</Text>
          {needsSetup(agent) ? change("install", state === "not_installed" ? m.common_install({}, lo) : m.common_repair({}, lo)) : supported && STATES[state].isInstalled ? change("uninstall", m.common_remove({}, lo)) : null}
        </HRow>
      </SplitRow>
      {note ? <Muted>{note}</Muted> : null}
    </Stack>
  );
}
function AgentDetails({ agents, view, disabled, busy }: { readonly agents: readonly GuidanceAgentStatus[]; readonly view: HostView; readonly disabled: boolean; readonly busy: string | null }) {
  const lo = { locale: view.locale }, cannotChange = disabled || !agents.some(({ supported }) => supported);
  const ordered = [...agents].sort((a, b) => Number(needsGuidanceAttention(b)) - Number(needsGuidanceAttention(a)));
  const external = agents.filter(({ skill }) => skill?.state === "external");
  const managed = external.length === agents.length ? m.guidance_skills_external_all({}, lo) : m.guidance_skills_external_some({ names: external.map(({ name }) => name).join(view.locale === "zh-CN" ? "、" : ", ") }, lo);
  return (
    <Stack gap="xs">
      <Separator />
      {ordered.map((agent) => <AgentRow key={agent.id} agent={agent} view={view} disabled={disabled} />)}
      {external.length > 0 ? <Muted>{managed}</Muted> : null}
      <Row gap="xs" wrap>
        <Btn v={agents.some(needsSetup) ? "solid" : "outline"} disabled={cannotChange} onPress={() => void changeGuidance("install")}>{busy === "guidance-install-all" ? m.common_installing({}, lo) : m.guidance_install_all({}, lo)}</Btn>
        <Btn disabled={cannotChange} onPress={() => void changeGuidance("uninstall")}>{busy === "guidance-uninstall-all" ? m.guidance_removing({}, lo) : m.guidance_remove_all({}, lo)}</Btn>
      </Row>
    </Stack>
  );
}
function Reminders({ view, status, loading, expanded }: { readonly view: HostView; readonly status: GuidanceStatusPayload; readonly loading: boolean; readonly expanded: boolean }) {
  const lo = { locale: view.locale }, busy = read(guidanceBusyAtom), tip = read(openTipAtom);
  // A refresh in the background must not make a switch that is on look like one that is off.
  const cannotSwitch = view.isBusy || busy !== null || !view.isReady, disabled = cannotSwitch || loading;
  const legacy = isHooksOnlyCli(status), about = legacy ? m.guidance_card_desc_hooks_only({}, lo) : m.guidance_card_desc({}, lo);
  return (
    <Stack gap="xs">
      <SwitchRow
        label={m.guidance_enable_switch({}, lo)} checked={status.enabled} disabled={cannotSwitch} onChange={(isOn: boolean) => void setGuidanceEnabled(isOn)}
        {...(legacy ? {} : { info: { label: m.guidance_info_label({}, lo), about, isOpen: Boolean(tip.guidance), onToggle: () => set(openTipAtom, { ...tip, guidance: !tip.guidance }) } })}
      />
      {legacy ? <Muted>{about}</Muted> : null}
      {status.agents.length === 0 ? <Muted>{m.guidance_no_agents({}, lo)}</Muted> : expanded ? <AgentDetails agents={status.agents} view={view} disabled={disabled} busy={busy} /> : null}
    </Stack>
  );
}
export function GuidanceCard({ view }: { readonly view: HostView }) {
  const { hostId, locale, isReady } = view, lo = { locale }, state = read(guidanceAtom);
  const { status, loading, error } = state.hostId === hostId ? state : NO_GUIDANCE, isFirstLoad = loading && !status;
  const expanded = state.expanded ?? Boolean(status?.agents.some(needsGuidanceAttention));
  const title = m.guidance_card_title({}, lo);
  const badge = (): Badge => {
    if (isFirstLoad) return { tone: "neutral", label: m.guidance_badge_loading({}, lo) };
    if (error) return { tone: "warning", label: m.guidance_badge_unavailable({}, lo) };
    return status ? statusBadge(status, locale) : { tone: "neutral", label: "—" };
  };
  const content = () => {
    if (error) return <Text size="xs" tone="warning">{error}</Text>;
    if (isFirstLoad) return <Skeleton shape="text" lines={2} label={m.guidance_loading_skeleton({}, lo)} />;
    return status ? <Reminders status={status} view={view} loading={loading} expanded={expanded} /> : null;
  };
  return (
    <SectionCard>
      <SplitRow>
        <Text size="sm" weight="semibold">{title}</Text>
        <HRow>
          <StatusPill {...badge()} />
          {status?.agents.length ? <GhostIcon icon={expanded ? "collapse" : "expand"} label={expanded ? m.guidance_agents_hide({}, lo) : m.guidance_agents_show({}, lo)} onPress={() => set(guidanceAtom, { ...read(guidanceAtom), expanded: !expanded })} /> : null}
          <GhostIcon icon="refresh" label={m.guidance_refresh_label({}, lo)} disabled={loading || !isReady} onPress={() => void loadGuidance(true)} />
        </HRow>
      </SplitRow>
      {content()}
    </SectionCard>
  );
}
