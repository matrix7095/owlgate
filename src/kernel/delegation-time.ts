import type { DelegationQuietWindow } from "../contracts/index.js";
import { isPlainObject } from "./utils.js";

export const DEFAULT_DELEGATION_TIMEZONE = "Asia/Shanghai";

export const ONLINE_OVERRIDE_SETTING_KEY = "delegation:online_override";
export const ONLINE_OVERRIDE_REPO_PREFIX = "delegation:online_override:repo:";

export interface OnlineOverrideView {
  readonly scopeType: "repo" | "global";
  readonly repo: string | null;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export function onlineOverrideSettingKey(repo?: string | null): string {
  const norm = typeof repo === "string" ? repo.trim().toLowerCase() : "";
  return norm ? `${ONLINE_OVERRIDE_REPO_PREFIX}${norm}` : ONLINE_OVERRIDE_SETTING_KEY;
}

export function parseOnlineOverrideSetting(raw: string | null | undefined): OnlineOverrideView | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) return null;
    const expiresAt = typeof parsed["expiresAt"] === "string" ? parsed["expiresAt"].trim() : "";
    const createdAt = typeof parsed["createdAt"] === "string" ? parsed["createdAt"].trim() : "";
    if (!expiresAt || !Number.isFinite(Date.parse(expiresAt))) return null;
    const scopeType = parsed["scopeType"] === "repo" ? "repo" : "global";
    const repo = typeof parsed["repo"] === "string" && parsed["repo"].trim() ? parsed["repo"].trim() : null;
    return { scopeType, repo: scopeType === "repo" ? repo : null, createdAt, expiresAt };
  } catch {
    return null;
  }
}

export function isOnlineOverrideLive(override: OnlineOverrideView | null | undefined, nowMs: number): boolean {
  if (!override || !Number.isFinite(nowMs)) return false;
  const expMs = Date.parse(override.expiresAt);
  return Number.isFinite(expMs) && expMs > nowMs;
}

export type AvailabilityScriptState = "online" | "resting" | "default";
export interface ParsedScriptAvailability { readonly state: AvailabilityScriptState; readonly reason: string | null; }

const MAX_TZ_FORMATTER_CACHE = 32, tzFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getCachedClockFormatter(timezone: string): Intl.DateTimeFormat | null {
  const tz = timezone.trim();
  if (!tz) return null;
  const cached = tzFormatterCache.get(tz);
  if (cached) return cached;
  try {
    const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
    if (tzFormatterCache.size >= MAX_TZ_FORMATTER_CACHE) { const k = tzFormatterCache.keys().next().value; if (k !== undefined) tzFormatterCache.delete(k); }
    tzFormatterCache.set(tz, fmt);
    return fmt;
  } catch { return null; }
}

function formatMinutesWith(fmt: Intl.DateTimeFormat, ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  let hour = 0, minute = 0;
  for (const p of fmt.formatToParts(new Date(ms))) {
    if (p.type === "hour") hour = Number.parseInt(p.value, 10) % 24;
    else if (p.type === "minute") minute = Number.parseInt(p.value, 10);
  }
  return hour * 60 + minute;
}

// Longer durations cannot become an expiry date: `new Date(now + ms)` would be invalid and its ISO text would throw.
export const MAX_DURATION_MS = 100 * 365 * 86_400_000;

export function parseDurationMs(spec: string): number | null {
  const m = /^(\d+)\s*(s|m|h|d)$/i.exec(spec.trim());
  if (!m) return null;
  const v = Number.parseInt(m[1]!, 10), u = m[2]!.toLowerCase();
  const ms = v * (u === "s" ? 1_000 : u === "m" ? 60_000 : u === "h" ? 3_600_000 : 86_400_000);
  return Number.isFinite(ms) && ms > 0 && ms <= MAX_DURATION_MS ? ms : null;
}

