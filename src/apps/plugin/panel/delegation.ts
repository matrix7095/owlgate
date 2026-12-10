import type {
  DelegationSnapshotView,
  PolicyDelegationQuietWindowView,
  PolicyDelegationView,
  PolicySavePatch,
} from "../v1-panel-service.js";

export interface DelegationDraftState {
  readonly enabled: boolean;
  readonly quietWindowText: string;
  readonly timezone: string;
  readonly script: string;
}

export type LeaseTtlPresetId = "2h" | "4h" | "8h" | "until_0900";

export interface LeaseTtlPreset {
  readonly id: LeaseTtlPresetId;
  readonly label: string;
  readonly forDuration: string | null;
  readonly untilClock: string | null;
}

export const LEASE_TTL_PRESETS: readonly LeaseTtlPreset[] = [
  { id: "2h", label: "2 小时", forDuration: "2h", untilClock: null },
  { id: "4h", label: "4 小时", forDuration: "4h", untilClock: null },
  { id: "8h", label: "8 小时", forDuration: "8h", untilClock: null },
  { id: "until_0900", label: "至 09:00", forDuration: null, untilClock: "09:00" },
];

export const DEFAULT_DELEGATION_TIMEZONE = "Asia/Shanghai";

export const CUSTOM_TIMEZONE_OPTION = "__custom__";

export interface DelegationTimezonePreset {
  readonly value: string;
  readonly city: string;
}

export interface DelegationTimezoneOption {
  readonly value: string;
  readonly label: string;
}

export const DELEGATION_TIMEZONE_PRESETS: readonly DelegationTimezonePreset[] = [
  { value: "Asia/Shanghai", city: "上海 / 北京" },
  { value: "Asia/Hong_Kong", city: "香港" },
  { value: "Asia/Taipei", city: "台北" },
  { value: "Asia/Singapore", city: "新加坡" },
  { value: "Asia/Tokyo", city: "东京" },
  { value: "Asia/Seoul", city: "首尔" },
  { value: "Australia/Sydney", city: "悉尼" },
  { value: "Pacific/Auckland", city: "奥克兰" },
  { value: "Asia/Kolkata", city: "印度" },
  { value: "Asia/Dubai", city: "迪拜" },
  { value: "Europe/London", city: "伦敦" },
  { value: "Europe/Berlin", city: "柏林" },
  { value: "Europe/Paris", city: "巴黎" },
  { value: "America/New_York", city: "纽约" },
  { value: "America/Chicago", city: "芝加哥" },
  { value: "America/Denver", city: "丹佛" },
  { value: "America/Los_Angeles", city: "洛杉矶" },
  { value: "America/Vancouver", city: "温哥华" },
  { value: "America/Toronto", city: "多伦多" },
  { value: "UTC", city: "UTC" },
];

export function formatTimezoneOffsetLabel(tz: string, now: Date = new Date()): string | null {
  const trimmed = tz.trim();
  if (!trimmed) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: trimmed,
      timeZoneName: "shortOffset",
    }).formatToParts(now);
    const raw = parts.find((p) => p.type === "timeZoneName")?.value?.trim();
    if (!raw) return null;
    if (raw === "GMT" || raw === "UTC") return "UTC+0";
    if (raw.startsWith("GMT")) return `UTC${raw.slice(3)}`;
    return raw;
  } catch {
    return null;
  }
}

export function detectSystemTimezone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim();
    return tz && isValidTimezoneClient(tz) ? tz : null;
  } catch {
    return null;
  }
}

