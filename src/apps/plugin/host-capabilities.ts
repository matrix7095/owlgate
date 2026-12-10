import type { OrcaApiVersion, OrcaStatusBarUpdateParams } from "orca/worker";
import type { V1PanelSnapshot } from "./v1-panel-service.js";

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

export function deriveStatusBarUpdate(snap: V1PanelSnapshot | null): OrcaStatusBarUpdateParams {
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
  let runningCount = 0;
  for (const p of snap.pipelines ?? []) {
    if (p.state === "human") humanCount += 1;
    else if (p.state === "running") runningCount += 1;
  }

  if (humanCount > 0) {
    return {
      ...base,
      text: humanCount > 1 ? `OwlGate · ${humanCount} 需人工` : "OwlGate · 需人工",
      tone: "danger",
      tooltip: `OwlGate（${hostLabel}）：${humanCount} 个工作区需人工处理 — 点击切换侧边栏`,
    };
  }

  if (runningCount > 0) {
    return {
      ...base,
      text: runningCount > 1 ? `OwlGate · ${runningCount} 进行中` : "OwlGate · 进行中",
      tone: "neutral",
      tooltip: `OwlGate（${hostLabel}）：${runningCount} 个门禁正在运行 — 点击切换侧边栏`,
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
