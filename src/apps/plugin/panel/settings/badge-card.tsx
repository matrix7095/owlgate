import { Box, read, set, Switch, Text } from "orca";
import { m } from "../../i18n/index.js";
import { setBadgeEnabled } from "../flow/switches.js";
import { openTipAtom } from "../state/atoms.js";
import { badgeOf } from "../state/pending-writes.js";
import { GhostIcon, HRow, Muted, NoShrink, SplitRow } from "../ui/layout.js";
import type { HostView } from "../view/host-view.js";

const ABOUT = { minimal: m.settings_badge_desc_minimal, text: m.settings_badge_desc_text, emoji: m.settings_badge_desc_emoji } as const;
/** The mark that OwlGate sets on a worktree in the list of Orca. */
export function BadgeCard({ view: { snap, locale, isReady } }: { readonly view: HostView }) {
  const lo = { locale }, { enabled, style } = badgeOf(snap), tip = read(openTipAtom), about = (ABOUT[style] ?? ABOUT.emoji)({}, lo);
  return (
    <Box direction="column" gap="xs" padding="sm" radius="md" background="card" border>
      <SplitRow>
        <HRow>
          <Text size="sm" weight="medium">{m.settings_badge_title({}, lo)}</Text>
          <GhostIcon icon="info" label={m.settings_badge_info_label({}, lo)} tooltip={about} onPress={() => set(openTipAtom, { ...tip, badge: !tip.badge })} />
        </HRow>
        <NoShrink><Switch label={enabled ? m.common_on({}, lo) : m.common_off({}, lo)} checked={enabled} disabled={!isReady} onChange={setBadgeEnabled} /></NoShrink>
      </SplitRow>
      {tip.badge ? <Muted>{about}</Muted> : null}
    </Box>
  );
}
