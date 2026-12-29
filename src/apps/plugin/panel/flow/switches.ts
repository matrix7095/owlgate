import { plugin, read, set } from "orca";
import type { WorktreeBadgeConfig } from "../../../../kernel/worktree-badge.js";
import { m } from "../../i18n/index.js";
import type { V1ActionResult } from "../../views/replies.js";
import { noticeAtom, snapshotCacheAtom } from "../state/atoms.js";
import { patchSnapshots, snapshotCache } from "../state/caches.js";
import { autoUpdateSwitch, badgeOf, badgeSwitch, type HostSwitch, pauseSwitch } from "../state/pending-writes.js";
import { curHost, curLocale, curRepo, hostSnapshot, isSnapshotOld, messageOf } from "../state/reads.js";
import { applySnapshot } from "./apply-snapshot.js";

/** Switches of a host. They move at once, and move back when the host says no. */
interface Flip<T> { readonly method: "v1.pause.set" | "v1.worktreeBadge.set" | "v1.cliAutoUpdate.set"; readonly request: Readonly<Record<string, boolean>>; readonly value: T; readonly okText: string; readonly failText: string }

async function flip<T>(target: HostSwitch<T>, { method, request, value, okText, failText }: Flip<T>): Promise<void> {
  const hostId = curHost(), snap = hostSnapshot(), global = method === "v1.cliAutoUpdate.set", key = global ? "*" : hostId;
  const id = target.choose(key, value, snap), repoRoot = curRepo(), show = (next: T) => {
    const hosts = global ? new Set([curHost(), ...Object.keys(read(snapshotCacheAtom))]) : [hostId];
    for (const host of hosts) patchSnapshots(host, (old) => target.writeTo(old, next));
  };
  if (snap) show(value);
  set(noticeAtom, null);
  const reply = await plugin.request<V1ActionResult | null>(method, { hostId, ...request, ...(repoRoot ? { repoRoot } : {}), locale: curLocale() }, { timeoutMs: 60_000 }).catch((err: unknown): V1ActionResult => ({ ok: false, error: messageOf(err, failText) }));
  const isOk = Boolean(reply?.ok), answer = reply?.snapshot, confirmed = answer ? target.readFrom(answer) : value;
  if (!target.isNewest(key, id)) {
    if (isOk) target.confirmOlder(key, id, confirmed);
    return;
  }
  const before = target.settle(key, id, isOk), cached = snapshotCache.get(hostId);
  if (isOk && answer) applySnapshot(answer, { isPush: true });
  else if (isOk && cached) snapshotCache.set(hostId, { ...cached, snapshot: target.writeTo(cached.snapshot, value) });
  else if (!isOk && before) show(before.value);
  if (global && isOk) show(confirmed);
  if (curHost() === hostId) showReceipt(reply, okText, failText);
}

function showReceipt(reply: V1ActionResult | null, okText: string, failText: string): void {
  set(noticeAtom, reply?.ok ? { tone: "success", text: reply.message ?? okText } : { tone: "danger", text: reply?.error ?? reply?.message ?? failText });
}

export function setPaused(paused: boolean): void {
  const lo = { locale: curLocale() };
  void flip(pauseSwitch, { method: "v1.pause.set", request: { paused }, value: paused, okText: paused ? m.notice_paused_on({}, lo) : m.notice_paused_off({}, lo), failText: m.notice_pause_failed({}, lo) });
}
export function setBadgeEnabled(enabled: boolean): void {
  const lo = { locale: curLocale() }, value: WorktreeBadgeConfig = { ...badgeOf(hostSnapshot()), enabled };
  void flip(badgeSwitch, { method: "v1.worktreeBadge.set", request: { enabled }, value, okText: enabled ? m.notice_badge_enabled({}, lo) : m.notice_badge_disabled({}, lo), failText: m.notice_badge_failed({}, lo) });
}
export function setAutoUpdate(enabled: boolean): void {
  const snap = hostSnapshot();
  if (!snap || isSnapshotOld() || snap.hostError || snap.cliMissing || snap.cliAutoUpdate?.envDisabled) return;
  const lo = { locale: curLocale() };
  void flip(autoUpdateSwitch, { method: "v1.cliAutoUpdate.set", request: { enabled }, value: enabled, okText: enabled ? m.notice_cli_auto_update_on({}, lo) : m.notice_cli_auto_update_off({}, lo), failText: m.notice_cli_auto_update_failed({}, lo) });
}
