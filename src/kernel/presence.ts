import type { OwlGateConfig } from "../contracts/index.js";
import type { DefenseTier, PresetName } from "./ports.js";

export type PresenceMode = "online" | "resting";

export interface PresenceOverride {
  readonly mode: PresenceMode;
  readonly expiresAtMs: number;
}

export interface AfkPrerequisitesStats {
  readonly hasPreflightPassed7d: boolean;
  readonly onlineCompletedRuns14d: number;
  readonly humanOverrideRate14d: number;
  readonly defenseTier: DefenseTier;
}

export interface AfkPrerequisitesReport {
  readonly unlocked: boolean;
  readonly missing: readonly string[];
  readonly stats: AfkPrerequisitesStats;
}

export interface ResolvedPresence {
  readonly mode: PresenceMode;
  readonly source: "manual_override" | "afk_autopilot" | "overnight_window" | "default_online";
  readonly effectivePreset: PresetName;
  readonly fallbackReason: string | null;
}

export function evaluateAfkPrerequisites(stats: AfkPrerequisitesStats): AfkPrerequisitesReport {
  const missing: string[] = [];
  if (!stats.hasPreflightPassed7d) {
    missing.push("preflight command configured and passed on default branch within 7d");
  }
  if (stats.onlineCompletedRuns14d < 10) {
    missing.push(`online completed runs in 14d: ${stats.onlineCompletedRuns14d}/10`);
  }
  if (stats.humanOverrideRate14d > 0.2) {
    missing.push(
      `human override rate ${(stats.humanOverrideRate14d * 100).toFixed(1)}% exceeds 20%`,
    );
  }
  if (stats.defenseTier !== "server" && stats.defenseTier !== "receive") {
    missing.push(`defense tier is "${stats.defenseTier}" (requires "server" or "receive")`);
  }
  return {
    unlocked: missing.length === 0,
    missing,
    stats,
  };
}

function parseMinutesOfDay(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number.parseInt(hStr ?? "0", 10);
  const m = Number.parseInt(mStr ?? "0", 10);
  return h * 60 + m;
}

export function isValidIanaTimezone(timezone: string): boolean {
  const tz = timezone.trim();
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getMinutesInTimezone(nowMs: number, timezone: string): number {
  const safeTz = isValidIanaTimezone(timezone) ? timezone.trim() : "UTC";
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: safeTz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(new Date(nowMs));
  const hour = Number.parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10) % 24;
  const minute = Number.parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
  return hour * 60 + minute;
}

export function isWithinOvernightWindow(
  nowMs: number,
  window: OwlGateConfig["overnightWindow"],
  timezone: string,
): boolean {
  if (window.enabled === false) return false;
  const current = getMinutesInTimezone(nowMs, timezone);
  const start = parseMinutesOfDay(window.start);
  const end = parseMinutesOfDay(window.end);
  if (start === end) return false;
  if (start < end) {
    return current >= start && current < end;
  }
  return current >= start || current < end;
}

export function resolvePresence(input: {
  readonly nowMs: number;
  readonly preset: PresetName;
  readonly overnightWindow: OwlGateConfig["overnightWindow"];
  readonly timezone: string;
  readonly manualOverride: PresenceOverride | null;
  readonly afkStats?: AfkPrerequisitesStats;
}): ResolvedPresence {
  let effectivePreset: PresetName = input.preset;
  let fallbackReason: string | null = null;

  if (input.preset === "afk-autopilot") {
    const check = input.afkStats
      ? evaluateAfkPrerequisites(input.afkStats)
      : { unlocked: false, missing: ["afk prerequisite metrics unavailable"] };
    if (!check.unlocked) {
      effectivePreset = "balanced-overnight";
      fallbackReason = `afk-autopilot downgraded to balanced-overnight: ${check.missing.join("; ")}`;
    }
  }

  if (input.manualOverride && input.manualOverride.expiresAtMs > input.nowMs) {
    return {
      mode: input.manualOverride.mode,
      source: "manual_override",
      effectivePreset,
      fallbackReason,
    };
  }

  if (effectivePreset === "afk-autopilot") {
    return {
      mode: "resting",
      source: "afk_autopilot",
      effectivePreset,
      fallbackReason,
    };
  }

  if (isWithinOvernightWindow(input.nowMs, input.overnightWindow, input.timezone)) {
    return {
      mode: "resting",
      source: "overnight_window",
      effectivePreset,
      fallbackReason,
    };
  }

  return {
    mode: "online",
    source: "default_online",
    effectivePreset,
    fallbackReason,
  };
}

export function parseDurationMs(spec: string): number {
  const m = /^(\d+)\s*(s|m|h|d)$/i.exec(spec.trim());
  if (!m) {
    throw new Error(`Invalid duration "${spec}"; expected e.g. 30m, 8h, 1d.`);
  }
  const value = Number.parseInt(m[1]!, 10);
  const unit = m[2]!.toLowerCase();
  const mult = unit === "s" ? 1000 : unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
  return value * mult;
}