export function buildDelegationTimezoneOptions(opts?: {
  readonly currentTz?: string;
  readonly systemTz?: string | null;
  readonly includeCurrent?: boolean;
  readonly now?: Date;
}): readonly DelegationTimezoneOption[] {
  const now = opts?.now ?? new Date();
  const seen = new Set<string>();
  const out: DelegationTimezoneOption[] = [];

  const cur = opts?.includeCurrent === false ? "" : (opts?.currentTz?.trim() ?? "");
  const sys = opts?.systemTz?.trim() ?? "";

  const presetValues = new Set(DELEGATION_TIMEZONE_PRESETS.map((p) => p.value));

  if (cur && cur !== CUSTOM_TIMEZONE_OPTION && !presetValues.has(cur)) {
    const off = formatTimezoneOffsetLabel(cur, now);
    out.push({ value: cur, label: off ? `${off} · ${cur}（当前）` : `${cur}（当前）` });
    seen.add(cur);
  }

  if (sys && sys !== CUSTOM_TIMEZONE_OPTION && !presetValues.has(sys) && !seen.has(sys) && isValidTimezoneClient(sys)) {
    const off = formatTimezoneOffsetLabel(sys, now);
    out.push({ value: sys, label: off ? `${off} · ${sys}（本机）` : `${sys}（本机）` });
    seen.add(sys);
  }

  for (const preset of DELEGATION_TIMEZONE_PRESETS) {
    if (seen.has(preset.value)) continue;
    const off = formatTimezoneOffsetLabel(preset.value, now);
    out.push({
      value: preset.value,
      label: off ? `${off} · ${preset.city}` : `${preset.city}（${preset.value}）`,
    });
    seen.add(preset.value);
  }

  out.push({ value: CUSTOM_TIMEZONE_OPTION, label: "其他 IANA 时区…" });
  return out;
}

export {
  DELEGATION_SCRIPT_DEMOS,
  type DelegationScriptDemo,
  type DelegationScriptDemoId,
} from "./delegation-demos.js";

export const DEFAULT_DELEGATION_DRAFT: DelegationDraftState = {
  enabled: true,
  quietWindowText: "",
  timezone: DEFAULT_DELEGATION_TIMEZONE,
  script: "",
};

const QUIET_WINDOW_RE = /^(\d{1,2}):(\d{2})\s*[-–—~]\s*(\d{1,2}):(\d{2})$/;

