import type { OrcaApiVersion, OrcaStatusBarUpdateParams } from "orca/worker";
import {
  computeMsUntilQuietWindowStart,
  computeQuietWindowRemainingMs,
  formatCompactRemainingMs,
  isValidIanaTimezone,
  parseClockMinutes,
  type ActiveDelegationLeaseView,
} from "../../kernel/delegation.js";
import { isDisconnected, syncBadge } from "./sync-state.js";
import { classifyPipelineAttention } from "../shared/pipeline-view.js";
import { DEFAULT_LOCALE, formatLocalHostLabel, m, type SupportedLocale } from "./i18n/index.js";
import type { PolicyDelegationQuietWindowView, V1PanelSnapshot } from "./v1-panel-service.js";

export interface HostCapabilityProbe {
  readonly has?: (method: string) => boolean;
}

export function hasHostMethod(
  host: HostCapabilityProbe | null | undefined,
  method: string,
  opts: { readonly defaultIfMissing?: boolean } = {},
): boolean {
  if (!host) return false;
  if (typeof host.has !== "function") return opts.defaultIfMissing ?? true;
  return Boolean(host.has(method));
}

export function supportsHostApiMinor(
  api: OrcaApiVersion | null | undefined,
  minMinor: number,
): boolean {
  if (!api) return true;
  return api.major > 1 || (api.major === 1 && api.minor >= minMinor);
}

const STATUSBAR_TICK_SAFETY_MS = 50;
const MAX_STATUSBAR_PRE_WINDOW_TICK_MS = 300_000;
export const STATUSBAR_SCRIPT_POLL_MS = 60_000;

export interface StatusBarTickPlan {
  readonly kind: StatusBarDelegationKind | null;
  readonly delayMs: number | null;
  readonly refreshScript?: boolean;
}

export type StatusBarDelegationKind =
  | "disabled_in_repo"
  | "delegated_lease"
  | "delegated_quiet_window"
  | "delegated_script"
  | "delegated_other"
  | "online_override"
  | "online_scheduled"
  | "online_script"
  | "online";

type ResolvedStatusBarDelegation =
  | { readonly kind: "disabled_in_repo" }
  | {
    readonly kind: "delegated_lease";
    readonly remainingMs: number;
    readonly activeLease: ActiveDelegationLeaseView | null;
    readonly remainingBudget: number | null;
  }
  | {
    readonly kind: "delegated_quiet_window";
    readonly remainingMs: number;
    readonly quietWindow: PolicyDelegationQuietWindowView;
  }
  | { readonly kind: "delegated_script" }
  | { readonly kind: "delegated_other" }
  | {
    readonly kind: "online_override";
    readonly remainingMs: number;
    readonly expiresAt: string;
  }
  | {
    readonly kind: "online_scheduled";
    readonly quietWindow: PolicyDelegationQuietWindowView;
    readonly msUntilStart: number | null;
  }
  | { readonly kind: "online_script" }
  | { readonly kind: "online" };

function normalizeValidQuietWindow(
  raw: PolicyDelegationQuietWindowView | null | undefined,
): PolicyDelegationQuietWindowView | null {
  if (!raw) return null;
  const start = typeof raw.start === "string" ? raw.start.trim() : "";
  const end = typeof raw.end === "string" ? raw.end.trim() : "";
  const timezone = typeof raw.timezone === "string" ? raw.timezone.trim() : "";
  if (!start || !end || !timezone || start === end) return null;
  if (parseClockMinutes(start) === null || parseClockMinutes(end) === null || !isValidIanaTimezone(timezone)) {
    return null;
  }
  return { start, end, timezone };
}

function extractQuietWindow(snap: V1PanelSnapshot): PolicyDelegationQuietWindowView | null {
  const fromDelegation = normalizeValidQuietWindow(snap.delegation?.quietWindow);
  if (fromDelegation) return fromDelegation;
  const fromPolicy = normalizeValidQuietWindow(snap.policy?.delegation?.quiet_window);
  if (fromPolicy) return fromPolicy;
  const fromGlobal = normalizeValidQuietWindow(snap.globalPolicy?.delegation?.quiet_window);
  if (fromGlobal) return fromGlobal;
  const rp = snap.delegation?.reasonParams;
  if (rp && typeof rp["start"] === "string" && typeof rp["end"] === "string" && typeof rp["timezone"] === "string") {
    return normalizeValidQuietWindow({ start: rp["start"], end: rp["end"], timezone: rp["timezone"] });
  }
  return null;
}

