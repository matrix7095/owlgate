import { Box, IconButton, read, Separator, Text } from "orca";
import { m } from "../i18n/index.js";
import { grantLease, installCli, isRepoDelegationOff, patchLeaseDrawer, revokeLease, updatePlugin } from "./flow/host-actions.js";
import { copyText } from "./flow/navigation.js";
import { drawerHost, closeReviewDrawer, toggleReviewDrawer } from "./flow/review-drawer.js";
import { discardDraft, saveDraft } from "./flow/save-policy.js";
import { setPaused } from "./flow/switches.js";
import { getLeaseTtlPresets } from "./policy/delegation-draft.js";
import { leaseDrawerAtom } from "./state/atoms.js";
import { curRepo } from "./state/reads.js";
import type { TimelineScope } from "./timeline/scope.js";
import { Btn, GhostIcon, Grow, HRow, Muted, NoShrink, Segmented, SplitRow } from "./ui/layout.js";
import type { HostView } from "./view/host-view.js";

const CARD = { direction: "column", gap: "xs", padding: "sm", radius: "md", background: "card", border: true } as const;
const accentIf = (isPrimary: boolean) => (isPrimary ? { v: "solid", tone: "accent" } as const : { v: "outline" } as const);

export interface SaveBarView { readonly canSave: boolean; /** Why the draft cannot be saved. */ readonly reason: string | null }
const SaveBar = ({ canSave, reason, view: { locale, isBusy } }: SaveBarView & { readonly view: HostView }) => (
  <Box {...CARD}>
    {reason ? <Text size="xs" tone="warning">{reason}</Text> : null}
    <SplitRow>
      <HRow>
        <Btn v="solid" tone="accent" disabled={!canSave} onPress={saveDraft}>{m.common_save({}, { locale })}</Btn>
        <Btn v="outline" disabled={isBusy} onPress={discardDraft}>{m.common_undo({}, { locale })}</Btn>
      </HRow>
      <Muted truncate>{m.common_unsaved({}, { locale })}</Muted>
    </SplitRow>
  </Box>
);

interface LeaseLimits { readonly isRepoOff: boolean; readonly isGlobalOff: boolean; /** Nothing can be delegated. */ readonly isOff: boolean }
function leaseLimits({ snap }: HostView): LeaseLimits {
  const isRepoOff = isRepoDelegationOff(), isGlobalOff = snap?.globalPolicy?.delegation?.enabled === false;
  return { isRepoOff, isGlobalOff, isOff: isGlobalOff && (isRepoOff || !curRepo()) };
}
const DEFAULT_MAX_DECISIONS = 5;
/** For how long, and where, the agents may decide alone. */
function LeaseDrawer({ view: { snap, locale, isBusy, pending }, limits: { isRepoOff, isGlobalOff, isOff }, hasSaveBar }: { readonly view: HostView; readonly limits: LeaseLimits; readonly hasSaveBar: boolean }) {
  const lo = { locale }, { preset, scope } = read(leaseDrawerAtom), canUseRepo = Boolean(curRepo()) && !isRepoOff, close = () => patchLeaseDrawer({ isOpen: false });
  const { delegation } = (scope === "repo" && canUseRepo ? snap?.policy : snap?.globalPolicy) ?? {}, max = String(delegation?.max_decisions_per_lease ?? DEFAULT_MAX_DECISIONS);
  return (
    <Box {...CARD} shrink={false} maxHeight={280}>
      <SplitRow>
        <Text size="sm" weight="semibold">{m.delegation_drawer_title({}, lo)}</Text>
        <GhostIcon icon="close" label={m.delegation_drawer_close({}, lo)} onPress={close} />
      </SplitRow>
      <Box direction="column" gap="xs" grow minHeight={0} scroll="y">
        <Segmented columns={4} items={getLeaseTtlPresets(locale).map(({ id, label }) => ({ id, label, active: preset === id, disabled: isBusy, onPress: () => patchLeaseDrawer({ preset: id }) }))} />
        <Segmented columns={1} items={[
          { id: "repo", label: m.delegation_scope_repo({}, lo), active: scope === "repo" && canUseRepo, disabled: isBusy || !canUseRepo, onPress: () => patchLeaseDrawer({ scope: "repo" }) },
          { id: "global", label: m.delegation_scope_global({}, lo), active: scope === "global" || !canUseRepo, disabled: isBusy || isGlobalOff, onPress: () => patchLeaseDrawer({ scope: "global" }) },
        ]} />
        <Muted>{isRepoOff && !isGlobalOff ? m.delegation_drawer_repo_disabled_hint({}, lo) : m.delegation_drawer_hint({ max }, lo)}</Muted>
      </Box>
      <HRow wrap>
        <Btn {...accentIf(!hasSaveBar)} disabled={isBusy || isOff} onPress={() => void grantLease()}>{pending === "grant-lease" ? m.delegation_granting({}, lo) : m.delegation_grant_btn({}, lo)}</Btn>
        <Btn v="outline" disabled={isBusy} onPress={close}>{m.common_cancel({}, lo)}</Btn>
      </HRow>
    </Box>
  );
}

