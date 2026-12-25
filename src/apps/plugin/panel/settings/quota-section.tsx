import { Box, Collapsible, read, Row, Select, Separator, Skeleton, Stack, Text } from "orca";
import { m } from "../../i18n/index.js";
import { KNOWN_AGENTS } from "../../views/guidance.js";
import { patchDraft } from "../flow/draft.js";
import { loadQuotas } from "../flow/settings-data.js";
import { agentLabel } from "../format/agents.js";
import { buildQuotaWindowOptions, formatAgentQuotaLines, formatQuotaSectionSummary, getQuotaRule } from "../policy/quota.js";
import { draftAtom } from "../state/atoms.js";
import { BrandIcon, modelIconPath, OWLGATE_ICON_PATH } from "../ui/cards.js";
import { GhostIcon, Grow, HRow, Muted, NoShrink, SplitRow } from "../ui/layout.js";
import type { SettingsView } from "../view/settings-view.js";
import { byAgent } from "./candidates.js";
import { SourceReset } from "./source-reset.js";

/** How much of a subscription must be left before OwlGate uses it. */
type Window = "session" | "weekly";
const PREFIX = "quota.agents.";
/** Agents on the host, and those that the policy or the draft names. */
function shownAgents({ models: { models }, quotas: { agents, installedAgents }, draft, edited: { policy } }: SettingsView): readonly string[] {
  const keysOf = (list: readonly { readonly agent: string }[]) => list.map(({ agent }) => agent.trim().toLowerCase()).filter(Boolean), found = [...installedAgents, ...keysOf(models), ...keysOf(agents.filter(({ status }) => status === "ok"))];
  const all = [...(found.length > 0 ? found : KNOWN_AGENTS), ...keysOf(draft.reviewer), ...keysOf(draft.oracle), ...Object.keys(draft.quota), ...Object.keys(policy?.quota?.agents ?? {})];
  return [...new Set(all)].sort((a, b) => byAgent(a, b) || a.localeCompare(b));
}
function setLimit(agent: string, window: Window, raw: string): void {
  const { quota } = read(draftAtom), pct = Math.max(0, Math.min(100, Number.parseInt(raw, 10) || 0));
  patchDraft({ quota: { ...quota, [agent]: { ...getQuotaRule(quota, agent), [window]: pct } } });
}
function AgentQuota({ view, agent: id }: { readonly view: SettingsView; readonly agent: string }) {
  const { host: { locale, isDark, isReady, isLocked }, quotas: { agents, loading, error }, draft } = view, lo = { locale }, agent = agentLabel(id), rule = getQuotaRule(draft.quota, id), isEmpty = agents.length === 0;
  const lines = !isReady || (!loading && error && isEmpty) ? [{ text: m.quota_unavailable({}, lo), warning: false }] : formatAgentQuotaLines(id, agents, rule, Date.now(), locale);
  const choice = (window: Window, label: string) => (
    <Box grow minWidth={0}><Select label={label} labelHidden value={String(rule[window])} options={buildQuotaWindowOptions(window, rule[window], locale)} disabled={isLocked} onChange={(raw: string) => setLimit(id, window, raw)} /></Box>
  );
  return (
    <>
      <Stack gap="none">
        <HRow><BrandIcon src={modelIconPath(id, "", isDark) ?? OWLGATE_ICON_PATH} /><Text size="sm" weight="medium" truncate>{agent}</Text></HRow>
        {loading && isEmpty ? <Skeleton shape="text" lines={1} label={m.quota_skeleton_label({ agent }, lo)} />
          : <Stack gap="none">{lines.map(({ text, warning }, index) => <Text key={index} size="xs" muted={!warning} {...(warning ? { tone: "warning" } : {})} truncate>{text}</Text>)}</Stack>}
      </Stack>
      <Row gap="xs">{choice("session", m.quota_select_5h_aria({ agent }, lo))}{choice("weekly", m.quota_select_weekly_aria({ agent }, lo))}</Row>
    </>
  );
}
export function QuotaSection({ view }: { readonly view: SettingsView }) {
  const { host: { locale, isReady }, quotas: { agents: found, loading }, draft, edited: { policy } } = view, lo = { locale }, agents = shownAgents(view), stored = Object.keys(policy?.fieldSources ?? {}).filter((key) => key.startsWith(PREFIX));
  return (
    <Collapsible title={m.quota_section_title({}, lo)} description={formatQuotaSectionSummary(draft.quota, agentLabel, agents, locale)} defaultOpen={false}>
      <Stack gap="xs">
        <SplitRow>
          <Grow><Muted>{m.quota_section_desc({}, lo)}</Muted></Grow>
          <NoShrink>
            <HRow>
              <SourceReset view={view} keys={[...new Set([...agents.map((agent) => `${PREFIX}${agent}`), ...stored])]} />
              <GhostIcon icon="refresh" label={m.quota_refresh_label({}, lo)} tooltip={m.quota_refresh_tip({}, lo)} disabled={!isReady || (loading && found.length === 0)} onPress={() => void loadQuotas(true)} />
            </HRow>
          </NoShrink>
        </SplitRow>
        {agents.map((agent, index) => <Stack key={agent} gap="xs">{index > 0 ? <Separator /> : null}<AgentQuota view={view} agent={agent} /></Stack>)}
      </Stack>
    </Collapsible>
  );
}
