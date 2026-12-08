export interface DiagnosticLogEntry {
  readonly at: string;
  readonly level: "info" | "warn" | "error";
  readonly source: "worker" | "panel";
  readonly event: string;
  readonly hostId?: string;
  readonly durationMs?: number;
  readonly detail: string;
}

const MAX_DETAIL_CHARS = 600;
const DEFAULT_MAX_ENTRIES = 150;

const SENSITIVE_KEY_NAME =
  "(?:[\"'])?[A-Za-z0-9_-]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API[-_]?KEY|PRIVATE[-_]?KEY|ACCESS[-_]?KEY|AUTH[-_]?KEY|CREDENTIAL|COOKIE|SESSION[-_]?ID|AUTHORIZATION)[A-Za-z0-9_-]*(?:[\"'])?";
const KV_PREFIX = `${SENSITIVE_KEY_NAME}\\s*[:=]\\s*`;
const LINE_HEADER_NAME =
  "(?:Proxy-)?Authorization|(?:Set-)?Cookie|X-API-Key|X-Auth-Token|X-Access-Token";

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
  [/([?&][A-Za-z0-9_-]*(?:token|secret|password|passwd|api[-_]?key|access[-_]?key|auth[-_]?key|credential|cookie|session[-_]?id)[A-Za-z0-9_-]*=)[^&\s"'#]+/gi, "$1[REDACTED]"],
  [new RegExp(`(${KV_PREFIX})[^\\s"',;}\\]]+`, "gi"), "$1[REDACTED]"],
];

function applySecretPatterns(raw: string): string {
  let out = raw;
  for (const [re, rep] of SECRET_PATTERNS) out = out.replace(re, rep);
  return out;
}

function redactStructuredJsonStrings(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return raw;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const keyRe =
      /(?:token|secret|password|passwd|api[-_]?key|private[-_]?key|access[-_]?key|auth[-_]?key|credential|cookie|session[-_]?id|authorization)/i;
    const scrub = (node: unknown, sensitive = false): unknown => {
      if (Array.isArray(node)) return node.map((item) => scrub(item, sensitive));
      if (node && typeof node === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          const childSensitive = sensitive || keyRe.test(k);
          out[k] = childSensitive && typeof v === "string" ? "[REDACTED]" : scrub(v, childSensitive);
        }
        return out;
      }
      if (typeof node === "string") return sensitive ? "[REDACTED]" : applySecretPatterns(node);
      return node;
    };
    return JSON.stringify(scrub(parsed));
  } catch {
    return raw;
  }
}

export function redactSecrets(raw: string): string {
  return applySecretPatterns(redactStructuredJsonStrings(raw));
}

function sanitizeLogDetail(raw: string, maxChars = MAX_DETAIL_CHARS): string {
  const cleaned = redactSecrets(raw).replace(/\s+/g, " ").trim();
  return cleaned.length <= maxChars ? cleaned : `${cleaned.slice(0, maxChars - 1)}…`;
}

export class DiagnosticRingBuffer {
  private entries: DiagnosticLogEntry[] = [];
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = Math.max(10, maxEntries);
  }

  seed(initial: readonly DiagnosticLogEntry[]): void {
    this.entries = initial
      .filter((e) => e && typeof e.at === "string" && typeof e.event === "string" && typeof e.detail === "string")
      .map((e) => ({ ...e, detail: sanitizeLogDetail(e.detail) }))
      .slice(-this.maxEntries);
  }

  record(input: Omit<DiagnosticLogEntry, "at"> & { readonly at?: string }): DiagnosticLogEntry {
    const entry: DiagnosticLogEntry = {
      at: input.at ?? new Date().toISOString(),
      level: input.level,
      source: input.source,
      event: input.event,
      ...(input.hostId ? { hostId: input.hostId } : {}),
      ...(input.durationMs !== undefined ? { durationMs: Math.max(0, Math.round(input.durationMs)) } : {}),
      detail: sanitizeLogDetail(input.detail),
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
    return entry;
  }

  list(): readonly DiagnosticLogEntry[] {
    return [...this.entries];
  }

  clear(): void {
    this.entries = [];
  }

  clearHost(hostId: string): void {
    this.entries = this.entries.filter((e) => Boolean(e.hostId && e.hostId !== hostId));
  }
}