function resolveEffectiveNowMs(
  snap: V1PanelSnapshot,
  nowMs?: number,
): { readonly nowMs: number; readonly live: boolean } {
  if (typeof nowMs === "number" && Number.isFinite(nowMs)) return { nowMs, live: true };
  const parsedRef = typeof snap.refreshedAt === "string" ? Date.parse(snap.refreshedAt) : Number.NaN;
  return { nowMs: Number.isFinite(parsedRef) ? parsedRef : Date.now(), live: false };
}

function resolveStatusBarDelegation(
  snap: V1PanelSnapshot,
  nowMs?: number,
): ResolvedStatusBarDelegation {
  const { nowMs: effectiveNowMs, live } = resolveEffectiveNowMs(snap, nowMs);
  const del = snap.delegation;
  const route = del?.route;
  const quietWindow = extractQuietWindow(snap);
  if (del && (del.enabled === false || del.reasonCode === "disabled_in_repo")) {
    return { kind: "disabled_in_repo" };
  }

  if (del?.activeLease || route === "lease") {
    const lease = del?.activeLease ?? null;
    if (lease?.expiresAt) {
      const expMs = Date.parse(lease.expiresAt);
      if (Number.isFinite(expMs)) {
        const remMs = expMs - effectiveNowMs;
        if (remMs > 0) {
          const remainingBudget = typeof del?.remainingBudget === "number"
            ? Math.max(0, del.remainingBudget)
            : Math.max(0, lease.maxDecisions - lease.usedDecisions);
          return { kind: "delegated_lease", remainingMs: remMs, activeLease: lease, remainingBudget };
        }
      }
    } else if (typeof del?.remainingLeaseMs === "number" && Number.isFinite(del.remainingLeaseMs) && del.remainingLeaseMs > 0) {
      const refMs = typeof snap.refreshedAt === "string" ? Date.parse(snap.refreshedAt) : Number.NaN;
      const elapsed = live && Number.isFinite(refMs) ? Math.max(0, effectiveNowMs - refMs) : 0;
      const remMs = del.remainingLeaseMs - elapsed;
      if (remMs > 0) {
        return {
          kind: "delegated_lease",
          remainingMs: remMs,
          activeLease: null,
          remainingBudget: typeof del.remainingBudget === "number" ? Math.max(0, del.remainingBudget) : null,
        };
      }
    }
  }

  if (route === "script_resting") return { kind: "delegated_script" };
  if (route === "script_online") return { kind: "online_script" };

  const overrideUntil = del?.onlineOverrideUntil
    ?? (del?.reasonCode === "online_override" && typeof del.reasonParams?.["expiresAt"] === "string"
      ? del.reasonParams["expiresAt"]
      : null);
  if (overrideUntil) {
    const ovMs = Date.parse(overrideUntil);
    if (Number.isFinite(ovMs) && ovMs > effectiveNowMs) {
      return { kind: "online_override", remainingMs: ovMs - effectiveNowMs, expiresAt: overrideUntil };
    }
  }

  if (del && quietWindow) {
    const qwRem = computeQuietWindowRemainingMs(effectiveNowMs, quietWindow);
    if (qwRem !== null && qwRem > 0) {
      return { kind: "delegated_quiet_window", remainingMs: qwRem, quietWindow };
    }
    return {
      kind: "online_scheduled",
      quietWindow,
      msUntilStart: computeMsUntilQuietWindowStart(effectiveNowMs, quietWindow),
    };
  }

  if (route !== "lease" && route !== "quiet_window" && (del?.presence ?? snap.presence) === "resting") {
    return { kind: "delegated_other" };
  }
  return { kind: "online" };
}

