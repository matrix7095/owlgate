export interface DiagnosticLogEntry {
  readonly at: string; readonly level: "info" | "warn" | "error"; readonly source: "worker" | "panel";
  readonly event: string; readonly hostId?: string; readonly durationMs?: number; readonly detail: string;
}
export type RemoteTransportKind = "host_api" | "forward" | "in_process" | "orca_subprocess";
export interface RemoteTimingSample {
  readonly durationMs: number; readonly spawns: number | null; readonly ok: boolean;
  readonly atMs: number; readonly error?: string; readonly transport?: RemoteTransportKind;
}
export interface HostTimingSnapshot {
  readonly lastRoundTripMs: number | null; readonly medianRoundTripMs: number | null; readonly lastOkAt: number | null;
  readonly lastError: string | null; readonly spawnsPerCall: number | null; readonly platform?: string | null; readonly transport?: RemoteTransportKind;
}

const MAX_DETAIL_CHARS = 600;
const SENSITIVE_WORDS = "TOKEN|SECRET|PASSWORD|PASSWD|API[-_]?KEY|PRIVATE[-_]?KEY|ACCESS[-_]?KEY|AUTH[-_]?KEY|CREDENTIAL|COOKIE|SESSION[-_]?ID|AUTHORIZATION";
const SENSITIVE_KEY_RE = new RegExp(`(?:${SENSITIVE_WORDS})`, "i");
const KV_PREFIX = `(?:["'])?[A-Za-z0-9_-]*(?:${SENSITIVE_WORDS})[A-Za-z0-9_-]*(?:["'])?\\s*[:=]\\s*`;
const LINE_HEADER_NAME = "(?:Proxy-)?Authorization|(?:Set-)?Cookie|X-API-Key|X-Auth-Token|X-Access-Token";
const SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[REDACTED_GH_TOKEN]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_GH_PAT]"],
  [/\bglpat-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_GL_TOKEN]"],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_API_KEY]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED_SLACK_TOKEN]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]"],
  [/([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)[^@\s/]+(@)/gi, "$1[REDACTED]$2"],
  [new RegExp(`(${KV_PREFIX})(["'])(?:\\\\.|(?!\\2)[^\\\\])*\\2`, "gi"), "$1$2[REDACTED]$2"],
  [/(\b(?:Bearer|Basic|Digest|Negotiate|NTLM|Token|AWS4-HMAC-SHA256)\s+)[^\s"',;}\r\n]+/gi, "$1[REDACTED]"],
  [new RegExp(`(\\b(?:${LINE_HEADER_NAME})\\s*[:=]\\s*)(?:(?:["'])\\[REDACTED\\](?:["'])\\s*;[^\\r\\n]*|(?!["'])[^\\r\\n]+)`, "gi"), "$1[REDACTED]"],
  [new RegExp(`([?&][A-Za-z0-9_-]*(?:${SENSITIVE_WORDS})[A-Za-z0-9_-]*=)[^&\\s"'#]+`, "gi"), "$1[REDACTED]"],
  [new RegExp(`(${KV_PREFIX})[^\\s"',;}\\]]+`, "gi"), "$1[REDACTED]"],
];

const applySecretPatterns = (raw: string): string => SECRET_PATTERNS.reduce((out, [re, rep]) => out.replace(re, rep), raw);

function redactStructuredJsonStrings(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return raw;
  try {
    const scrub = (node: unknown, sens = false): unknown =>
      Array.isArray(node) ? node.map((item) => scrub(item, sens))
        : node && typeof node === "object"
          ? Object.fromEntries(Object.entries(node as Record<string, unknown>).map(([k, v]) => { const s = sens || SENSITIVE_KEY_RE.test(k); return [k, s && typeof v === "string" ? "[REDACTED]" : scrub(v, s)]; }))
          : typeof node === "string" ? (sens ? "[REDACTED]" : applySecretPatterns(node)) : node;
    return JSON.stringify(scrub(JSON.parse(trimmed)));
  } catch { return raw; }
}

export const redactSecrets = (raw: string): string => applySecretPatterns(redactStructuredJsonStrings(raw));
const sanitizeLogDetail = (raw: string, maxChars = MAX_DETAIL_CHARS): string => {
  const cleaned = redactSecrets(raw).replace(/\s+/g, " ").trim();
  return cleaned.length <= maxChars ? cleaned : `${cleaned.slice(0, maxChars - 1)}…`;
};

export class DiagnosticRingBuffer {
  private entries: DiagnosticLogEntry[] = [];
  private readonly maxEntries: number;
  constructor(maxEntries = 150) { this.maxEntries = Math.max(10, maxEntries); }
  seed(initial: readonly DiagnosticLogEntry[]): void {
    this.entries = initial
      .filter((e) => e && typeof e.at === "string" && typeof e.event === "string" && typeof e.detail === "string")
      .map((e) => ({ ...e, detail: sanitizeLogDetail(e.detail) }))
      .slice(-this.maxEntries);
  }
  record(input: Omit<DiagnosticLogEntry, "at"> & { readonly at?: string }): DiagnosticLogEntry {
    const entry: DiagnosticLogEntry = {
      at: input.at ?? new Date().toISOString(), level: input.level, source: input.source, event: input.event,
      ...(input.hostId ? { hostId: input.hostId } : {}),
      ...(input.durationMs !== undefined ? { durationMs: Math.max(0, Math.round(input.durationMs)) } : {}),
      detail: sanitizeLogDetail(input.detail),
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.splice(0, this.entries.length - this.maxEntries);
    return entry;
  }
  list(): readonly DiagnosticLogEntry[] { return [...this.entries]; }
  clear(): void { this.entries = []; }
  clearHost(hostId: string): void { this.entries = this.entries.filter((e) => Boolean(e.hostId && e.hostId !== hostId)); }
}

// Logs may contain tool output, paths and provider errors. Project known
// counters and failure categories instead of trying to scrub arbitrary text.
export function diagnosticDetail(raw: string): string {
  const detail = sanitizeLogDetail(raw);
  const fields = detail.match(/\b(?:stageMs|readMs|readPolls|spawns|queueMs|retryMs|failures|pipelines|models|warnings|ageMs|seq|discoverMs|workspaceMs|statusMs|cacheMs|code)=\d+\b/g) ?? [];
  const labels = detail.match(/\b(?:transport=(?:forward|host_api|orca_subprocess|in_process)|mode=(?:send|create|recreate)|(?:ok|force|stale|pruned|cachedOnly|resolved|hostChanged|repoChanged)=(?:true|false)|cmd=(?:status(?: forward| session| --all)?|version|config|models|policy)|fallback=(?:handshake|timeout|identity|config|certificate|scope|version|connection|response|cooldown)|source=(?:host|repo|worker|disk|backoff|inflight|live)|model_catalog_unavailable|stale_token|relay_disconnected|ENETUNREACH|ECONNRESET|ECONNREFUSED|ETIMEDOUT)\b/g) ?? [];
  const reason = /timed?\s*out|timeout|超时/i.test(detail) ? "timeout"
    : /unreachable|offline|unavailable|不可达|离线/i.test(detail) ? "unavailable"
      : /permission denied|access denied|拒绝访问/i.test(detail) ? "permission" : null;
  return [...new Set([...labels, ...fields, ...(reason ? [`reason=${reason}`] : [])])].join(" ") || "-";
}

export function formatDiagnosticReport(meta: {
  readonly generatedAt: string; readonly pluginVersion: string; readonly platform: string; readonly nodeVersion: string;
  readonly activeHostId: string; readonly cliVersion: string | null;
  readonly lastSuccessAt?: string | null; readonly stale?: boolean; readonly retryMs?: number;
  readonly entries: readonly DiagnosticLogEntry[];
}): string {
  const items = meta.entries.filter((e) => !e.hostId || e.hostId === meta.activeHostId);
  const reads = items.filter((e) => e.event === "remote.exec" && e.detail.startsWith("cmd=status"));
  const durations = reads.filter((e) => e.level === "info" && e.durationMs != null).map((e) => e.durationMs!);
  const lines = [...items].reverse().map((e) => {
    const ms = e.durationMs == null ? "" : ` ${e.durationMs}ms`;
    return `${e.at} [${e.level.toUpperCase()}] [${e.source}] ${e.event}${ms} ${diagnosticDetail(e.detail)}`;
  });
  const host = /^[\w.:-]{1,80}$/.test(meta.activeHostId) ? redactSecrets(meta.activeHostId) : "[host]";
  return [
    "=== OwlGate Diagnostics ===", `Generated: ${meta.generatedAt}`, `Plugin: v${meta.pluginVersion}`,
    `Runtime: ${meta.platform} (Node ${meta.nodeVersion})`, `Active Host: ${host} (CLI=${meta.cliVersion ?? "unknown"})`,
    `Last successful sync: ${meta.lastSuccessAt ?? "unknown"} stale=${meta.stale ?? "unknown"} retryMs=${meta.retryMs ?? 0}`,
    `Status reads: ${reads.length} failed=${reads.filter((e) => e.level !== "info").length} medianMs=${computeMedianMs(durations) ?? "-"}`,
    "", `--- Events (${items.length}, newest first) ---`, ...(lines.length > 0 ? lines : ["(no events recorded)"]), "",
  ].join("\n");
}

export function computeMedianMs(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? Math.round(s[m]!) : Math.round((s[m - 1]! + s[m]!) / 2);
}

export class HostTimingTracker {
  private readonly maxPerHost: number;
  private readonly byHost = new Map<string, { samples: number[]; lastRoundTripMs: number | null; lastOkAt: number | null; lastError: string | null; spawnsPerCall: number | null; lastTransport?: RemoteTransportKind }>();
  constructor(maxPerHost = 20) { this.maxPerHost = Math.max(1, maxPerHost); }
  record(hostId: string, sample: RemoteTimingSample): void {
    let e = this.byHost.get(hostId);
    if (!e) this.byHost.set(hostId, (e = { samples: [], lastRoundTripMs: null, lastOkAt: null, lastError: null, spawnsPerCall: null }));
    const dur = Math.max(0, Math.round(sample.durationMs));
    if (sample.transport) e.lastTransport = sample.transport;
    if (sample.ok) {
      e.samples.push(dur);
      if (e.samples.length > this.maxPerHost) e.samples.splice(0, e.samples.length - this.maxPerHost);
      e.lastRoundTripMs = dur; e.lastOkAt = sample.atMs; e.lastError = null;
      if (sample.spawns !== null) e.spawnsPerCall = sample.spawns;
    } else e.lastError = sample.error ? sanitizeLogDetail(sample.error) : "Connection failed";
  }
  snapshot(hostId: string, meta: { readonly platform?: string | null; readonly transport?: RemoteTransportKind } = {}): HostTimingSnapshot {
    const e = this.byHost.get(hostId);
    const transport = e?.lastTransport ?? meta.transport;
    return {
      lastRoundTripMs: e?.lastRoundTripMs ?? null, medianRoundTripMs: e ? computeMedianMs(e.samples) : null,
      lastOkAt: e?.lastOkAt ?? null, lastError: e?.lastError ?? null, spawnsPerCall: e?.spawnsPerCall ?? null,
      platform: meta.platform ?? null, ...(transport ? { transport } : {}),
    };
  }
}
