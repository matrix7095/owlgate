import type { OrcaApiVersion, OrcaStatusBarUpdateParams } from "orca/worker";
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

function formatRunningStageLabel(step: PipelineStepView | undefined): string {
  if (!step) return "进行中";
  const round = Math.max(1, Math.floor(step.round || 1));
  if (step.kind === "plan") return round > 1 ? `方案中 R${round}` : "方案中";
  if (step.role === "reviewer" || step.kind === "review") return `审核中 R${round}`;
  if (step.kind === "decide") return "决策中";
  if (step.kind === "arbitrate") return "仲裁中";
  return "进行中";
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
): OrcaStatusBarUpdateParams {
  const base = { id: "owlgate", icon: "gauge" } as const;
  if (!snap) {
    return {
      ...base,
      text: "OwlGate",
      tone: "neutral",
      tooltip: "OwlGate：点击切换侧边栏",
    };
  }

  const currentHost = snap.hosts.find((h) => h.hostId === snap.hostId);
  const hostLabel = currentHost?.label ?? (snap.hostId === "local" ? "本地" : snap.hostId.replace(/^env:/, ""));
  const restingSuffix = snap.presence === "resting" ? " · 休息托管中" : "";

  if (snap.cliMissing) {
    return {
      ...base,
      text: "OwlGate · 未连接",
      tone: "danger",
      tooltip: `OwlGate（${hostLabel}）：CLI 未安装 — 点击切换侧边栏`,
    };
  }

  const isOffline = Boolean(snap.dataStale || currentHost?.stale);
  if (isOffline) {
    return {
      ...base,
      text: "OwlGate · 已离线",
      tone: "warning",
      tooltip: `OwlGate（${hostLabel}）：主机已离线 — 点击切换侧边栏`,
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
      text: humanCount > 1 ? `OwlGate · ${humanCount} 需人工` : "OwlGate · 需人工",
      tone: "danger",
      tooltip: `OwlGate（${hostLabel}${restingSuffix}）：${humanCount} 个工作区需人工处理 — 点击切换侧边栏`,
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
    const stageLabel = formatRunningStageLabel(primaryStep);
    const hasConcreteStage = stageLabel !== "进行中";
    const restingPill = snap.presence === "resting" ? " · 托管" : "";

    const text = runningCount === 1
      ? `OwlGate · ${stageLabel}${restingPill}`
      : matchedActive && hasConcreteStage
        ? `OwlGate · ${stageLabel} (+${runningCount - 1})${restingPill}`
        : `OwlGate · ${runningCount} ${hasConcreteStage ? "运行中" : "进行中"}${restingPill}`;

    const details = ordered.slice(0, 4).map((p) => {
      const st = p.steps?.find((s) => s.verdict === "running");
      const label = formatRunningStageLabel(st);
      const elapsed = formatCompactElapsed(st?.durationMs ?? p.totals?.durationMs ?? null);
      const name = worktreeShortName(p.worktreePath || p.branch || p.repo);
      return `· ${name} · ${label}${elapsed ? ` · ${elapsed}` : ""}`;
    });
    const more = ordered.length > 4 ? [`· 另有 ${ordered.length - 4} 个运行中`] : [];
    const tooltip = hasConcreteStage
      ? [`OwlGate（${hostLabel}${restingSuffix}）：${runningCount} 个门禁正在运行`, ...details, ...more, "点击切换侧边栏"].join("\n")
      : `OwlGate（${hostLabel}${restingSuffix}）：${runningCount} 个门禁正在运行 — 点击切换侧边栏`;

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
      text: "OwlGate · 已暂停",
      tone: "warning",
      tooltip: `OwlGate（${hostLabel}）：已暂停新的派发 — 点击切换侧边栏`,
    };
  }

  const isResting = snap.delegation?.supported ? snap.delegation.presence === "resting" : snap.presence === "resting";
  if (isResting) {
    const remMs = snap.delegation?.remainingLeaseMs ?? null;
    const remText = remMs && remMs > 0
      ? `（剩 ${remMs >= 3_600_000 ? `${Math.floor(remMs / 3_600_000)}h${Math.floor((remMs % 3_600_000) / 60_000)}m` : `${Math.max(1, Math.ceil(remMs / 60_000))}m`}）`
      : "";
    return {
      ...base,
      text: "OwlGate · 托管中",
      tone: "neutral",
      tooltip: `OwlGate（${hostLabel}）：休息托管中${remText} — 点击切换侧边栏`,
    };
  }

  return {
    ...base,
    text: "OwlGate",
    tone: "neutral",
    tooltip: `OwlGate（${hostLabel}）：运行中 — 点击切换侧边栏`,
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