export function isValidTimezoneClient(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function normalizeDelegationDraft(raw: PolicyDelegationView | undefined): DelegationDraftState {
  if (!raw || typeof raw !== "object") return DEFAULT_DELEGATION_DRAFT;
  const qw = raw.quiet_window;
  const quietWindowText = qw && typeof qw.start === "string" && typeof qw.end === "string" && qw.start.trim() && qw.end.trim()
    ? `${qw.start.trim()}-${qw.end.trim()}`
    : "";
  const timezone = qw && typeof qw.timezone === "string" && qw.timezone.trim()
    ? qw.timezone.trim()
    : DEFAULT_DELEGATION_TIMEZONE;
  const script = typeof raw.script === "string" ? raw.script.trim() : "";
  return {
    enabled: raw.enabled !== false,
    quietWindowText,
    timezone,
    script,
  };
}

export function parseQuietWindowText(
  rawText: string,
  rawTimezone: string,
): { readonly ok: true; readonly value: PolicyDelegationQuietWindowView | null } | { readonly ok: false; readonly reason: string } {
  const text = rawText.trim();
  if (!text) return { ok: true, value: null };
  const match = QUIET_WINDOW_RE.exec(text);
  if (!match) return { ok: false, reason: "默认托管时段格式必须为 HH:MM-HH:MM（如 23:00-08:30）" };
  const sh = Number.parseInt(match[1]!, 10);
  const sm = Number.parseInt(match[2]!, 10);
  const eh = Number.parseInt(match[3]!, 10);
  const em = Number.parseInt(match[4]!, 10);
  if (sh < 0 || sh > 23 || eh < 0 || eh > 23 || sm < 0 || sm > 59 || em < 0 || em > 59) {
    return { ok: false, reason: "默认托管时段的小时范围是 00-23，分钟范围是 00-59" };
  }
  const start = `${String(sh).padStart(2, "0")}:${String(sm).padStart(2, "0")}`;
  const end = `${String(eh).padStart(2, "0")}:${String(em).padStart(2, "0")}`;
  if (start === end) return { ok: false, reason: "默认托管时段的起止时间不能相同" };
  const tz = rawTimezone.trim() || DEFAULT_DELEGATION_TIMEZONE;
  if (!isValidTimezoneClient(tz)) return { ok: false, reason: `时区无效：${tz}（请使用 IANA 时区，如 Asia/Shanghai）` };
  return { ok: true, value: { start, end, timezone: tz } };
}

export function validateDelegationDraft(
  draft: DelegationDraftState,
  scope: "global" | "repo",
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (scope === "repo") return { ok: true };
  const parsed = parseQuietWindowText(draft.quietWindowText, draft.timezone);
  return parsed.ok ? { ok: true } : { ok: false, reason: parsed.reason };
}

function sameQuietWindow(
  a: PolicyDelegationQuietWindowView | null,
  b: PolicyDelegationQuietWindowView | null,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.start === b.start && a.end === b.end && a.timezone === b.timezone;
}

export function diffDelegationPatch(
  draft: DelegationDraftState,
  baseline: DelegationDraftState | null,
  scope: "global" | "repo",
): PolicySavePatch["delegation"] | undefined {
  if (scope === "repo") {
    if (!baseline || draft.enabled !== baseline.enabled) {
      return { enabled: draft.enabled };
    }
    return undefined;
  }
  const nextQw = parseQuietWindowText(draft.quietWindowText, draft.timezone);
  const prevQw = baseline ? parseQuietWindowText(baseline.quietWindowText, baseline.timezone) : { ok: true as const, value: null };
  const nextScript = draft.script.trim() || null;
  const prevScript = baseline ? (baseline.script.trim() || null) : null;
  const out: {
    quiet_window?: PolicyDelegationQuietWindowView | null;
    script?: string | null;
  } = {};
  if (nextQw.ok && (!baseline || !prevQw.ok || !sameQuietWindow(nextQw.value, prevQw.value))) {
    out.quiet_window = nextQw.value;
  }
  if (!baseline || nextScript !== prevScript) {
    out.script = nextScript;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function rebaseDelegationDraft(
  cur: DelegationDraftState,
  oldBase: DelegationDraftState | null,
  nextBase: DelegationDraftState,
): DelegationDraftState {
  if (!oldBase) return cur;
  return {
    enabled: cur.enabled === oldBase.enabled ? nextBase.enabled : cur.enabled,
    quietWindowText: cur.quietWindowText === oldBase.quietWindowText ? nextBase.quietWindowText : cur.quietWindowText,
    timezone: cur.timezone === oldBase.timezone ? nextBase.timezone : cur.timezone,
    script: cur.script === oldBase.script ? nextBase.script : cur.script,
  };
}

export function formatDelegationSectionSummary(
  draft: DelegationDraftState,
  scope: "global" | "repo",
  snap?: DelegationSnapshotView | null,
): string {
  if (scope === "repo") {
    if (!draft.enabled) return "本仓库已关闭";
    return draft.quietWindowText.trim() ? `已允许 · ${draft.quietWindowText.trim()}` : "已允许 · 继承全局";
  }
  const parts: string[] = [];
  if (draft.quietWindowText.trim()) parts.push(draft.quietWindowText.trim());
  if (draft.script.trim()) parts.push("自定义脚本");
  if (parts.length === 0) return snap?.activeLease ? "临时租约生效中" : "未设默认时段";
  return parts.join(" · ");
}

export function formatRemainingLeaseMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return "";
  const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h${String(mins).padStart(2, "0")}m`;
}

export interface CompensationSummaryView {
  readonly kind: string;
  readonly label: string;
  readonly detail: string;
}

export function parseCompensationSummary(compensationJson: string | null | undefined): CompensationSummaryView | null {
  if (!compensationJson || !compensationJson.trim()) return null;
  try {
    const parsed = JSON.parse(compensationJson) as {
      readonly kind?: unknown;
      readonly base_sha?: unknown;
      readonly baseSha?: unknown;
      readonly command?: unknown;
      readonly summary?: unknown;
      readonly manualNote?: unknown;
    };
    if (!parsed || typeof parsed !== "object") return null;
    const kind = typeof parsed.kind === "string" ? parsed.kind : "manual_steps";
    if (kind === "git_revert") {
      const rawSha = typeof parsed.base_sha === "string" ? parsed.base_sha : typeof parsed.baseSha === "string" ? parsed.baseSha : "";
      const sha = rawSha.trim() ? rawSha.trim().slice(0, 7) : null;
      return { kind, label: "按提交归属回滚", detail: sha ? `基准 ${sha} · 仅回滚本决策提交` : "按提交归属回滚" };
    }
    if (kind === "command") {
      const cmd = typeof parsed.command === "string" && parsed.command.trim() ? parsed.command.trim() : "需手动执行补偿命令";
      return { kind, label: "建议补偿命令（需手动执行）", detail: cmd };
    }
    const rawNote = typeof parsed.summary === "string" ? parsed.summary : typeof parsed.manualNote === "string" ? parsed.manualNote : "";
    const note = rawNote.trim() || "需人工审阅并回滚";
    return { kind: "manual_steps", label: "人工处理", detail: note };
  } catch {
    return { kind: "manual_steps", label: "人工处理", detail: compensationJson.trim() };
  }
}