function formatGateSummary(snap: V1PanelSnapshot, locale: SupportedLocale): string | null {
  let runningCount = 0;
  let humanCount = 0;
  let errorCount = 0;
  for (const p of snap.pipelines ?? []) {
    const attention = classifyPipelineAttention(p);
    if (attention === "human") humanCount += 1;
    else if (attention === "error") errorCount += 1;
    else if (p.state === "running") runningCount += 1;
  }
  const o = { locale };
  const parts: string[] = [];
  if (runningCount > 0) parts.push(m.statusbar_tip_gates_running({ count: runningCount }, o));
  if (humanCount > 0) parts.push(m.statusbar_tip_gates_human({ count: humanCount }, o));
  if (errorCount > 0) parts.push(m.statusbar_tip_gates_error({ count: errorCount }, o));
  return parts.length > 0 ? m.statusbar_tip_gates_summary({ parts: parts.join(" · ") }, o) : null;
}

function buildStatusTooltip(head: string, gateSummary: string | null, locale: SupportedLocale): string {
  const o = { locale };
  if (!gateSummary) return m.statusbar_tip_inline_toggle({ head }, o);
  return [head, gateSummary, m.statusbar_tip_click_footer({}, o)].join("\n");
}

export function hasConfiguredDelegationScript(snap: V1PanelSnapshot | null | undefined): boolean {
  if (!snap) return false;
  const del = snap.delegation;
  if (del && (del.enabled === false || del.reasonCode === "disabled_in_repo")) {
    return false;
  }
  if (del?.route === "script_resting" || del?.route === "script_online") return true;
  if (del) {
    return typeof del.script === "string" && del.script.trim().length > 0;
  }
  const fromPolicy = typeof snap.policy?.delegation?.script === "string" ? snap.policy.delegation.script.trim() : "";
  if (fromPolicy) return true;
  const fromGlobal = typeof snap.globalPolicy?.delegation?.script === "string" ? snap.globalPolicy.delegation.script.trim() : "";
  return fromGlobal.length > 0;
}

export function isDelegationScriptPollingActive(
  snap: V1PanelSnapshot | null | undefined,
  nowMs: number,
): boolean {
  return computeNextStatusBarTick(snap ?? null, nowMs).refreshScript === true;
}

export function computeNextStatusBarTick(
  snap: V1PanelSnapshot | null,
  nowMs: number,
): StatusBarTickPlan {
  if (!snap || !Number.isFinite(nowMs)) return { kind: null, delayMs: null };
  const currentHost = snap.hosts.find((h) => h.hostId === snap.hostId);
  if (snap.cliMissing || snap.dataStale || currentHost?.stale || snap.paused) {
    return { kind: null, delayMs: null };
  }
  const resolved = resolveStatusBarDelegation(snap, nowMs);
  const scriptConfigured = hasConfiguredDelegationScript(snap);
  const scriptDelayMs = STATUSBAR_SCRIPT_POLL_MS + STATUSBAR_TICK_SAFETY_MS;

  if (resolved.kind === "delegated_lease") {
    const mod = resolved.remainingMs % 60_000;
    const untilChange = mod === 0 ? 60_000 : mod;
    return { kind: resolved.kind, delayMs: Math.min(60_000, untilChange) + STATUSBAR_TICK_SAFETY_MS };
  }
  if (resolved.kind === "delegated_quiet_window") {
    const mod = resolved.remainingMs % 60_000;
    const untilChange = mod === 0 ? 60_000 : mod;
    return {
      kind: resolved.kind,
      delayMs: Math.min(60_000, untilChange) + STATUSBAR_TICK_SAFETY_MS,
      ...(scriptConfigured ? { refreshScript: true } : {}),
    };
  }
  if (resolved.kind === "delegated_script" || resolved.kind === "online_script") {
    return { kind: resolved.kind, delayMs: scriptDelayMs, refreshScript: true };
  }
  if (resolved.kind === "online_override" && resolved.remainingMs > 0) {
    return {
      kind: resolved.kind,
      delayMs: Math.min(MAX_STATUSBAR_PRE_WINDOW_TICK_MS, resolved.remainingMs + STATUSBAR_TICK_SAFETY_MS),
    };
  }
  if (resolved.kind === "online_scheduled" && resolved.msUntilStart !== null && resolved.msUntilStart > 0) {
    const windowDelayMs = Math.min(MAX_STATUSBAR_PRE_WINDOW_TICK_MS, resolved.msUntilStart + STATUSBAR_TICK_SAFETY_MS);
    if (scriptConfigured && windowDelayMs > scriptDelayMs) {
      return { kind: resolved.kind, delayMs: scriptDelayMs, refreshScript: true };
    }
    return {
      kind: resolved.kind,
      delayMs: windowDelayMs,
      ...(scriptConfigured ? { refreshScript: true } : {}),
    };
  }
  if (resolved.kind === "online" && scriptConfigured) {
    return { kind: resolved.kind, delayMs: scriptDelayMs, refreshScript: true };
  }
  return { kind: resolved.kind, delayMs: null };
}