export function formatDiagnosticReport(meta: {
  readonly generatedAt: string;
  readonly pluginVersion: string;
  readonly platform: string;
  readonly nodeVersion: string;
  readonly activeHostId: string;
  readonly cliVersion: string | null;
  readonly localCliPath?: string | null;
  readonly connection?: string | null;
  readonly hostsSummary: string;
  readonly entries: readonly DiagnosticLogEntry[];
}): string {
  const header = [
    "=== OwlGate Diagnostics ===",
    `Generated: ${meta.generatedAt}`,
    `Plugin: v${meta.pluginVersion}`,
    `Runtime: ${meta.platform} (Node ${meta.nodeVersion})`,
    `Active Host: ${meta.activeHostId} (CLI=${meta.cliVersion ?? "unknown"})`,
    `Hosts: ${redactSecrets(meta.hostsSummary || "none")}`,
    ...(meta.localCliPath ? [`CLI Path: ${redactSecrets(meta.localCliPath)}`] : []),
    ...(meta.connection ? [`Connection: ${redactSecrets(meta.connection)}`] : []),
    "",
    `--- Events (${meta.entries.length}) ---`,
  ];
  const lines = meta.entries.map((e) => {
    const ctx = [e.hostId, e.durationMs !== undefined ? `${e.durationMs}ms` : undefined].filter(Boolean);
    return `${e.at} [${e.level.toUpperCase().padEnd(5, " ")}] [${e.source}] ${e.event}${ctx.length ? ` (${ctx.join(", ")})` : ""}: ${sanitizeLogDetail(e.detail)}`;
  });
  return [...header, ...(lines.length > 0 ? lines : ["(no events recorded)"]), ""].join("\n");
}

export type RemoteTransportKind = "host_api" | "in_process" | "orca_subprocess";

export interface RemoteTimingSample {
  readonly durationMs: number;
  readonly spawns: number | null;
  readonly ok: boolean;
  readonly atMs: number;
  readonly error?: string;
  readonly transport?: RemoteTransportKind;
}

export interface HostTimingSnapshot {
  readonly lastRoundTripMs: number | null;
  readonly medianRoundTripMs: number | null;
  readonly lastOkAt: number | null;
  readonly lastError: string | null;
  readonly spawnsPerCall: number | null;
  readonly platform?: string | null;
  readonly transport?: RemoteTransportKind;
}

export function computeMedianMs(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? Math.round(s[m]!) : Math.round((s[m - 1]! + s[m]!) / 2);
}

export class HostTimingTracker {
  private readonly maxPerHost: number;
  private readonly byHost = new Map<
    string,
    { samples: number[]; lastRoundTripMs: number | null; lastOkAt: number | null; lastError: string | null; spawnsPerCall: number | null; lastTransport?: RemoteTransportKind }
  >();

  constructor(maxPerHost = 20) {
    this.maxPerHost = Math.max(1, maxPerHost);
  }

  record(hostId: string, sample: RemoteTimingSample): void {
    let e = this.byHost.get(hostId);
    if (!e) {
      e = { samples: [], lastRoundTripMs: null, lastOkAt: null, lastError: null, spawnsPerCall: null };
      this.byHost.set(hostId, e);
    }
    const dur = Math.max(0, Math.round(sample.durationMs));
    if (sample.transport) e.lastTransport = sample.transport;
    if (sample.ok) {
      e.samples.push(dur);
      if (e.samples.length > this.maxPerHost) e.samples.splice(0, e.samples.length - this.maxPerHost);
      e.lastRoundTripMs = dur;
      e.lastOkAt = sample.atMs;
      e.lastError = null;
      if (sample.spawns !== null) e.spawnsPerCall = sample.spawns;
    } else {
      e.lastError = sample.error ? sanitizeLogDetail(sample.error) : "连接失败";
    }
  }

  snapshot(
    hostId: string,
    meta: { readonly platform?: string | null; readonly transport?: RemoteTransportKind } = {},
  ): HostTimingSnapshot {
    const e = this.byHost.get(hostId);
    const transport = e?.lastTransport ?? meta.transport;
    return {
      lastRoundTripMs: e?.lastRoundTripMs ?? null,
      medianRoundTripMs: e ? computeMedianMs(e.samples) : null,
      lastOkAt: e?.lastOkAt ?? null,
      lastError: e?.lastError ?? null,
      spawnsPerCall: e?.spawnsPerCall ?? null,
      platform: meta.platform ?? null,
      ...(transport ? { transport } : {}),
    };
  }
}
