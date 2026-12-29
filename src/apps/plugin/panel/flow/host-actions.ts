import { type Atom, plugin, read, set } from "orca";
import { isLocalePreference, m } from "../../i18n/index.js";
import type { V1ActionResult, V1PingResult, V1UpdatePluginResult } from "../../views/replies.js";
import type { NoticeView, Tone } from "../format/status.js";
import { sameScopePath } from "../policy/draft.js";
import { getLeaseTtlPresets, type LeaseTtlPreset } from "../policy/delegation-draft.js";
import { checkingUpdateAtom, followStateAtom, leaseDrawerAtom, localePrefAtom, noticeAtom, pendingActionAtom, pingingAtom, reviewingCaseAtom } from "../state/atoms.js";
import { patchSnapshots } from "../state/caches.js";
import { curHost, curLocale, curRepo, curSettingsTab, hostSnapshot, isInSettings, isSnapshotOld, messageOf } from "../state/reads.js";
import { applySnapshot } from "./apply-snapshot.js";
import { refreshSnapshot, tellLocale } from "./refresh.js";
import { loadDiagnostics } from "./settings-data.js";

/** Actions on the selected host that take a while. The panel shows a receipt when the owner is still on that host. */
const TIMEOUT_MS = 60_000, INSTALL_TIMEOUT_MS = 120_000, UPDATE_TIMEOUT_MS = 70_000;
interface Action {
  readonly method: string; readonly request: Readonly<Record<string, unknown>>; readonly okText: string; readonly failText?: string; readonly timeoutMs?: number;
  readonly toneOf?: (reply: V1ActionResult | null) => Tone;
  readonly noticeOf?: (err: unknown) => NoticeView | null;
  /** Runs when the host answered and the owner is still there. */ readonly onAnswer?: (isOk: boolean) => void;
}
async function run({ method, request, okText, failText = m.common_operation_failed({}, { locale: curLocale() }), timeoutMs = TIMEOUT_MS, toneOf, noticeOf, onAnswer }: Action): Promise<void> {
  const hostId = curHost(), isShown = () => curHost() === hostId;
  set(noticeAtom, null);
  try {
    const reply = await plugin.request<V1ActionResult | null>(method, { hostId, locale: curLocale(), ...request }, { timeoutMs });
    if (reply?.snapshot) applySnapshot(reply.snapshot, { isPush: true });
    if (!isShown()) return;
    onAnswer?.(Boolean(reply?.ok));
    set(noticeAtom, reply?.ok ? { tone: "success", text: reply.message ?? okText } : { tone: toneOf?.(reply) ?? "danger", text: reply?.error ?? reply?.message ?? failText });
  } catch (err) {
    if (isShown()) set(noticeAtom, noticeOf?.(err) ?? { tone: "danger", text: messageOf(err, failText) });
  }
}
/** Marks an action as running, so the panel can lock its buttons. */
async function runAs(key: string, action: Action, busy: Atom<string | null> = pendingActionAtom): Promise<void> {
  set(busy, key);
  await run(action);
  if (read(busy) === key) set(busy, null);
}
const forRepo = (): { readonly repoRoot?: string } => (curRepo() ? { repoRoot: curRepo() } : {});
/** The report lists what the action did. */
function reloadReport(): void { if (isInSettings() && curSettingsTab() === "system") void loadDiagnostics(); }

