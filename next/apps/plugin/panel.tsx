import { Box, type PanelContext, read, Text } from "orca";
import { m } from "./i18n/index.js";
import { listen } from "./panel/flow/events.js";
import { syncKeepAlive } from "./panel/flow/keep-alive.js";
import { drawerHost } from "./panel/flow/review-drawer.js";
import { startPanel } from "./panel/flow/start.js";
import { PanelFooter } from "./panel/footer.js";
import { HostQuestion, PanelHeader } from "./panel/header.js";
import { Notices } from "./panel/notice.js";
import { ReviewDrawer } from "./panel/review-drawer.js";
import { SettingsPage } from "./panel/settings/settings-page.js";
import { leaseDrawerAtom, noticeAtom, savesInFlightAtom, selectedWorktreeAtom } from "./panel/state/atoms.js";
import { curSettingsTab, curTimelineScope, isInSettings } from "./panel/state/reads.js";
import { visibility } from "./panel/state/timers.js";
import { TimelineView } from "./panel/timeline/view.js";
import { readHostView } from "./panel/view/host-view.js";
import { findHostNotice } from "./panel/view/notice.js";
import { canSaveDraft, readSettingsView } from "./panel/view/settings-view.js";
import { lastSyncClock, readActiveWorktree, readTimelineProps } from "./panel/view/timeline-props.js";

export { modelIconPath } from "./panel/ui/cards.js";
export { buildManualUpgradeCmd } from "./panel/upgrade-command.js";
export { normalizeWorktreePath } from "./worktree-path.js";

export function setup(ctx: PanelContext): void {
  listen(ctx);
  void startPanel();
}

/** The panel of OwlGate in Orca. Only one button at a time has the accent color, so this is where that is decided. */
export default function Panel() {
  if (visibility.atom) syncKeepAlive(Boolean(read(visibility.atom)));
  const view = readHostView(), settings = readSettingsView(view), { snap, hostId, label, locale, cli, isReady, isStale, isResting } = view, { edited, check } = settings, inSettings = isInSettings(), isLeaseOpen = read(leaseDrawerAtom).isOpen, isSyncing = read(savesInFlightAtom) > 0;
  const saveBar = inSettings && curSettingsTab() === "review" && snap && edited.isDirty ? { canSave: canSaveDraft(settings), reason: check.ok ? null : check.reason } : null;
  const footerHasAccent = saveBar !== null || (isReady && (isLeaseOpen || isResting)), problem = findHostNotice(view, footerHasAccent), hasNoticeAccent = Boolean(problem?.hasAccent), canAccent = !footerHasAccent && !hasNoticeAccent && !cli.isOld;
  const scope = curTimelineScope(), canDiagnose = !inSettings && isReady, isDiagnosing = canDiagnose && drawerHost() === hostId && !isLeaseOpen, clock = inSettings && isStale && !problem ? lastSyncClock(view) : null;
  return (
    <Box direction="column" gap="xs" height="100%" minHeight={0}>
      <Box direction="column" gap="xs" shrink={false}>
        <PanelHeader view={view} />
        {clock ? <Text muted size="xs">{m.timeline_stale_prior({ clock }, { locale })}</Text> : null}
        <HostQuestion view={view} scopeKey={edited.scopeKey} />
        <Notices problem={problem} receipt={read(noticeAtom)} view={view} />
      </Box>
      <Box direction="column" gap="sm" grow minHeight={0} scroll="y">
        {inSettings ? <SettingsPage view={settings} canAccent={canAccent} isSyncing={isSyncing} />
          : <TimelineView {...readTimelineProps(view, { suppressAccentPrimary: !canAccent || isDiagnosing, hidesStaleLine: Boolean(problem?.isStaleData) })} />}
      </Box>
      {isDiagnosing && snap ? <ReviewDrawer snap={snap} scope={scope} hostLabel={label} activeWt={readActiveWorktree()} selected={read(selectedWorktreeAtom)} locale={locale} canAccent={canAccent} /> : null}
      <PanelFooter view={view} saveBar={saveBar} diagnosedScope={canDiagnose ? scope : null} hasNoticeAccent={hasNoticeAccent} />
    </Box>
  );
}
