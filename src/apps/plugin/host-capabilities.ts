import type { OrcaApiVersion, OrcaStatusBarUpdateParams } from "orca/worker";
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
  const base = { id: "owlgate", icon: "gauge" } as const;
  if (!snap) {
    return {
      ...base,
      text: "OwlGate",
      tone: "neutral",
      tooltip: m.statusbar_tip_default({}, o),
    };
  }

  const currentHost = snap.hosts.find((h) => h.hostId === snap.hostId);
  const hostLabel = formatLocalHostLabel(snap.hostId, currentHost?.label, locale);
  const restingSuffix = snap.presence === "resting" ? m.statusbar_resting_suffix({}, o) : "";

  if (snap.cliMissing) {
    return {
      ...base,
      text: m.statusbar_disconnected({}, o),
      tone: "danger",
      tooltip: m.statusbar_tip_cli_missing({ host: hostLabel }, o),
    };
  }

  const isOffline = Boolean(snap.dataStale || currentHost?.stale);
  if (isOffline) {
    return {
      ...base,
      text: m.statusbar_offline({}, o),
      tone: "warning",
      tooltip: m.statusbar_tip_offline({ host: hostLabel }, o),
    };
  }

  let humanCount = 0;
  const runningPipelines: WorktreePipelineView[] = [];
  for (const p of snap.pipelines ?? []) {
    if (p.state === "human") humanCount += 1;
    else if (p.state === "running") runningPipelines.push(p);
  }

  if (humanCount > 0) {
    return {
      ...base,
      text: humanCount > 1 ? m.statusbar_human_many({ count: humanCount }, o) : m.statusbar_human_one({}, o),
      tone: "danger",
      tooltip: m.statusbar_tip_human({ host: hostLabel, resting: restingSuffix, count: humanCount }, o),
    };
  }

  const runningCount = runningPipelines.length;
  if (runningCount > 0) {
    const normActive = activeWorktreePath ? normalizeWorktreePath(activeWorktreePath) : "";
    const matchedActive = normActive
      ? runningPipelines.find((p) => normalizeWorktreePath(p.worktreePath) === normActive) ?? null
      : null;
    const ordered = matchedActive
      ? [matchedActive, ...runningPipelines.filter((p) => p !== matchedActive)]
      : runningPipelines;
    const primary = ordered[0]!;
    const primaryStep = primary.steps?.find((s) => s.verdict === "running");
    const primaryStage = formatRunningStageLabel(primaryStep, locale);
    const hasConcreteStage = primaryStage.concrete;
    const restingPill = snap.presence === "resting" ? m.statusbar_resting_pill({}, o) : "";

    const text = runningCount === 1
      ? m.statusbar_running_one({ stage: primaryStage.label, resting: restingPill }, o)
      : matchedActive && hasConcreteStage
        ? m.statusbar_running_primary_plus({ stage: primaryStage.label, extra: runningCount - 1, resting: restingPill }, o)
        : m.statusbar_running_many({ count: runningCount, resting: restingPill }, o);

    const details = ordered.slice(0, 4).map((p) => {
      const st = p.steps?.find((s) => s.verdict === "running");
      const stage = formatRunningStageLabel(st, locale);
      const elapsed = formatCompactElapsed(st?.durationMs ?? p.totals?.durationMs ?? null);
      const name = worktreeShortName(p.worktreePath || p.branch || p.repo);
      return `· ${name} · ${stage.label}${elapsed ? ` · ${elapsed}` : ""}`;
    });
    const more = ordered.length > 4 ? [m.statusbar_running_more({ count: ordered.length - 4 }, o)] : [];
    const tooltip = hasConcreteStage
      ? [m.statusbar_tip_running_head({ host: hostLabel, resting: restingSuffix, count: runningCount }, o), ...details, ...more, m.statusbar_tip_running_footer({}, o)].join("\n")
      : m.statusbar_tip_running_inline({ host: hostLabel, resting: restingSuffix, count: runningCount }, o);

    return {
      ...base,
      text,
      tone: "neutral",
      tooltip,
    };
  }

  if (snap.paused) {
    return {
      ...base,
      text: m.statusbar_paused({}, o),
      tone: "warning",
      tooltip: m.statusbar_tip_paused({ host: hostLabel }, o),
    };
  }

  const isResting = snap.delegation?.supported ? snap.delegation.presence === "resting" : snap.presence === "resting";
  if (isResting) {
    const remMs = snap.delegation?.remainingLeaseMs ?? null;
    const remStr = remMs && remMs > 0
      ? (remMs >= 3_600_000 ? `${Math.floor(remMs / 3_600_000)}h${Math.floor((remMs % 3_600_000) / 60_000)}m` : `${Math.max(1, Math.ceil(remMs / 60_000))}m`)
      : "";
    const remText = remStr ? m.statusbar_tip_delegated_rem({ rem: remStr }, o) : "";
    return {
      ...base,
      text: m.statusbar_delegated({}, o),
      tone: "neutral",
      tooltip: m.statusbar_tip_delegated({ host: hostLabel, rem: remText }, o),
    };
  }

  return {
    ...base,
    text: "OwlGate",
    tone: "neutral",
    tooltip: m.statusbar_tip_active({ host: hostLabel }, o),
  };
}

interface ParsedPosixPath {
  readonly root: string;
  readonly isWinDrive: boolean;
  readonly segments: readonly string[];
}

function parsePosixPath(normalized: string): ParsedPosixPath | null {
  let root = "";
  let isWinDrive = false;
  let rest = normalized;

  if (/^[A-Za-z]:\//.test(rest)) {
    root = `${rest[0]!.toLowerCase()}:/`;
    isWinDrive = true;
    rest = rest.slice(3);
  } else if (/^[A-Za-z]:/.test(rest)) {
    // Reject drive-relative paths like "C:foo.ts"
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

  const fileParsed = parsePosixPath(trimmed.replace(/\\/g, "/"));
  if (!fileParsed) return null;

  if (fileParsed.root !== "") {
    if (typeof worktreePath !== "string" || /[\x00-\x1f\x7f]/.test(worktreePath)) return null;
    const wtTrimmed = worktreePath.trim();
    if (!wtTrimmed) return null;
    const wtParsed = parsePosixPath(wtTrimmed.replace(/\\/g, "/"));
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
