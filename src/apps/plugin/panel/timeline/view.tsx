import { Button, Separator, Skeleton, Stack, Text } from "orca";
import type { DelegationDecisionRecord } from "../../../../ports/store.js";
import { m } from "../../i18n/index.js";
import { HRow, Segmented } from "../ui/layout.js";
import type { TimelineContext, TimelineProps } from "./context.js";
import { HostScope } from "./host-scope.js";
import { ProjectScope } from "./project-scope.js";
import { locateWorktree } from "./scope.js";
import { WorktreeScope } from "./worktree-scope.js";

function NoSnapshot({ locale, isLoading, hostId, hostLabel, activeWt }: TimelineProps) {
  const lo = { locale }, name = activeWt?.hostId === hostId ? activeWt.displayName : "";
  if (!isLoading) return <Stack gap="xs"><Text size="sm" weight="semibold" truncate>{name || hostLabel}</Text><Text size="xs" muted>{m.panel_no_snapshot_body({}, lo)}</Text></Stack>;
  return (
    <Stack gap="md">
      {name ? <Text size="sm" weight="semibold" truncate>{name}</Text> : null}
      <Skeleton shape="text" lines={2} label={m.timeline_skeleton_title({}, lo)} />
      <Separator />
      <Skeleton shape="block" lines={3} label={m.timeline_skeleton_steps({}, lo)} />
    </Stack>
  );
}
/** The way back after the owner opened a worktree from a wider scope. */
function ReturnButtons({ locale, scope, returnScope, worktree: { isActive, activeOnHost }, actions }: TimelineContext) {
  const lo = { locale };
  if (scope !== "worktree" || !returnScope) return null;
  return (
    <HRow wrap>
      <Button size="xs" variant="ghost" onPress={() => actions.returnTo(returnScope)}>{returnScope === "host" ? m.timeline_return_host({}, lo) : m.timeline_return_project({}, lo)}</Button>
      {activeOnHost && !isActive ? <Button size="xs" variant="outline" onPress={() => actions.returnTo("worktree")}>{m.timeline_return_current({}, lo)}</Button> : null}
    </HRow>
  );
}

/** The steps of the reviews: of one worktree, of its project or of the host. */
export function TimelineView(props: TimelineProps) {
  const { snap, locale, scope, hostId, hostLabel, activeWt, selectedWorktreePath, isStale, actions } = props, lo = { locale };
  if (!snap) return <NoSnapshot {...props} />;
  const { pendingDecisions = [], recentDecisions = [] } = snap.delegation ?? {}, decisions = new Map<string, DelegationDecisionRecord>([...recentDecisions, ...pendingDecisions].map((decision) => [decision.caseId, decision]));
  const t: TimelineContext = { ...props, snap, worktree: locateWorktree(snap, hostId, hostLabel, activeWt, selectedWorktreePath), isCurrent: snap.hostId === hostId && !isStale && !snap.hostError && !snap.cliMissing, pendingDecisions, decisionOf: (caseId) => decisions.get(caseId) };
  const labels = [["worktree", m.scope_worktree({}, lo)], ["project", m.scope_project({}, lo)], ["host", m.scope_host({}, lo)]] as const;
  return (
    <Stack gap="sm">
      <Segmented columns={3} items={labels.map(([id, label]) => ({ id, label, active: scope === id, onPress: () => actions.changeScope(id) }))} />
      <ReturnButtons {...t} />
      {scope === "project" ? <ProjectScope t={t} /> : scope === "host" ? <HostScope t={t} /> : <WorktreeScope t={t} />}
    </Stack>
  );
}