export const isValidIanaTimezone = (timezone: string): boolean => getCachedClockFormatter(timezone) !== null;
export const parseClockMinutes = (hhmm: string): number | null => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim()); return m ? Number.parseInt(m[1]!, 10) * 60 + Number.parseInt(m[2]!, 10) : null; };
const QUIET_WINDOW_RANGE_RE = /^(\d{1,2}):(\d{2})\s*[-–—~]\s*(\d{1,2}):(\d{2})$/;
export function parseQuietWindowRange(raw: string): { readonly start: string; readonly end: string } | null {
  const m = QUIET_WINDOW_RANGE_RE.exec(raw.trim());
  if (!m) return null;
  const sh = Number.parseInt(m[1]!, 10), sm = Number.parseInt(m[2]!, 10);
  const eh = Number.parseInt(m[3]!, 10), em = Number.parseInt(m[4]!, 10);
  if (sh < 0 || sh > 23 || eh < 0 || eh > 23 || sm < 0 || sm > 59 || em < 0 || em > 59) return null;
  const start = `${String(sh).padStart(2, "0")}:${String(sm).padStart(2, "0")}`;
  const end = `${String(eh).padStart(2, "0")}:${String(em).padStart(2, "0")}`;
  return start === end ? null : { start, end };
}
export const getMinutesInTimezone = (nowMs: number, timezone: string): number => formatMinutesWith(getCachedClockFormatter(timezone) ?? getCachedClockFormatter("UTC")!, nowMs);

export function isWithinQuietWindow(nowMs: number, window: DelegationQuietWindow | null | undefined): boolean {
  if (!Number.isFinite(nowMs)) return false;
  const s = window ? parseClockMinutes(window.start) : null, e = window ? parseClockMinutes(window.end) : null;
  if (!window || s === null || e === null || s === e) return false;
  const cur = getMinutesInTimezone(nowMs, window.timezone);
  return s < e ? cur >= s && cur < e : cur >= s || cur < e;
}

export function parseUntilMs(hhmm: string, timezone: string, nowMs: number): number | null {
  if (!Number.isFinite(nowMs)) return null;
  const targetMin = parseClockMinutes(hhmm), fmt = targetMin !== null ? getCachedClockFormatter(timezone) : null;
  if (targetMin === null || !fmt) return null;
  const baseMin = formatMinutesWith(fmt, nowMs), approxMs = Math.floor(nowMs / 60_000) * 60_000 + (targetMin > baseMin ? targetMin - baseMin : 1440 - baseMin + targetMin) * 60_000;
  for (let off = -180; off <= 180; off += 1) { const cand = approxMs + off * 60_000; if (cand > nowMs && formatMinutesWith(fmt, cand) === targetMin) return cand; }
  return approxMs > nowMs ? approxMs : nowMs + 60_000;
}

export function computeQuietWindowRemainingMs(
  nowMs: number,
  window: DelegationQuietWindow | null | undefined,
): number | null {
  if (!Number.isFinite(nowMs) || !window || !isWithinQuietWindow(nowMs, window)) return null;
  const endMs = parseUntilMs(window.end, window.timezone, nowMs);
  return endMs !== null && endMs > nowMs ? endMs - nowMs : null;
}

export function computeMsUntilQuietWindowStart(
  nowMs: number,
  window: DelegationQuietWindow | null | undefined,
): number | null {
  if (!Number.isFinite(nowMs) || !window) return null;
  const s = parseClockMinutes(window.start), e = parseClockMinutes(window.end);
  if (s === null || e === null || s === e || !isValidIanaTimezone(window.timezone)) return null;
  if (isWithinQuietWindow(nowMs, window)) return null;
  const startMs = parseUntilMs(window.start, window.timezone, nowMs);
  return startMs !== null && startMs > nowMs ? startMs - nowMs : null;
}

export function formatCompactRemainingMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return "";
  const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h${String(mins).padStart(2, "0")}m`;
}

export function parseAvailabilityScriptOutput(stdout: string): ParsedScriptAvailability | null {
  const last = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1);
  if (!last) return null;
  const l = last.toLowerCase();
  if (l === "online" || l === "resting" || l === "default") return { state: l, reason: null };
  try {
    const p: unknown = JSON.parse(last), s = isPlainObject(p) && typeof p["state"] === "string" ? p["state"].trim().toLowerCase() : "";
    return s === "online" || s === "resting" || s === "default" ? { state: s, reason: isPlainObject(p) && typeof p["reason"] === "string" && p["reason"].trim() ? p["reason"].trim() : null } : null;
  } catch { return null; }
}
