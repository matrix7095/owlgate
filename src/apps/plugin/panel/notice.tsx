import { Box, Callout, Text, type IconName } from "orca";
import { m, type SupportedLocale } from "../i18n/index.js";
import type { V1PanelSnapshot } from "../v1-panel-service.js";
import { formatClockTime } from "./format.js";
import { Btn, Grow, HRow, NoShrink, SplitRow, type NoticeView, type Tone } from "./primitives.js";

const STALE_RED_BANNER_MS = 60_000;

export interface StatusNoticeAction {
  readonly label: string;
  readonly icon?: IconName;
  readonly variant: "solid" | "outline";
  readonly tone?: Tone;
  readonly tip?: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}

export interface PersistentStatusNotice {
  readonly kind: "load_error" | "cli_missing" | "stale" | "host_error" | "policy_error";
  readonly tone: Tone;
  readonly title: string;
  readonly text: string;
  readonly actions: readonly StatusNoticeAction[];
  readonly hasAccentPrimary: boolean;
}

export function computePersistentStatusNotice(opts: {
  readonly snap: V1PanelSnapshot | null;
  readonly isLoading: boolean;
  readonly isRefreshing: boolean;
  readonly isStaleSnapshot: boolean;
  readonly lastFetchErr: string | null;
  readonly hostLabel: string;
  readonly locale: SupportedLocale;
  readonly cliUpgradeReady: boolean;
  readonly cliIsOutdated: boolean;
  readonly cliActionLocked: boolean;
  readonly targetCliVersion: string | null;
  readonly pendingAction: string | null;
  readonly suppressAccentPrimary: boolean;
  readonly nowMs?: number;
  readonly onRetry: () => void;
  readonly onInstallCli: () => void;
}): PersistentStatusNotice | null {
  const {
    snap, isLoading, isRefreshing, isStaleSnapshot, lastFetchErr, hostLabel, locale,
    cliUpgradeReady, cliIsOutdated, cliActionLocked, targetCliVersion, pendingAction,
    suppressAccentPrimary, onRetry, onInstallCli,
  } = opts;
  const lo = { locale };
  const nowMs = opts.nowMs ?? Date.now();
  const primaryStyle = (disabled: boolean): Pick<StatusNoticeAction, "variant" | "tone" | "disabled"> =>
    suppressAccentPrimary
      ? { variant: "outline", disabled }
      : { variant: "solid", tone: "accent", disabled };

  if (!snap) {
    if (isLoading) return null;
    return {
      kind: "load_error",
      tone: "danger",
      title: m.notice_load_error_title({}, lo),
      text: lastFetchErr ?? m.notice_load_failed({}, lo),
      actions: [{ label: m.common_retry({}, lo), icon: "refresh", ...primaryStyle(isRefreshing), onPress: onRetry }],
      hasAccentPrimary: !suppressAccentPrimary,
    };
  }

  if (snap.cliMissing) {
    return {
      kind: "cli_missing",
      tone: "warning",
      title: m.notice_cli_missing_title({ host: hostLabel }, lo),
      text: m.notice_cli_missing_text({}, lo),
      actions: [{
        label: pendingAction === "install-cli" ? m.common_installing({}, lo) : m.notice_cli_install_btn({}, lo),
        icon: "download",
        tip: m.system_footer_install_tip({ version: targetCliVersion ?? snap.pluginVersion }, lo),
        ...primaryStyle(cliActionLocked),
        onPress: onInstallCli,
      }],
      hasAccentPrimary: !suppressAccentPrimary,
    };
  }

  const buildUpgradeAction = (asPrimary: boolean): StatusNoticeAction => ({
    label: pendingAction === "install-cli" ? m.common_upgrading({}, lo) : m.system_upgrade_to({ version: targetCliVersion ?? snap.pluginVersion }, lo),
    icon: "upload",
    ...(asPrimary ? primaryStyle(cliActionLocked) : { variant: "outline", disabled: cliActionLocked }),
    onPress: onInstallCli,
  });

  const hasPriorSuccess = snap.lastSuccessAt !== null;
  const staleSinceIso = snap.lastSuccessAt ?? snap.refreshedAt;
  const staleSinceMs = staleSinceIso ? Date.parse(staleSinceIso) : Number.NaN;
  const isOverOneMinuteStale = Boolean(isStaleSnapshot && Number.isFinite(staleSinceMs) && nowMs - staleSinceMs > STALE_RED_BANNER_MS);
  const staleClock = formatClockTime(staleSinceIso, locale);
  const staleErr = lastFetchErr ?? snap.hostError ?? null;

  if (isOverOneMinuteStale || (isStaleSnapshot && staleErr)) {
    const staleTitle = hasPriorSuccess ? m.notice_stale_title_prior({ clock: staleClock }, lo) : m.notice_stale_title_never({}, lo);
    const staleLead = hasPriorSuccess ? m.notice_stale_lead_prior({ clock: staleClock }, lo) : m.notice_stale_lead_never({ clock: staleClock }, lo);
    const showUpgrade = cliUpgradeReady && cliIsOutdated;
    const actions: StatusNoticeAction[] = showUpgrade
      ? [
          buildUpgradeAction(true),
          { label: m.common_retry({}, lo), icon: "refresh", variant: "outline", disabled: isRefreshing, onPress: onRetry },
        ]
      : [{ label: m.common_retry({}, lo), icon: "refresh", ...primaryStyle(isRefreshing), onPress: onRetry }];
    return {
      kind: "stale",
      tone: isOverOneMinuteStale ? "danger" : "warning",
      title: staleTitle,
      text: isOverOneMinuteStale
        ? (staleErr ? m.notice_stale_with_err({ lead: staleLead, err: staleErr }, lo) : m.notice_stale_reconnecting({ lead: staleLead, host: hostLabel }, lo))
        : staleErr!,
      actions,
      hasAccentPrimary: !suppressAccentPrimary,
    };
  }

  if (snap.hostError) {
    const actions: StatusNoticeAction[] = cliIsOutdated
      ? [buildUpgradeAction(true)]
      : [{ label: m.common_retry({}, lo), icon: "refresh", ...primaryStyle(isRefreshing), onPress: onRetry }];
    return {
      kind: "host_error",
      tone: "warning",
      title: cliIsOutdated ? m.notice_cli_outdated_title({ host: hostLabel }, lo) : m.notice_host_conn_error_title({ host: hostLabel }, lo),
      text: snap.hostError,
      actions,
      hasAccentPrimary: !suppressAccentPrimary,
    };
  }

  if (snap.policy?.error) {
    return {
      kind: "policy_error",
      tone: "danger",
      title: m.notice_policy_error_title({}, lo),
      text: snap.policy.error,
      actions: [{ label: m.common_retry({}, lo), icon: "refresh", ...primaryStyle(isRefreshing), onPress: onRetry }],
      hasAccentPrimary: !suppressAccentPrimary,
    };
  }

  return null;
}