export function deriveStatusBarUpdate(
  snap: V1PanelSnapshot | null,
  _activeWorktreePath?: string | null,
  locale: SupportedLocale = DEFAULT_LOCALE,
  nowMs?: number,
): OrcaStatusBarUpdateParams {
  const o = { locale };
  const mk = (text: string, tone: "neutral" | "success" | "warning" | "danger", tooltip: string): OrcaStatusBarUpdateParams => ({
    id: "owlgate", icon: "gauge", text, tone, tooltip,
  });
  if (!snap) return mk("OwlGate", "neutral", m.statusbar_tip_default({}, o));

  const currentHost = snap.hosts.find((h) => h.hostId === snap.hostId);
  const hostLabel = formatLocalHostLabel(snap.hostId, currentHost?.label, locale);

  if (snap.cliMissing) return mk(m.statusbar_disconnected({}, o), "danger", m.statusbar_tip_cli_missing({ host: hostLabel }, o));
  if (snap.dataStale || currentHost?.stale || snap.persistPruned) {
    if (isDisconnected(currentHost, snap.hostError)) return mk(m.statusbar_offline({}, o), "warning", m.statusbar_tip_offline({ host: hostLabel }, o));
    const badge = syncBadge(locale, currentHost, snap.hostError, false);
    return mk(`OwlGate · ${badge.text}`, badge.tone, `${hostLabel} · ${badge.text}`);
  }

  const gateSummary = formatGateSummary(snap, locale);
  if (snap.paused) {
    return mk(
      m.statusbar_paused({}, o),
      "warning",
      buildStatusTooltip(m.statusbar_tip_paused({ host: hostLabel }, o), gateSummary, locale),
    );
  }

  const resolved = resolveStatusBarDelegation(snap, nowMs);
  switch (resolved.kind) {
    case "delegated_lease": {
      const rem = formatCompactRemainingMs(resolved.remainingMs);
      const detail = !rem
        ? ""
        : resolved.activeLease
          ? (resolved.remainingBudget === 0
            ? m.statusbar_tip_delegated_lease_exhausted({ rem }, o)
            : m.statusbar_tip_delegated_lease({
              rem,
              remaining: resolved.remainingBudget ?? Math.max(0, resolved.activeLease.maxDecisions - resolved.activeLease.usedDecisions),
              max: resolved.activeLease.maxDecisions,
            }, o))
          : m.statusbar_tip_delegated_rem({ rem }, o);
      return mk(
        rem ? m.statusbar_delegated_rem({ rem }, o) : m.statusbar_delegated({}, o),
        "success",
        buildStatusTooltip(m.statusbar_tip_delegated({ host: hostLabel, detail }, o), gateSummary, locale),
      );
    }
    case "delegated_quiet_window": {
      const rem = formatCompactRemainingMs(resolved.remainingMs);
      const detail = rem
        ? m.statusbar_tip_delegated_window({ rem, start: resolved.quietWindow.start, end: resolved.quietWindow.end }, o)
        : "";
      return mk(
        rem ? m.statusbar_delegated_rem({ rem }, o) : m.statusbar_delegated({}, o),
        "success",
        buildStatusTooltip(m.statusbar_tip_delegated({ host: hostLabel, detail }, o), gateSummary, locale),
      );
    }
    case "delegated_script":
      return mk(
        m.statusbar_delegated({}, o),
        "success",
        buildStatusTooltip(
          m.statusbar_tip_delegated({ host: hostLabel, detail: m.statusbar_tip_delegated_script({}, o) }, o),
          gateSummary,
          locale,
        ),
      );
    case "delegated_other":
      return mk(
        m.statusbar_delegated({}, o),
        "success",
        buildStatusTooltip(m.statusbar_tip_delegated({ host: hostLabel, detail: "" }, o), gateSummary, locale),
      );
    case "disabled_in_repo":
      return mk(
        m.statusbar_delegation_off({}, o),
        "neutral",
        buildStatusTooltip(m.statusbar_tip_delegation_off({ host: hostLabel }, o), gateSummary, locale),
      );
    case "online_override": {
      const rem = formatCompactRemainingMs(resolved.remainingMs);
      return mk(
        m.statusbar_online({}, o),
        "neutral",
        buildStatusTooltip(
          rem
            ? m.statusbar_tip_online_override({ host: hostLabel, rem }, o)
            : m.statusbar_tip_online({ host: hostLabel }, o),
          gateSummary,
          locale,
        ),
      );
    }
    case "online_scheduled":
      return mk(
        m.statusbar_online_next({ start: resolved.quietWindow.start }, o),
        "neutral",
        buildStatusTooltip(
          m.statusbar_tip_online_window({ host: hostLabel, start: resolved.quietWindow.start, end: resolved.quietWindow.end }, o),
          gateSummary,
          locale,
        ),
      );
    case "online_script":
      return mk(
        m.statusbar_online({}, o),
        "neutral",
        buildStatusTooltip(m.statusbar_tip_online_script({ host: hostLabel }, o), gateSummary, locale),
      );
    case "online":
      return mk(
        m.statusbar_online({}, o),
        "neutral",
        buildStatusTooltip(m.statusbar_tip_online({ host: hostLabel }, o), gateSummary, locale),
      );
  }
}

