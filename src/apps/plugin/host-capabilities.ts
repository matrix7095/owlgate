import type { OrcaApiVersion, OrcaStatusBarUpdateParams } from "orca/worker";
import { classifyPipelineAttention } from "../shared/pipeline-view.js";
import { DEFAULT_LOCALE, formatLocalHostLabel, m, type SupportedLocale } from "./i18n/index.js";
import type { PipelineStepView, V1PanelSnapshot, WorktreePipelineView } from "./v1-panel-service.js";
import { normalizeWorktreePath } from "./worktree-path.js";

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

function formatRunningStageLabel(step: PipelineStepView | undefined, locale: SupportedLocale): { readonly label: string; readonly concrete: boolean } {
  const o = { locale };
  if (!step) return { label: m.statusbar_stage_running({}, o), concrete: false };
  const round = Math.max(1, Math.floor(step.round || 1));
  if (step.kind === "plan") return { label: round > 1 ? m.statusbar_stage_plan_round({ round }, o) : m.statusbar_stage_plan({}, o), concrete: true };
  if (step.role === "reviewer" || step.kind === "review") return { label: m.statusbar_stage_review({ round }, o), concrete: true };
  if (step.kind === "decide") return { label: m.statusbar_stage_decide({}, o), concrete: true };
  if (step.kind === "arbitrate") return { label: m.statusbar_stage_arbitrate({}, o), concrete: true };
  return { label: m.statusbar_stage_running({}, o), concrete: false };
}

function formatCompactElapsed(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "";
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (totalMin < 60) return `${totalMin}m${String(sec).padStart(2, "0")}s`;
  const hrs = Math.floor(totalMin / 60);
  return `${hrs}h${String(totalMin % 60).padStart(2, "0")}m`;
}

function worktreeShortName(worktreePath: string): string {
  const clean = worktreePath.replace(/[\\/]+$/, "");
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? worktreePath;
}

export function deriveStatusBarUpdate(
  snap: V1PanelSnapshot | null,
  activeWorktreePath?: string | null,
  locale: SupportedLocale = DEFAULT_LOCALE,
): OrcaStatusBarUpdateParams {
  const o = { locale };
  const mk = (text: string, tone: "neutral" | "warning" | "danger", tooltip: string): OrcaStatusBarUpdateParams => ({
    id: "owlgate", icon: "gauge", text, tone, tooltip,
  });
  if (!snap) return mk("OwlGate", "neutral", m.statusbar_tip_default({}, o));

  const currentHost = snap.hosts.find((h) => h.hostId === snap.hostId);
  const hostLabel = formatLocalHostLabel(snap.hostId, currentHost?.label, locale);
  const restingSuffix = snap.presence === "resting" ? m.statusbar_resting_suffix({}, o) : "";

  if (snap.cliMissing) return mk(m.statusbar_disconnected({}, o), "danger", m.statusbar_tip_cli_missing({ host: hostLabel }, o));
  if (snap.dataStale || currentHost?.stale) return mk(m.statusbar_offline({}, o), "warning", m.statusbar_tip_offline({ host: hostLabel }, o));

  let humanCount = 0;
  let errorCount = 0;
  const runningPipelines: WorktreePipelineView[] = [];
  for (const p of snap.pipelines ?? []) {
    const attention = classifyPipelineAttention(p);
    if (attention === "human") humanCount += 1;
    else if (attention === "error") errorCount += 1;
    else if (p.state === "running") runningPipelines.push(p);
  }
  if (humanCount > 0) {
    return mk(
      humanCount > 1 ? m.statusbar_human_many({ count: humanCount }, o) : m.statusbar_human_one({}, o),
      "danger",
      errorCount > 0
        ? m.statusbar_tip_human_and_error({ host: hostLabel, resting: restingSuffix, human: humanCount, error: errorCount }, o)
        : m.statusbar_tip_human({ host: hostLabel, resting: restingSuffix, count: humanCount }, o),
    );
  }
  if (errorCount > 0) {
    return mk(
      errorCount > 1 ? m.statusbar_error_many({ count: errorCount }, o) : m.statusbar_error_one({}, o),
      "danger",
      m.statusbar_tip_error({ host: hostLabel, resting: restingSuffix, count: errorCount }, o),
    );
  }

  const runningCount = runningPipelines.length;
  if (runningCount > 0) {
    const normActive = activeWorktreePath ? normalizeWorktreePath(activeWorktreePath) : "";
    const matchedActive = normActive ? runningPipelines.find((p) => normalizeWorktreePath(p.worktreePath) === normActive) ?? null : null;
    const ordered = matchedActive ? [matchedActive, ...runningPipelines.filter((p) => p !== matchedActive)] : runningPipelines;
    const primaryStage = formatRunningStageLabel(ordered[0]!.steps?.find((s) => s.verdict === "running"), locale);
    const restingPill = snap.presence === "resting" ? m.statusbar_resting_pill({}, o) : "";
    const text = runningCount === 1
      ? m.statusbar_running_one({ stage: primaryStage.label, resting: restingPill }, o)
      : matchedActive && primaryStage.concrete
        ? m.statusbar_running_primary_plus({ stage: primaryStage.label, extra: runningCount - 1, resting: restingPill }, o)
        : m.statusbar_running_many({ count: runningCount, resting: restingPill }, o);
    const details = ordered.slice(0, 4).map((p) => {
      const st = p.steps?.find((s) => s.verdict === "running");
      const stage = formatRunningStageLabel(st, locale);
      const elapsed = formatCompactElapsed(st?.durationMs ?? p.totals?.durationMs ?? null);
      return `· ${worktreeShortName(p.worktreePath || p.branch || p.repo)} · ${stage.label}${elapsed ? ` · ${elapsed}` : ""}`;
    });
    const more = ordered.length > 4 ? [m.statusbar_running_more({ count: ordered.length - 4 }, o)] : [];
    const tooltip = primaryStage.concrete
      ? [m.statusbar_tip_running_head({ host: hostLabel, resting: restingSuffix, count: runningCount }, o), ...details, ...more, m.statusbar_tip_running_footer({}, o)].join("\n")
      : m.statusbar_tip_running_inline({ host: hostLabel, resting: restingSuffix, count: runningCount }, o);
    return mk(text, "neutral", tooltip);
  }

  if (snap.paused) return mk(m.statusbar_paused({}, o), "warning", m.statusbar_tip_paused({ host: hostLabel }, o));
  if ((snap.delegation?.presence ?? snap.presence) === "resting") {
    const remMs = snap.delegation?.remainingLeaseMs ?? null;
    const remStr = remMs && remMs > 0
      ? (remMs >= 3_600_000 ? `${Math.floor(remMs / 3_600_000)}h${Math.floor((remMs % 3_600_000) / 60_000)}m` : `${Math.max(1, Math.ceil(remMs / 60_000))}m`)
      : "";
    return mk(m.statusbar_delegated({}, o), "neutral", m.statusbar_tip_delegated({ host: hostLabel, rem: remStr ? m.statusbar_tip_delegated_rem({ rem: remStr }, o) : "" }, o));
  }
  return mk("OwlGate", "neutral", m.statusbar_tip_active({ host: hostLabel }, o));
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