export async function installCli(isReinstall = false): Promise<void> {
  const lo = { locale: curLocale() };
  await runAs(isReinstall ? "reinstall-cli" : "install-cli", { method: "v1.installCli", request: { ...(isReinstall ? { reinstall: true } : {}), ...forRepo() }, okText: isReinstall ? m.notice_cli_reinstalled({}, lo) : m.notice_cli_updated({}, lo), timeoutMs: INSTALL_TIMEOUT_MS });
  reloadReport();
}
export async function checkUpdate(): Promise<void> {
  const lo = { locale: curLocale() }, hostId = curHost();
  set(checkingUpdateAtom, true);
  await run({ method: "v1.checkUpdate", request: forRepo(), okText: m.notice_update_check_done({}, lo), failText: m.notice_update_check_failed({}, lo) });
  set(checkingUpdateAtom, false);
  if (curHost() === hostId) void loadDiagnostics();
}
/** Orca starts the plugin again during the update, so a lost connection is the normal end. */
export async function updatePlugin(): Promise<void> {
  const lo = { locale: curLocale() }, hostId = curHost(), okText = m.notice_plugin_updating_reloading({}, lo);
  await runAs("update-plugin", {
    method: "v1.updatePlugin", request: {}, okText, failText: m.notice_plugin_update_failed({}, lo), timeoutMs: UPDATE_TIMEOUT_MS,
    toneOf: (reply) => (["approval_required", "dev_install"].includes((reply as V1UpdatePluginResult | null)?.status ?? "") ? "warning" : "danger"),
    noticeOf: (err) => (/disconnect|closed|abort|unloaded|disposed|restart/i.test(messageOf(err, String(err))) ? { tone: "neutral", text: okText } : null),
  });
  if (curHost() === hostId) reloadReport();
}
export async function ping(): Promise<void> {
  const lo = { locale: curLocale() }, hostId = curHost();
  set(pingingAtom, true);
  try {
    const reply = await plugin.request<V1PingResult | null>("v1.ping", { hostId }, { timeoutMs: TIMEOUT_MS }), connectionStats = reply?.connectionStats;
    if (curHost() !== hostId) return;
    if (connectionStats) patchSnapshots(hostId, (snap) => ({ ...snap, connectionStats }));
    if (!reply?.ok) set(noticeAtom, { tone: "warning", text: reply?.error ?? m.system_conn_ping_failed({}, lo) });
  } catch (err) {
    if (curHost() === hostId) set(noticeAtom, { tone: "danger", text: m.system_conn_ping_failed_detail({ detail: messageOf(err, String(err)) }, lo) });
  } finally {
    set(pingingAtom, false);
  }
}
export async function changeLocale(raw: string): Promise<void> {
  const preference = isLocalePreference(raw) ? raw : "auto";
  set(localePrefAtom, preference);
  set(noticeAtom, null);
  await tellLocale(preference);
  if (curHost() === "local") void refreshSnapshot(undefined, { isSilent: true });
}

/** The project turned delegation off for itself. A lease for all projects is still possible. */
export function hasDelegationTarget(): boolean {
  const snap = hostSnapshot(), repo = curRepo();
  return Boolean(read(followStateAtom) === "ready" && snap && !snap.overlay && (!repo || (snap.repoRoot && sameScopePath(snap.repoRoot, repo))));
}
export function isRepoDelegationOff(): boolean {
  const { enabled, reasonCode } = hostSnapshot()?.delegation ?? {};
  return enabled === false || reasonCode === "disabled_in_repo";
}
export const patchLeaseDrawer = (patch: Partial<{ readonly isOpen: boolean; readonly preset: LeaseTtlPreset["id"]; readonly scope: "repo" | "global" }>): void => set(leaseDrawerAtom, { ...read(leaseDrawerAtom), ...patch });
export async function grantLease(): Promise<void> {
  const locale = curLocale(), lo = { locale }, { preset: id, scope } = read(leaseDrawerAtom), presets = getLeaseTtlPresets(locale), { forDuration, untilClock } = presets.find((preset) => preset.id === id) ?? presets[1]!;
  const snap = hostSnapshot();
  if (!read(leaseDrawerAtom).isOpen || !hasDelegationTarget() || !snap || isSnapshotOld() || snap.cliMissing || snap.hostError || snap.overlay || snap.supportsTimedGrant === false || snap.delegation?.activeLease || (snap.delegation?.presence ?? snap.presence) === "resting") return;
  if (scope === "repo" ? !curRepo() || isRepoDelegationOff() : snap.globalPolicy?.delegation?.enabled === false) return;
  const request = { ...forRepo(), scopeType: scope, ...(forDuration ? { forDuration } : {}), ...(untilClock ? { untilClock } : {}) };
  await runAs("grant-lease", { method: "v2.delegation.grantLease", request, okText: m.delegation_granted({}, lo), failText: m.delegation_grant_failed({}, lo), onAnswer: (isOk) => { if (isOk) patchLeaseDrawer({ isOpen: false }); } });
}
export async function revokeLease(): Promise<void> {
  if (!hasDelegationTarget() || isSnapshotOld()) return;
  const lo = { locale: curLocale() };
  await runAs("revoke-lease", { method: "v1.delegation.revokeLease", request: forRepo(), okText: m.delegation_revoked({}, lo), failText: m.delegation_revoke_failed({}, lo), onAnswer: () => patchLeaseDrawer({ isOpen: false }) });
}
export async function reviewDecision(caseId: string, action: "accept" | "rollback"): Promise<void> {
  const lo = { locale: curLocale() };
  await runAs(caseId, {
    method: "v1.delegation.reviewDecision", request: { caseId, action, ...forRepo() }, okText: action === "accept" ? m.delegation_review_accept_ok({}, lo) : m.delegation_review_rollback_ok({}, lo), failText: m.delegation_review_failed({}, lo),
    // Some decisions can only be undone by hand. That is not a failure.
    toneOf: (reply) => (/需人工执行|manual (?:execution|rollback|compensation)/i.test(reply?.error ?? "") ? "warning" : "danger"),
  }, reviewingCaseAtom);
}
