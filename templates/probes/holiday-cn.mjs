#!/usr/bin/env node
/**
 * OwlGate example availability script: China statutory holidays & 调休 makeup workdays.
 * Data source: https://github.com/NateScarlet/holiday-cn (cached annually in ~/.local/state/owlgate/cache/).
 *
 * Output protocol:
 * - Statutory off-day or weekend -> {"state":"resting","reason":"..."}
 * - Makeup workday (调休补班) or regular weekday -> {"state":"default","reason":"..."} (defers to OwlGate quiet_window)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const tz = process.env["OWLGATE_TIMEZONE"]?.trim() || "Asia/Shanghai";
const now = process.env["OWLGATE_NOW_ISO"] ? new Date(process.env["OWLGATE_NOW_ISO"]) : new Date();

const parts = new Intl.DateTimeFormat("en-CA", {
  timeZone: tz,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
}).formatToParts(now);

const get = (t) => parts.find((p) => p.type === t)?.value ?? "";
const year = get("year");
const dateStr = `${year}-${get("month")}-${get("day")}`;
const weekday = get("weekday");
const isWeekend = weekday === "Sat" || weekday === "Sun";

const cacheDir = join(process.env["OWLGATE_STATE_DIR"]?.trim() || join(homedir(), ".local", "state", "owlgate"), "cache");
const cachePath = join(cacheDir, `holiday-cn-${year}.json`);

async function loadHolidayData() {
  if (existsSync(cachePath)) {
    try {
      return JSON.parse(readFileSync(cachePath, "utf8"));
    } catch {}
  }
  const url = `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(1500) });
  if (!resp.ok) return null;
  const data = await resp.json();
  try {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(cachePath, JSON.stringify(data), "utf8");
  } catch {}
  return data;
}

let entry = null;
try {
  const data = await loadHolidayData();
  if (Array.isArray(data?.days)) {
    entry = data.days.find((d) => d?.date === dateStr) ?? null;
  }
} catch {}

if (entry) {
  if (entry.isOffDay === true) {
    console.log(JSON.stringify({ state: "resting", reason: `法定放假：${entry.name || dateStr}` }));
  } else {
    console.log(JSON.stringify({ state: "default", reason: `调休补班：${entry.name || dateStr}（按默认托管时段）` }));
  }
} else if (isWeekend) {
  console.log(JSON.stringify({ state: "resting", reason: `周末休息（${dateStr}）` }));
} else {
  console.log(JSON.stringify({ state: "default", reason: `常规工作日（${dateStr}，按默认托管时段）` }));
}
