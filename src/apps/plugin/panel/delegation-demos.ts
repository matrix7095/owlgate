import { DEFAULT_LOCALE, m, type SupportedLocale } from "../i18n/index.js";

export type DelegationScriptDemoId = "weekend" | "holiday_cn";

export interface DelegationScriptDemo {
  readonly id: DelegationScriptDemoId;
  readonly label: string;
  readonly fileName: string;
  readonly suggestedPath: string;
  readonly summary: string;
  readonly code: string;
}

const WEEKEND_PROBE_DEMO_CODE = [
  "#!/usr/bin/env node",
  "// OwlGate 示例脚本：周末全天托管，工作日按默认托管时段",
  'const tz = process.env["OWLGATE_TIMEZONE"]?.trim() || "Asia/Shanghai";',
  'const now = process.env["OWLGATE_NOW_ISO"] ? new Date(process.env["OWLGATE_NOW_ISO"]) : new Date();',
  'const weekday = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(now);',
  'const isWeekend = weekday === "Sat" || weekday === "Sun";',
  "",
  "if (isWeekend) {",
  '  console.log(JSON.stringify({ state: "resting", reason: `周末全天托管（${weekday}）` }));',
  "} else {",
  '  console.log(JSON.stringify({ state: "default", reason: `工作日按默认托管时段（${weekday}）` }));',
  "}",
].join("\n");

const HOLIDAY_CN_DEMO_CODE = [
  "#!/usr/bin/env node",
  "/**",
  " * OwlGate example availability script: China statutory holidays & 调休 makeup workdays.",
  " * Data source: https://github.com/NateScarlet/holiday-cn (cached annually in ~/.local/state/owlgate/cache/).",
  " *",
  " * Output protocol:",
  ' * - Statutory off-day or weekend -> {"state":"resting","reason":"..."}',
  ' * - Makeup workday (调休补班) or regular weekday -> {"state":"default","reason":"..."} (defers to OwlGate quiet_window)',
  " */",
  'import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";',
  'import { homedir } from "node:os";',
  'import { join } from "node:path";',
  "",
  'const tz = process.env["OWLGATE_TIMEZONE"]?.trim() || "Asia/Shanghai";',
  'const now = process.env["OWLGATE_NOW_ISO"] ? new Date(process.env["OWLGATE_NOW_ISO"]) : new Date();',
  "",
  'const parts = new Intl.DateTimeFormat("en-CA", {',
  "  timeZone: tz,",
  '  year: "numeric",',
  '  month: "2-digit",',
  '  day: "2-digit",',
  '  weekday: "short",',
  "}).formatToParts(now);",
  "",
  'const get = (t) => parts.find((p) => p.type === t)?.value ?? "";',
  'const year = get("year");',
  'const dateStr = `${year}-${get("month")}-${get("day")}`;',
  'const weekday = get("weekday");',
  'const isWeekend = weekday === "Sat" || weekday === "Sun";',
  "",
  'const cacheDir = join(process.env["OWLGATE_STATE_DIR"]?.trim() || join(homedir(), ".local", "state", "owlgate"), "cache");',
  "const cachePath = join(cacheDir, `holiday-cn-${year}.json`);",
  "",
  "async function loadHolidayData() {",
  "  if (existsSync(cachePath)) {",
  "    try {",
  '      return JSON.parse(readFileSync(cachePath, "utf8"));',
  "    } catch {}",
  "  }",
  "  const url = `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`;",
  "  const resp = await fetch(url, { signal: AbortSignal.timeout(1500) });",
  "  if (!resp.ok) return null;",
  "  const data = await resp.json();",
  "  try {",
  "    mkdirSync(cacheDir, { recursive: true });",
  '    writeFileSync(cachePath, JSON.stringify(data), "utf8");',
  "  } catch {}",
  "  return data;",
  "}",
  "",
  "let entry = null;",
  "try {",
  "  const data = await loadHolidayData();",
  "  if (Array.isArray(data?.days)) {",
  "    entry = data.days.find((d) => d?.date === dateStr) ?? null;",
  "  }",
  "} catch {}",
  "",
  "if (entry) {",
  "  if (entry.isOffDay === true) {",
  '    console.log(JSON.stringify({ state: "resting", reason: `法定放假：${entry.name || dateStr}` }));',
  "  } else {",
  '    console.log(JSON.stringify({ state: "default", reason: `调休补班：${entry.name || dateStr}（按默认托管时段）` }));',
  "  }",
  "} else if (isWeekend) {",
  '  console.log(JSON.stringify({ state: "resting", reason: `周末休息（${dateStr}）` }));',
  "} else {",
  '  console.log(JSON.stringify({ state: "default", reason: `常规工作日（${dateStr}，按默认托管时段）` }));',
  "}",
].join("\n");

export function getDelegationScriptDemos(locale: SupportedLocale = DEFAULT_LOCALE): readonly DelegationScriptDemo[] {
  const o = { locale };
  return [
    {
      id: "weekend",
      label: m.delegation_demo_weekend_label({}, o),
      fileName: "weekend-probe.mjs",
      suggestedPath: "~/.config/owlgate/probes/weekend-probe.mjs",
      summary: m.delegation_demo_weekend_summary({}, o),
      code: WEEKEND_PROBE_DEMO_CODE,
    },
    {
      id: "holiday_cn",
      label: m.delegation_demo_holiday_label({}, o),
      fileName: "holiday-cn.mjs",
      suggestedPath: "~/.config/owlgate/probes/holiday-cn.mjs",
      summary: m.delegation_demo_holiday_summary({}, o),
      code: HOLIDAY_CN_DEMO_CODE,
    },
  ];
}

export const DELEGATION_SCRIPT_DEMOS: readonly DelegationScriptDemo[] = getDelegationScriptDemos("en");
