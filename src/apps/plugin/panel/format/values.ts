import { DEFAULT_LOCALE, m, type SupportedLocale } from "../../i18n/index.js";
import { normalizeWorktreePath } from "../../worktree-path.js";

const NONE = "—";
const twoDigits = (value: number): string => String(value).padStart(2, "0");

export function formatDurationCompact(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return NONE;
  const seconds = Math.max(1, Math.round(ms / 1000)), minutes = Math.floor(seconds / 60);
  if (seconds < 60) return `${seconds}s`;
  return minutes < 60 ? `${minutes}m${twoDigits(seconds % 60)}s` : `${Math.floor(minutes / 60)}h${twoDigits(minutes % 60)}m`;
}
export function formatTokensCompact(count: number | null | undefined): string {
  if (count == null || !Number.isFinite(count) || count <= 0) return NONE;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  return count >= 1_000 ? `${(count / 1_000).toFixed(1)}K` : String(Math.round(count));
}
export function formatLatencySec(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return NONE;
  return ms < 1_000 ? `${Math.round(ms)} ms` : `${(ms / 1_000).toFixed(1)} s`;
}
export function formatClockTime(iso: string | null | undefined, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const at = new Date(iso ? Date.parse(iso) : Number.NaN);
  return Number.isFinite(at.getTime()) ? `${twoDigits(at.getHours())}:${twoDigits(at.getMinutes())}` : m.common_unknown_time({}, { locale });
}
/** When data is from another day, the clock alone would mislead. */
export function formatSyncTime(iso: string | null | undefined, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const clock = formatClockTime(iso, locale), at = new Date(iso ? Date.parse(iso) : Number.NaN), midnight = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const days = Math.round((midnight(new Date(Date.now())) - midnight(at)) / 86_400_000);
  if (!(days >= 1)) return clock;
  return days === 1 ? m.time_yesterday({ clock }, { locale }) : `${new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(at)} ${clock}`;
}

export const shortSha7 = (sha: string | null | undefined): string => (sha ?? "").trim().slice(0, 7);

const COMMON_BRANCH_PREFIXES = new Set(["feat", "fix", "chore", "docs", "refactor", "test", "perf", "ci", "build", "release", "hotfix", "bugfix", "style"]);
/** Drops the name of a person or a tool before the branch, but keeps the kind of work. */
export function shortBranchLabel(branch: string | null | undefined): string {
  const name = (branch ?? "").trim(), slash = name.indexOf("/");
  if (!name || name === "(detached)") return "";
  return slash <= 0 || COMMON_BRANCH_PREFIXES.has(name.slice(0, slash).toLowerCase()) ? name : name.slice(slash + 1) || name;
}
export const leafOf = (path: string): string => path.split("/").filter(Boolean).pop() ?? path;
export function worktreeLeafLabel(path: string | null | undefined): string {
  const key = normalizeWorktreePath(path);
  return key ? leafOf(key) : "";
}
export const abbreviateHomePath = (path: string): string => path.replace(/^(?:\/home\/[^/]+|\/Users\/[^/]+)(?=\/|$)/, "~").replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+(?=[\\/]|$)/i, "~");