interface ParsedNormalizedPath {
  readonly root: string;
  readonly isWinDrive: boolean;
  readonly segments: readonly string[];
}

function isWindowsDriveRelativePath(path: string): boolean {
  return /^[A-Za-z]:(?!\/)/.test(path);
}

function parseNormalizedPath(normalized: string): ParsedNormalizedPath | null {
  let root = "";
  let isWinDrive = false;
  let rest = normalized;

  if (/^[A-Za-z]:\//.test(rest)) {
    root = `${rest[0]!.toLowerCase()}:/`;
    isWinDrive = true;
    rest = rest.slice(3);
  } else if (isWindowsDriveRelativePath(rest)) {
    return null;
  } else if (rest.startsWith("//")) {
    root = "//";
    rest = rest.slice(2);
  } else if (rest.startsWith("/")) {
    root = "/";
    rest = rest.slice(1);
  }

  const segments: string[] = [];
  for (const part of rest.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (segments.length === 0) return null;
      segments.pop();
    } else {
      segments.push(part);
    }
  }

  return { root, isWinDrive, segments };
}

export function normalizeFindingPathForEditor(worktreePath: string, rawFile: string): string | null {
  if (typeof rawFile !== "string" || /[\x00-\x1f\x7f]/.test(rawFile)) return null;
  const trimmed = rawFile.trim();
  if (!trimmed) return null;

  const fileParsed = parseNormalizedPath(trimmed.replace(/\\/g, "/"));
  if (!fileParsed) return null;

  if (fileParsed.root !== "") {
    if (typeof worktreePath !== "string" || /[\x00-\x1f\x7f]/.test(worktreePath)) return null;
    const wtTrimmed = worktreePath.trim();
    if (!wtTrimmed) return null;
    const wtParsed = parseNormalizedPath(wtTrimmed.replace(/\\/g, "/"));
    if (!wtParsed || wtParsed.root !== fileParsed.root) return null;
    if (fileParsed.segments.length <= wtParsed.segments.length) return null;

    for (let i = 0; i < wtParsed.segments.length; i += 1) {
      const a = fileParsed.segments[i]!;
      const b = wtParsed.segments[i]!;
      const eq = fileParsed.isWinDrive ? a.toLowerCase() === b.toLowerCase() : a === b;
      if (!eq) return null;
    }

    const relative = fileParsed.segments.slice(wtParsed.segments.length);
    return relative.length > 0 ? relative.join("/") : null;
  }

  return fileParsed.segments.length > 0 ? fileParsed.segments.join("/") : null;
}