const SCOPE_NAMES = { worktree: m.scope_worktree, project: m.scope_project, host: m.scope_host } as const;
/** Opens the review data. It is an icon only when another button needs the room. */
function DiagnosisButton({ view: { locale, hostId }, scope, isSmall }: { readonly view: HostView; readonly scope: TimelineScope; readonly isSmall: boolean }) {
  const lo = { locale }, tone = drawerHost() === hostId ? "accent" : "neutral";
  const toggle = () => {
    patchLeaseDrawer({ isOpen: false });
    void toggleReviewDrawer(hostId);
  };
  if (isSmall) return <IconButton icon="activity" label={m.review_diag_title({}, lo)} tooltip={m.review_diag_title({}, lo)} size="xs" variant="ghost" tone={tone} onPress={toggle} />;
  return <Btn icon="activity" tip={m.review_diag_tip({ scope: SCOPE_NAMES[scope]({}, lo) }, lo)} tone={tone} onPress={toggle}>{m.review_diag_open({}, lo)}</Btn>;
}
function Versions({ view, view: { snap, locale, cli, isBusy, pending }, diagnosedScope, canAccent }: { readonly view: HostView; readonly diagnosedScope: TimelineScope | null; readonly canAccent: boolean }) {
  const lo = { locale }, { pluginVersion, cliVersion, pluginUpdate } = snap ?? {}, version = <Muted truncate>{pluginVersion ? `v${pluginVersion}` : "—"}</Muted>, cliText = cliVersion ? <Muted truncate>{`CLI ${cliVersion}`}</Muted> : null;
  const both = pluginVersion && cliVersion && cliVersion !== pluginVersion ? m.system_footer_plugin_cli({ plugin: pluginVersion, cli: cliVersion }, lo) : null, diagnosis = (isSmall: boolean) => (diagnosedScope && pluginVersion ? <DiagnosisButton view={view} scope={diagnosedScope} isSmall={isSmall} /> : null);
  if (snap?.cliMissing) return <HRow>{version}{diagnosis(false)}</HRow>;
  if (cli.isOld) return <HRow>{version}{cliText}{diagnosis(true)}<Btn {...accentIf(canAccent)} icon="upload" tip={m.system_footer_upgrade_tip({ version: cli.wanted ?? "" }, lo)} disabled={cli.isLocked} onPress={() => void installCli()}>{pending === "install-cli" ? m.common_upgrading({}, lo) : m.common_upgrade({}, lo)}</Btn></HRow>;
  if (pluginUpdate?.updateAvailable && !pluginUpdate.isDevInstall) {
    const { latestVersion, approvalCommand } = pluginUpdate;
    if (approvalCommand) return <HRow>{version}{diagnosis(true)}<Btn v="outline" icon="copy" tip={m.system_plugin_approval_hint({}, lo)} onPress={() => void copyText(approvalCommand, m.system_plugin_approval_copied({}, lo))}>{m.system_plugin_approval_copy_btn({}, lo)}</Btn></HRow>;
    return <HRow>{version}{diagnosis(true)}<Btn v="outline" icon="upload" tip={m.system_plugin_update_tip({ version: latestVersion }, lo)} disabled={isBusy} onPress={() => void updatePlugin()}>{pending === "update-plugin" ? m.system_plugin_updating({}, lo) : m.system_plugin_update_short({ version: latestVersion }, lo)}</Btn></HRow>;
  }
  return both && !diagnosedScope ? <Muted truncate>{both}</Muted> : <HRow>{version}{both ? cliText : null}{diagnosis(Boolean(both))}</HRow>;
}