export function PanelNoticeSlots(p: {
  readonly persistent: PersistentStatusNotice | null;
  readonly receipt: NoticeView | null;
  readonly conflictOverwriteAction: { readonly label: string; readonly onPress: () => void } | null;
  readonly cliActionLocked: boolean;
  readonly locale: SupportedLocale;
  readonly onDismissReceipt: () => void;
}) {
  const { persistent, receipt, conflictOverwriteAction, cliActionLocked, locale, onDismissReceipt } = p;
  const lo = { locale };
  const hasPersistentDanger = persistent?.tone === "danger";
  const isCompactReceipt = Boolean(
    receipt && !conflictOverwriteAction && !receipt.title && (receipt.tone === "success" || receipt.tone === "neutral"),
  );
  const receiptCalloutTone: Tone = receipt
    ? (hasPersistentDanger && receipt.tone === "danger" ? "warning" : receipt.tone)
    : "neutral";

  return (
    <>
      {persistent ? (
        <Callout tone={persistent.tone} title={persistent.title}>
          <SplitRow wrap>
            <Grow><Text size="xs">{persistent.text}</Text></Grow>
            {persistent.actions.length > 0 ? (
              <HRow wrap>
                {persistent.actions.map((act, idx) => (
                  <Btn
                    key={idx}
                    v={act.variant}
                    {...(act.tone ? { tone: act.tone } : {})}
                    {...(act.icon ? { icon: act.icon } : {})}
                    {...(act.tip ? { tip: act.tip } : {})}
                    {...(act.disabled !== undefined ? { disabled: act.disabled } : {})}
                    onPress={act.onPress}
                  >
                    {act.label}
                  </Btn>
                ))}
              </HRow>
            ) : null}
          </SplitRow>
        </Callout>
      ) : null}
      {receipt ? (
        isCompactReceipt ? (
          <Box paddingX="sm" paddingY="xs" radius="sm" background="muted">
            <SplitRow>
              <Grow>
                <Text size="xs" {...(receipt.tone === "success" ? { tone: "success" as const } : { muted: true })} truncate>
                  {receipt.text}
                </Text>
              </Grow>
              <NoShrink>
                <Btn onPress={onDismissReceipt}>{m.common_close({}, lo)}</Btn>
              </NoShrink>
            </SplitRow>
          </Box>
        ) : (
          <Callout tone={receiptCalloutTone} {...(receipt.title ? { title: receipt.title } : {})}>
            <SplitRow wrap>
              <Grow><Text size="xs">{receipt.text}</Text></Grow>
              <HRow wrap>
                {conflictOverwriteAction ? (
                  <Btn v="outline" tone="warning" disabled={cliActionLocked} onPress={conflictOverwriteAction.onPress}>
                    {conflictOverwriteAction.label}
                  </Btn>
                ) : null}
                <Btn onPress={onDismissReceipt}>{m.common_close({}, lo)}</Btn>
              </HRow>
            </SplitRow>
          </Callout>
        )
      ) : null}
    </>
  );
}