function PresenceButton({ view: { locale, isBusy, isResting, pending }, isOff, canAccent }: { readonly view: HostView; readonly isOff: boolean; readonly canAccent: boolean }) {
  const lo = { locale }, { isOpen } = read(leaseDrawerAtom);
  if (isResting) {
    const label = pending === "revoke-lease" ? m.delegation_footer_revoking : m.delegation_footer_revoke;
    return <Btn {...accentIf(canAccent)} tip={m.delegation_footer_revoke_tip({}, lo)} disabled={isBusy} onPress={() => void revokeLease()}>{label({}, lo)}</Btn>;
  }
  const toggle = () => {
    closeReviewDrawer();
    patchLeaseDrawer(isOpen ? { isOpen: false } : { isOpen: true, scope: curRepo() && !isRepoDelegationOff() ? "repo" : "global" });
  };
  return <Btn v={isOpen ? "ghost" : "outline"} tone="neutral" tip={isOff ? m.delegation_footer_disabled_tip({}, lo) : m.delegation_footer_btn_tip({}, lo)} disabled={isBusy || isOff} onPress={toggle}>{m.delegation_footer_btn({}, lo)}</Btn>;
}
function PauseButton({ view: { snap, locale, isBusy } }: { readonly view: HostView }) {
  const isPaused = Boolean(snap?.paused), label = isPaused ? m.footer_resume_dispatch({}, { locale }) : m.footer_pause_dispatch({}, { locale });
  return <IconButton icon={isPaused ? "play" : "pause"} label={label} tooltip={label} size="xs" variant={isPaused ? "solid" : "ghost"} tone={isPaused ? "warning" : "neutral"} disabled={isBusy} onPress={() => setPaused(!isPaused)} />;
}

/** Only one button of the panel may have the accent color: save, then the lease, then an upgrade. */
export function PanelFooter({ view, saveBar, diagnosedScope, hasNoticeAccent }: { readonly view: HostView; readonly saveBar: SaveBarView | null; /** The scope of the review data, or null when it cannot be shown now. */ readonly diagnosedScope: TimelineScope | null; readonly hasNoticeAccent: boolean }) {
  const { isReady, isResting } = view, limits = leaseLimits(view), hasSaveBar = saveBar !== null, isDrawerOpen = isReady && read(leaseDrawerAtom).isOpen && !limits.isOff, isFree = !hasSaveBar && !isDrawerOpen, isRestingFirst = isReady && isResting && isFree;
  return (
    <Box direction="column" gap="xs" shrink={false}>
      {saveBar ? <SaveBar {...saveBar} view={view} /> : null}
      {isDrawerOpen ? <LeaseDrawer view={view} limits={limits} hasSaveBar={hasSaveBar} /> : null}
      <Separator />
      <SplitRow>
        <Grow><HRow><Versions view={view} diagnosedScope={diagnosedScope} canAccent={isFree && !isRestingFirst && !hasNoticeAccent} /></HRow></Grow>
        {isReady ? <NoShrink><HRow><PresenceButton view={view} isOff={limits.isOff} canAccent={isRestingFirst} /><PauseButton view={view} /></HRow></NoShrink> : null}
      </SplitRow>
    </Box>
  );
}
